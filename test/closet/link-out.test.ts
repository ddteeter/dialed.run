import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  accountDeletions,
  blocks,
  domainDenylist,
  linkLandings,
  outfitEntries,
  reports,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import { env, waitUntil } from "../../src/env";
import type { Audience } from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { linkOutResponse, workerLinkOut } from "../../src/modules/closet/out";
import type { LinkOutDeps } from "../../src/modules/closet/out/out";
import { captureException } from "../../src/modules/ops/sentry";

import {
  makeEntry,
  makeItem,
  makeRun,
  makeUser,
  NOW,
  resetTables,
} from "../feed/helpers";

/**
 * `/out` (design 364, #1680): what a ref opens, for whom, and what is
 * counted. Through `linkOutResponse` on a real D1, the deps handed in so
 * the count's background work is caught and awaited.
 */
function core() {
  return drizzle(env.DIALED_CORE);
}

const LINK = "https://janji.com/p/rover-half-zip?colour=grey";
const BROWSER =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";

/**
 * Deps whose background work is kept, so a test can await it, whose
 * points are collected, and whose reports are a spy. `write` stands in
 * for the dataset's own, to make one fail.
 */
function watched(write?: (point: AnalyticsEngineDataPoint) => void): Readonly<{
  deps: LinkOutDeps;
  kept: Promise<unknown>[];
  points: AnalyticsEngineDataPoint[];
  report: ReturnType<typeof vi.fn>;
  settled: () => Promise<unknown>;
}> {
  const kept: Promise<unknown>[] = [];
  const points: AnalyticsEngineDataPoint[] = [];
  const report = vi.fn();
  const deps: LinkOutDeps = {
    keepAlive: (work) => {
      kept.push(work);
    },
    report,
    write:
      write ??
      ((point) => {
        points.push(point);
      }),
  };
  return { deps, kept, points, report, settled: () => Promise.all(kept) };
}

/**
 * A click on `ref`'s link from a page that printed `d` beside it (by
 * default `LINK`'s domain), with a browser's user agent and no fetch
 * metadata unless `headers` says otherwise.
 */
function open(
  ref: string,
  init: Readonly<{
    method?: string;
    headers?: Record<string, string>;
    d?: string | undefined;
  }> = {},
): Request {
  const printed = "d" in init ? init.d : "janji.com";
  const query = printed === undefined ? "" : `?d=${printed}`;
  return new Request(`https://dialed.run/out/${ref}${query}`, {
    method: init.method ?? "GET",
    headers: init.headers ?? { "user-agent": BROWSER },
  });
}

/**
 * A runner's garment with `LINK` and a product, on a kit of the given
 * audience, or on no kit.
 */
async function garmentOnKit(
  audience: Audience | undefined,
  stored: Readonly<{ link?: string; isProduct?: boolean }> = {},
) {
  const owner = await makeUser();
  const garment = await makeItem({ userId: owner, name: "Rover Half-Zip" });
  const productId = newUlid();
  await core()
    .update(wardrobeItems)
    .set({
      ...(stored.link !== "" && { productUrl: stored.link ?? LINK }),
      ...(stored.isProduct !== false && { productId }),
    })
    .where(eq(wardrobeItems.id, garment));
  const entryId =
    audience === undefined
      ? undefined
      : await makeEntry({
          userId: owner,
          runId: await makeRun({ userId: owner }),
          audience,
          itemIds: [garment],
        });
  return { owner, garment, productId, entryId: String(entryId) };
}

beforeEach(async () => {
  await resetTables();
  await core().delete(domainDenylist);
  await core().delete(blocks);
  await core().delete(linkLandings);
  await core().delete(reports);
  await core().delete(accountDeletions);
});

