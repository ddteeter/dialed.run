import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { primaryCoreDb } from "../../src/env";
import { garmentSchema } from "../../src/lib/contracts";
import { allowedLinksOf } from "../../src/modules/closet";
import { linkDetailOf } from "../../src/modules/closet/garment-link";
import { storedLinkErrors } from "../../src/modules/closet/form-mapping";
import { DENIED_LINK } from "../../src/modules/closet/link-copy";
import { createItem, DeniedLinkError } from "../../src/modules/closet/service";
import { ENRICHMENT_SWEEP_TRIES } from "../../src/modules/enrichment/abandon";
import { abandonedBefore } from "../../src/modules/enrichment/abandon";
import { newUlid } from "../../src/lib/ids";
import { isDeniedOnLanding } from "../../src/modules/safety/rules";
import { denyDomain } from "../../src/modules/safety/rules/denylist";

import { addAccount } from "../feed/helpers";
import { makeUser, resetSafetyTables } from "../safety/helpers";

function core() {
  return primaryCoreDb();
}

describe("allowedLinksOf, the one read of a garment's link", () => {
  beforeEach(resetSafetyTables);

  it("shows a link the denylist allows, as it was stored", async () => {
    const links = await allowedLinksOf(core(), [
      { id: "a", productUrl: "https://janji.com/p/tee?c=grey" },
    ]);
    expect(links).toEqual(new Map([["a", "https://janji.com/p/tee?c=grey"]]));
  });

  it("drops a link to the app's own pages, stored before the rule (SA-L14)", async () => {
    const links = await allowedLinksOf(core(), [
      { id: "own", productUrl: "https://dialed.run/onboarding/done" },
      { id: "sub", productUrl: "https://app.dialed.run/feed" },
      { id: "shop", productUrl: "https://janji.com/rover" },
    ]);
    expect(links).toStrictEqual(new Map([["shop", "https://janji.com/rover"]]));
  });

  it("drops a link whose domain was denied after it was saved", async () => {
    // The case a check at save cannot cover: the row is already there.
    const userId = await makeUser();
    const item = await createItem(
      core(),
      userId,
      garmentSchema.parse({
        category: "top",
        name: "Long sleeve",
        productUrl: "https://shop.spam.example/x",
      }),
    );
    await denyDomain("spam.example", userId, "spam");

    const links = await allowedLinksOf(core(), [item]);
    expect(links).toEqual(new Map());
  });

  it("drops a link that does not parse, an http one, and no link at all", async () => {
    const links = await allowedLinksOf(core(), [
      { id: "garbled", productUrl: "not a url" },
      { id: "plain", productUrl: ["http:", "//janji.com/p"].join("") },
      { id: "none", productUrl: "" },
    ]);
    expect(links).toEqual(new Map());
  });

  it("answers each garment of a mixed batch on its own", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    const links = await allowedLinksOf(core(), [
      { id: "denied", productUrl: "https://spam.example/x" },
      { id: "kept", productUrl: "https://janji.com/p" },
      { id: "also-kept", productUrl: "https://www.rabbit.run/p" },
    ]);
    expect(links).toEqual(
      new Map([
        ["kept", "https://janji.com/p"],
        ["also-kept", "https://www.rabbit.run/p"],
      ]),
    );
  });
});

async function runner(isConfirmed: boolean): Promise<string> {
  const userId = newUlid();
  await addAccount(userId, isConfirmed);
  return userId;
}

function garment(
  userId: string,
  overrides: Partial<Parameters<typeof linkDetailOf>[1]> = {},
): Parameters<typeof linkDetailOf>[1] {
  return {
    id: "g",
    userId,
    category: "top",
    name: "Rover Half-Zip",
    brand: "Janji",
    productUrl: "https://janji.com/p/rover",
    ...overrides,
  };
}

/**
 * The brand and link of a stored garment that has neither: what D1 hands
 * back as an empty column, read from a real row rather than typed.
 */
async function unsetColumns(): Promise<
  Pick<Parameters<typeof linkDetailOf>[1], "brand" | "productUrl">
> {
  const row = await createItem(
    core(),
    await makeUser(),
    garmentSchema.parse({ category: "top", name: "Long sleeve" }),
  );
  return { brand: row.brand, productUrl: row.productUrl };
}

function extraction(
  overrides: Partial<NonNullable<Parameters<typeof linkDetailOf>[2]>> = {},
): NonNullable<Parameters<typeof linkDetailOf>[2]> {
  return {
    status: "done",
    hasSpecs: true,
    createdAt: abandonedBefore() + 3600,
    tries: undefined,
    sourceUrl: "https://www.rabbit.run/p/rover",
    setAsideUrl: undefined,
    ...overrides,
  };
}