describe("/out: what a ref opens", () => {
  it("redirects to the garment's own stored link, never cached or indexed", async () => {
    const { owner, garment } = await garmentOnKit(undefined);

    const response = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      owner,
      watched().deps,
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(LINK);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("follows no URL in the request, only the garment's", async () => {
    const { owner, garment } = await garmentOnKit(undefined);
    const request = new Request(
      `https://dialed.run/out/g_${garment}?d=janji.com&url=https://evil.example/`,
      { headers: { "user-agent": BROWSER } },
    );

    const response = await linkOutResponse(
      request,
      `g_${garment}`,
      owner,
      watched().deps,
    );

    expect(response.headers.get("location")).toBe(LINK);
  });

  it.each([
    ["no prefix", "GARMENT"],
    ["a product's ref, reserved", "p_01JA0000000000000000000PRD"],
    ["a prefix and no id", "g_"],
    ["an id that is not one", "g_not-an-id"],
    ["a garment that does not exist", "g_01JA0000000000000000000GNE"],
  ])("answers 404 for %s", async (_case, ref) => {
    const viewer = await makeUser();

    const response = await linkOutResponse(
      open(ref),
      ref,
      viewer,
      watched().deps,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("location")).toBeNull();
  });
});

describe("/out: a ref names a garment", () => {
  it.each(["p_", "x_", ""])(
    "answers 404 for the runner's own garment's id behind %j",
    async (prefix) => {
      const { owner, garment } = await garmentOnKit(undefined);

      const response = await linkOutResponse(
        open(`${prefix}${garment}`),
        `${prefix}${garment}`,
        owner,
        watched().deps,
      );

      expect(response.status).toBe(404);
    },
  );
});

describe("/out: the Worker's own deps", () => {
  it("keeps the count alive past the response and reports to Sentry", () => {
    expect(workerLinkOut.keepAlive).toBe(waitUntil);
    expect(workerLinkOut.report).toBe(captureException);
  });

  it("writes an open's point to the link-opens dataset", () => {
    const written = vi
      .spyOn(env.LINK_OPENS, "writeDataPoint")
      .mockImplementation(() => {
        /*
        nothing is sent from a test
        */
      });
    const point = { indexes: ["01P"], blobs: ["01G", "01P"] };

    workerLinkOut.write(point);

    expect(written).toHaveBeenCalledWith(point);
    written.mockRestore();
  });
});

describe("/out: who may open it", () => {
  it.each<[string, Audience, "in" | "out", 302 | 404]>([
    ["a PUBLIC kit, signed out", "world", "out", 302],
    ["a SHARED kit, signed in", "runners", "in", 302],
    ["a SHARED kit, signed out", "runners", "out", 404],
    ["a PRIVATE kit, signed in", "private", "in", 404],
  ])("a stranger's garment on %s: %s", async (_case, audience, who, status) => {
    const { garment } = await garmentOnKit(audience);
    const stranger = who === "in" ? await makeUser() : undefined;

    const response = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      stranger,
      watched().deps,
    );

    expect(response.status).toBe(status);
  });

  it("opens a runner's own garment, on no kit", async () => {
    const { owner, garment } = await garmentOnKit(undefined);

    const response = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      owner,
      watched().deps,
    );

    expect(response.status).toBe(302);
  });

  it("refuses a garment on no kit to anyone else, signed in or out", async () => {
    const { garment } = await garmentOnKit(undefined);
    const stranger = await makeUser();

    const signedIn = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      stranger,
      watched().deps,
    );
    const signedOut = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      undefined,
      watched().deps,
    );

    expect([signedIn.status, signedOut.status]).toStrictEqual([404, 404]);
  });

  it("refuses a viewer the runner blocked, as the kit does", async () => {
    const { owner, garment } = await garmentOnKit("runners");
    const blocked = await makeUser();
    await core()
      .insert(blocks)
      .values({ blockerId: owner, blockedId: blocked, createdAt: NOW });

    const response = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      blocked,
      watched().deps,
    );

    expect(response.status).toBe(404);
  });
});

describe("/out: a link not served", () => {
  it.each([
    ["one whose domain is denied", LINK],
    ["one that is not https", ["http", "://janji.com/p/x"].join("")],
    ["one that does not parse", "not a url"],
    ["the app's own", "https://dialed.run/feed"],
  ])("answers the same 404 for %s", async (_case, link) => {
    const { owner, garment } = await garmentOnKit(undefined);
    await core()
      .update(wardrobeItems)
      .set({ productUrl: link })
      .where(eq(wardrobeItems.id, garment));
    await core()
      .insert(domainDenylist)
      .values({ domain: "janji.com", addedBy: "op", createdAt: NOW });
    const missing = `g_${newUlid()}`;

    const refused = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      owner,
      watched().deps,
    );
    const absent = await linkOutResponse(
      open(missing),
      missing,
      owner,
      watched().deps,
    );

    expect(refused.status).toBe(404);
    expect(await refused.text()).toBe(await absent.text());
    expect([...refused.headers]).toStrictEqual([...absent.headers]);
  });

  it("answers 404 for a garment with no link", async () => {
    // The empty string stands for none: the column is left unset.
    const { owner, garment } = await garmentOnKit(undefined, { link: "" });

    const response = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      owner,
      watched().deps,
    );

    expect(response.status).toBe(404);
  });
});

describe("/out: only from our own pages", () => {
  it.each([
    ["a click on one of our pages", { "sec-fetch-site": "same-origin" }],
    ["a browser that sends no fetch metadata", {}],
  ])("opens and counts %s", async (_case, site) => {
    const { garment } = await garmentOnKit("world");
    const { deps, kept } = watched();

    const response = await linkOutResponse(
      open(`g_${garment}`, { headers: { "user-agent": BROWSER, ...site } }),
      `g_${garment}`,
      undefined,
      deps,
    );

    expect(response.status).toBe(302);
    expect(kept).toHaveLength(1);
  });

  it.each(["none", "same-site", "cross-site"])(
    "answers the same 404 to a request whose fetch site is %s, and counts nothing",
    async (site) => {
      const { owner, garment } = await garmentOnKit("world");
      const { deps, kept } = watched();
      const missing = `g_${newUlid()}`;

      // The runner's own garment, so only the fetch site refuses it.
      const refused = await linkOutResponse(
        open(`g_${garment}`, {
          headers: { "user-agent": BROWSER, "sec-fetch-site": site },
        }),
        `g_${garment}`,
        owner,
        deps,
      );
      const absent = await linkOutResponse(
        open(missing),
        missing,
        owner,
        watched().deps,
      );

      expect(refused.status).toBe(404);
      expect([...refused.headers]).toStrictEqual([...absent.headers]);
      expect(kept).toHaveLength(0);
    },
  );
});

describe("/out: the domain the page printed", () => {
  it.each([
    ["no domain", undefined],
    ["another domain", "evil.example"],
    ["a subdomain of the printed one", "shop.janji.com"],
  ])("answers 404 for a request naming %s", async (_case, d) => {
    const { owner, garment } = await garmentOnKit(undefined);
    const { deps, kept } = watched();

    const response = await linkOutResponse(
      open(`g_${garment}`, { d }),
      `g_${garment}`,
      owner,
      deps,
    );

    expect(response.status).toBe(404);
    expect(kept).toHaveLength(0);
  });

  it("opens a link stored with `www.` for the bare domain the page prints", async () => {
    const stored = "https://www.janji.com/p/rover";
    const { owner, garment } = await garmentOnKit(undefined, { link: stored });

    const response = await linkOutResponse(
      open(`g_${garment}`, { d: "janji.com" }),
      `g_${garment}`,
      owner,
      watched().deps,
    );

    expect(response.headers.get("location")).toBe(stored);
  });
});

/**
 * A stranger opening the link of a garment on a SHARED kit, after
 * `change`: the kit's own rule refuses each of these.
 */
async function strangerOpensAfter(
  change: (
    kit: Readonly<{ owner: string; entryId: string; stranger: string }>,
  ) => Promise<unknown>,
) {
  const { owner, garment, entryId } = await garmentOnKit("runners");
  const stranger = await makeUser();
  const before = await linkOutResponse(
    open(`g_${garment}`),
    `g_${garment}`,
    stranger,
    watched().deps,
  );
  await change({ owner, entryId, stranger });
  const after = await linkOutResponse(
    open(`g_${garment}`),
    `g_${garment}`,
    stranger,
    watched().deps,
  );
  return [before.status, after.status];
}