describe("linkDetailOf: E's link and its one line (round 43 #94-95)", () => {
  beforeEach(resetSafetyTables);

  it("names the page that was read, which may be another runner's site", async () => {
    const detail = await linkDetailOf(
      core(),
      garment(await runner(true)),
      extraction(),
    );
    expect(detail).toEqual({
      link: "https://janji.com/p/rover",
      outcome: { kind: "found", source: "rabbit.run" },
      specSource: "rabbit.run",
    });
  });

  it("says the page had nothing when enrichment wrote no column", async () => {
    const detail = await linkDetailOf(
      core(),
      garment(await runner(true)),
      extraction({ hasSpecs: false }),
    );
    expect(detail.outcome).toEqual({ kind: "nothing", source: "rabbit.run" });
  });

  it("says the page doesn't match when its own link was read and set aside (#2133)", async () => {
    const asidePage = extraction({
      hasSpecs: false,
      // The same page, as another runner's link to it.
      setAsideUrl: "https://janji.com/p/rover?utm_source=feed",
    });
    const userId = await runner(true);
    const own = await linkDetailOf(core(), garment(userId), asidePage);
    expect(own.outcome).toEqual({ kind: "mismatch" });
    const other = await linkDetailOf(
      core(),
      garment(userId, { productUrl: "https://janji.com/p/other" }),
      asidePage,
    );
    expect(other.outcome).toEqual({ kind: "nothing", source: "rabbit.run" });
  });

  it("names the specs' source though its own link was set aside", async () => {
    const detail = await linkDetailOf(
      core(),
      garment(await runner(true)),
      extraction({ setAsideUrl: "https://janji.com/p/rover" }),
    );
    expect(detail.outcome).toEqual({ kind: "found", source: "rabbit.run" });
  });

  it("is still reading a pending product, and one whose claim never landed", async () => {
    const userId = await runner(true);
    for (const status of ["pending", "none"] as const) {
      const detail = await linkDetailOf(
        core(),
        garment(userId),
        extraction({ status }),
      );
      expect(detail.outcome).toEqual({ kind: "reading" });
    }
  });

  it("is trying again on a failure inside the product's first day, and not after", async () => {
    const userId = await runner(true);
    const recent = await linkDetailOf(
      core(),
      garment(userId),
      extraction({ status: "failed", createdAt: abandonedBefore() + 60 }),
    );
    const old = await linkDetailOf(
      core(),
      garment(userId),
      extraction({ status: "failed", createdAt: abandonedBefore() - 60 }),
    );
    expect(recent.outcome).toEqual({
      kind: "unread",
      source: "rabbit.run",
      isRetrying: true,
    });
    expect(old.outcome).toEqual({
      kind: "unread",
      source: "rabbit.run",
      isRetrying: false,
    });
  });

  it("has stopped trying again inside the day once the sweep's try cap is spent (#881)", async () => {
    const userId = await runner(true);
    const inDay = abandonedBefore() + 3600;
    const underCap = await linkDetailOf(
      core(),
      garment(userId),
      extraction({
        status: "failed",
        createdAt: inDay,
        tries: ENRICHMENT_SWEEP_TRIES - 1,
      }),
    );
    const atCap = await linkDetailOf(
      core(),
      garment(userId),
      extraction({
        status: "failed",
        createdAt: inDay,
        tries: ENRICHMENT_SWEEP_TRIES,
      }),
    );
    expect(underCap.outcome).toEqual({
      kind: "unread",
      source: "rabbit.run",
      isRetrying: true,
    });
    expect(atCap.outcome).toEqual({
      kind: "unread",
      source: "rabbit.run",
      isRetrying: false,
    });
  });

  it("names no site when the page that was read is on a denied domain", async () => {
    const userId = await runner(true);
    await denyDomain("rabbit.run", userId, "spam");
    const detail = await linkDetailOf(core(), garment(userId), extraction());
    expect(detail).toEqual({
      link: "https://janji.com/p/rover",
      outcome: { kind: "found", source: undefined },
      specSource: undefined,
    });
  });

  it("shows no link and no line for a link denied since it was saved", async () => {
    const userId = await runner(true);
    await denyDomain("janji.com", userId, "spam");
    const detail = await linkDetailOf(core(), garment(userId), extraction());
    // The composition kicker still names its source: that is the product's,
    // not this garment's link.
    expect(detail).toEqual({
      link: undefined,
      outcome: undefined,
      specSource: "rabbit.run",
    });
  });

  it("shows no line for a garment with no link", async () => {
    const { productUrl } = await unsetColumns();
    const detail = await linkDetailOf(
      core(),
      garment(await runner(true), { productUrl }),
      undefined,
    );
    expect(detail).toEqual({
      link: undefined,
      outcome: undefined,
      specSource: undefined,
    });
  });

  it("asks for a brand and model when there is no product to read", async () => {
    const userId = await runner(true);
    const unset = await unsetColumns();
    for (const brand of [unset.brand, "  "]) {
      const detail = await linkDetailOf(
        core(),
        garment(userId, { brand }),
        undefined,
      );
      expect(detail.outcome).toEqual({ kind: "noIdentity" });
    }
  });

  it("asks for a model when the brand sits on the tap list's own name", async () => {
    const detail = await linkDetailOf(
      core(),
      garment(await runner(false), {
        category: "top",
        name: "Merino base layer",
        brand: "Smartwool",
      }),
      undefined,
    );
    expect(detail.outcome).toEqual({ kind: "noIdentity" });
  });

  it("waits on a confirmation for an unconfirmed runner with a brand and model", async () => {
    const detail = await linkDetailOf(
      core(),
      garment(await runner(false)),
      undefined,
    );
    expect(detail.outcome).toEqual({ kind: "unconfirmed" });
  });

  it("says no more than not read for a confirmed runner's brand and model with no product (#2135)", async () => {
    const detail = await linkDetailOf(
      core(),
      garment(await runner(true)),
      undefined,
    );
    expect(detail.outcome).toEqual({ kind: "noProduct" });
  });

  it("puts no brand ahead of no confirmation, a blank brand included", async () => {
    const userId = await runner(false);
    const unset = await unsetColumns();
    for (const brand of [unset.brand, "  "]) {
      const detail = await linkDetailOf(
        core(),
        garment(userId, { brand }),
        undefined,
      );
      expect(detail.outcome).toEqual({ kind: "noIdentity" });
    }
  });

  describe("on the second the first day ends", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("has stopped trying again, as the sweep has", async () => {
      // The sweep re-drives a failure while `created_at > abandonedBefore()`
      // (enrichment's `sweepOwed`), so the line must agree at the boundary.
      const userId = await runner(true);
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-10-31T12:00:00.000Z"));
      const detail = await linkDetailOf(
        core(),
        garment(userId),
        extraction({ status: "failed", createdAt: abandonedBefore() }),
      );
      expect(detail.outcome).toEqual({
        kind: "unread",
        source: "rabbit.run",
        isRetrying: false,
      });
    });
  });
});

/**
 * A link that redirects somewhere denied is denied wherever a link typed
 * there would be (R-176, design 171): kit views, E, F's Edit, the save.
 */
describe("linkDetailOf beside a product source with a deep host", () => {
  beforeEach(resetSafetyTables);

  it("answers for a runner's garment whose product's source has 150 labels", async () => {
    const deep = `https://${"a.".repeat(149)}com/p`;

    const detail = await linkDetailOf(
      core(),
      garment(await runner(true)),
      extraction({ sourceUrl: deep }),
    );

    expect(detail.link).toBe("https://janji.com/p/rover");
  });
});

describe("a link denied by where it lands (R-176)", () => {
  beforeEach(resetSafetyTables);

  const SHORT = "https://go.example/rover";

  async function landedOnDenied(userId: string): Promise<void> {
    await isDeniedOnLanding(SHORT, "https://spam.example/rover");
    await denyDomain("spam.example", userId, "spam");
  }

  it("is dropped from a kit's links, and its neighbours are not", async () => {
    await landedOnDenied(await makeUser());
    const links = await allowedLinksOf(core(), [
      { id: "short", productUrl: SHORT },
      { id: "kept", productUrl: "https://go.example/other" },
    ]);
    expect(links).toEqual(new Map([["kept", "https://go.example/other"]]));
  });

  it("shows no link and no line on E, and F's Edit opens on the denied error", async () => {
    const userId = await runner(true);
    await landedOnDenied(userId);
    const item = await createItem(
      core(),
      userId,
      garmentSchema.parse({ category: "top", name: "Rover" }),
    );
    const detail = await linkDetailOf(
      core(),
      garment(userId, { productUrl: SHORT }),
      extraction(),
    );
    expect(detail).toEqual({
      link: undefined,
      outcome: undefined,
      specSource: "rabbit.run",
    });
    expect(storedLinkErrors({ ...item, productUrl: SHORT }, detail)).toEqual({
      productUrl: DENIED_LINK,
    });
  });

  it("names no site when the product's page landed somewhere denied", async () => {
    const userId = await runner(true);
    await landedOnDenied(userId);
    const detail = await linkDetailOf(
      core(),
      garment(userId),
      extraction({ sourceUrl: SHORT }),
    );
    expect(detail).toEqual({
      link: "https://janji.com/p/rover",
      outcome: { kind: "found", source: undefined },
      specSource: undefined,
    });
  });

  it("is refused at save, like a link typed there", async () => {
    const userId = await makeUser();
    await landedOnDenied(userId);
    await expect(
      createItem(
        core(),
        userId,
        garmentSchema.parse({
          category: "top",
          name: "Rover",
          productUrl: SHORT,
        }),
      ),
    ).rejects.toBeInstanceOf(DeniedLinkError);
  });
});