describe("/out: what it inherits from the kit and the link", () => {
  it.each<
    [
      string,
      (
        kit: Readonly<{ owner: string; entryId: string; stranger: string }>,
      ) => Promise<unknown>,
    ]
  >([
    [
      "a kit held for review",
      ({ entryId }) =>
        core()
          .update(outfitEntries)
          .set({ moderationStatus: "hidden_pending_review" })
          .where(eq(outfitEntries.id, entryId)),
    ],
    [
      "a kit whose runner is banned",
      ({ owner }) =>
        core()
          .update(userProfiles)
          .set({ bannedAt: NOW })
          .where(eq(userProfiles.userId, owner)),
    ],
    [
      "a kit whose runner is leaving",
      ({ owner }) =>
        core()
          .insert(accountDeletions)
          .values({ userId: owner, requestedAt: NOW, purgeAfter: NOW + 1 }),
    ],
    [
      "a kit the viewer reported",
      ({ entryId, stranger }) =>
        core().insert(reports).values({
          id: newUlid(),
          reporterId: stranger,
          subjectType: "entry",
          subjectId: entryId,
          reason: "explicit",
          createdAt: NOW,
        }),
    ],
  ])("opens until it is %s, then answers 404", async (_case, change) => {
    expect(await strangerOpensAfter(change)).toStrictEqual([302, 404]);
  });

  it.each([
    ["the domain the page printed", "janji.com"],
    // Nothing to compare: the refusal alone answers.
    ["no domain", undefined],
  ])(
    "answers 404 for a link that lands on a denied domain, naming %s",
    async (_case, d) => {
      const { owner, garment } = await garmentOnKit(undefined);
      await core()
        .insert(linkLandings)
        .values({ url: LINK, landedDomain: "denied.example", checkedAt: NOW });
      await core()
        .insert(domainDenylist)
        .values({ domain: "denied.example", addedBy: "op", createdAt: NOW });

      const response = await linkOutResponse(
        open(`g_${garment}`, { d }),
        `g_${garment}`,
        owner,
        watched().deps,
      );

      expect(response.status).toBe(404);
    },
  );
});

describe("/out: the count", () => {
  it("writes one point per open, the garment and its product, in the work kept past the response", async () => {
    const { garment, productId } = await garmentOnKit("world");
    const { deps, points, settled } = watched();

    await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      undefined,
      deps,
    );
    await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      undefined,
      deps,
    );
    await settled();

    const point = { indexes: [productId], blobs: [garment, productId] };
    expect(points).toStrictEqual([point, point]);
  });

  it.each<[string, { method?: string; headers?: Record<string, string> }]>([
    ["a HEAD", { method: "HEAD" }],
    [
      "a prefetch",
      { headers: { "user-agent": BROWSER, "sec-purpose": "prefetch" } },
    ],
    [
      "an old-style prefetch",
      { headers: { "user-agent": BROWSER, purpose: "prefetch" } },
    ],
    ["no user agent", { headers: {} }],
    [
      "an unfurler",
      { headers: { "user-agent": "Slackbot-LinkExpanding 1.0" } },
    ],
  ])("redirects %s without counting it", async (_case, init) => {
    const { garment } = await garmentOnKit("world");
    const { deps, kept } = watched();

    const response = await linkOutResponse(
      open(`g_${garment}`, init),
      `g_${garment}`,
      undefined,
      deps,
    );

    expect(response.status).toBe(302);
    expect(kept).toHaveLength(0);
  });

  it("redirects a garment with no product without counting it", async () => {
    const { garment } = await garmentOnKit("world", { isProduct: false });
    const { deps, kept } = watched();

    const response = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      undefined,
      deps,
    );

    expect(response.status).toBe(302);
    expect(kept).toHaveLength(0);
  });

  it("still redirects when the write fails, and reports it", async () => {
    const { garment, productId } = await garmentOnKit("world");
    const failure = new Error("the dataset refused the point");
    const { deps, report, settled } = watched(() => {
      throw failure;
    });

    const response = await linkOutResponse(
      open(`g_${garment}`),
      `g_${garment}`,
      undefined,
      deps,
    );
    await settled();

    expect(response.status).toBe(302);
    expect(report).toHaveBeenCalledWith(failure, {
      surface: "link-out",
      productId,
    });
  });
});
