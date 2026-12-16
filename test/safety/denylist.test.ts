import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/d1";

import {
  domainDenylist,
  idempotencyKeys,
  linkLandings,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { garmentSchema } from "../../src/lib/contracts";
import {
  createItem,
  DeniedLinkError,
  updateItem,
} from "../../src/modules/closet/service";
import {
  deniedLinksOf,
  isDeniedLink,
  isDeniedOnLanding,
} from "../../src/modules/safety/rules";
import {
  deniedDomains,
  denyDomain,
  undenyDomain,
} from "../../src/modules/safety/rules/denylist";

import { FIELD_REFUSAL_CODE } from "../../src/lib/field-refusal";
import { publicSuffixRefusal } from "../../src/modules/safety/rules/public-suffix";
import { makeUser, resetSafetyTables } from "./helpers";
import { nowSeconds } from "../../src/lib/now";

function core() {
  return primaryCoreDb();
}

function garmentWith(url?: string) {
  return garmentSchema.parse({
    category: "top",
    name: "Long sleeve",
    ...(url !== undefined && { productUrl: url }),
  });
}

describe("the denylist itself", () => {
  beforeEach(resetSafetyTables);

  it("denies nothing until someone says so", async () => {
    expect(await isDeniedLink("https://janji.com/x")).toBe(false);
  });

  it("denies a domain a reviewer added", async () => {
    await denyDomain("spam.example", await makeUser(), "link farm");
    expect(await isDeniedLink("https://spam.example/x")).toBe(true);
  });

  it.each([
    ["co.uk", "co.uk"],
    ["https://www.github.io/item", "github.io"],
  ])(
    "refuses %s on the Domain field and stores nothing, since it would deny every site under it (#1312)",
    async (typed, site) => {
      await expect(
        denyDomain(typed, await makeUser(), "counterfeit shop"),
      ).rejects.toMatchObject({
        code: FIELD_REFUSAL_CODE,
        issues: [{ path: ["domain"], message: publicSuffixRefusal(site) }],
      });
      expect(await core().select().from(domainDenylist)).toStrictEqual([]);
    },
  );

  it("denies a site under a shared ending (#1312)", async () => {
    await denyDomain("https://shop.github.io/x", await makeUser(), "spam");
    expect(await isDeniedLink("https://shop.github.io/y")).toBe(true);
    expect(await isDeniedLink("https://other.github.io/y")).toBe(false);
  });

  it("normalises what the reviewer pasted", async () => {
    // A reviewer's clipboard holds the URL, not the bare host. Both must
    // land on the same row or the entry silently misses.
    await denyDomain(
      "https://www.spam.example/some/page",
      await makeUser(),
      "spam",
    );
    expect(await isDeniedLink("https://spam.example/other")).toBe(true);
    expect(await isDeniedLink("https://www.spam.example/")).toBe(true);
  });

  it("normalises a bare host the same way, down to the www and the spaces", async () => {
    // The other branch: `domainOf` handles anything with a scheme, and a
    // reviewer who types the host alone falls through to a separate
    // normaliser. If the two disagree, a denial lands on a row no link
    // ever matches — "  WWW.Spam.Example " and "spam.example" must be
    // one domain.
    await denyDomain("  WWW.Spam.Example ", await makeUser(), "spam");

    expect(await isDeniedLink("https://spam.example/x")).toBe(true);
    expect(await isDeniedLink("https://www.spam.example/x")).toBe(true);
  });

  it("denies the same site written with the DNS root's dot (SA-L04)", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    expect(await isDeniedLink("https://spam.example./x")).toBe(true);
    expect(await isDeniedLink("https://www.Spam.Example./x")).toBe(true);
  });

  it("stores a typed dotted host so it still matches (SA-L04)", async () => {
    await denyDomain(" spam.example. ", await makeUser(), "spam");
    expect(await isDeniedLink("https://spam.example/x")).toBe(true);
    expect(await isDeniedLink("https://spam.example./x")).toBe(true);
  });

  it("stamps when a domain was denied, in seconds", async () => {
    const before = nowSeconds();
    await denyDomain("spam.example", await makeUser(), "spam");

    const [row] = await core()
      .select({ createdAt: domainDenylist.createdAt })
      .from(domainDenylist);

    // Bounded on both sides: a millisecond value is still "recent" to a
    // one-sided assertion, and every other time column in this schema
    // counts seconds.
    expect(row?.createdAt).toBeGreaterThanOrEqual(before - 5);
    expect(row?.createdAt).toBeLessThanOrEqual(before + 5);
  });

  it("denies nothing on a late duplicate of a keyed Deny after an Undeny (#1405)", async () => {
    const operator = await makeUser();
    await denyDomain("spam.example", operator, "link farm", "deny-key");
    const [listed] = await deniedDomains();
    await undenyDomain("spam.example", listed?.createdAt ?? 0);

    await denyDomain("spam.example", operator, "link farm", "deny-key");

    expect(await isDeniedLink("https://spam.example/x")).toBe(false);
    expect(
      await primaryCoreDb()
        .select({
          kind: idempotencyKeys.kind,
          targetId: idempotencyKeys.targetId,
        })
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.userId, operator)),
    ).toStrictEqual([{ kind: "domain_deny", targetId: "spam.example" }]);
  });

  it("keeps no key for a Deny refused as a public suffix", async () => {
    const operator = await makeUser();
    await expect(
      denyDomain("co.uk", operator, "shop", "suffix-key"),
    ).rejects.toThrow();
    expect(
      await primaryCoreDb()
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.userId, operator)),
    ).toStrictEqual([]);
  });

  it("does not deny a different site with a similar name", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    expect(await isDeniedLink("https://notspam.example/x")).toBe(false);
    expect(await isDeniedLink("https://spam.example.org/x")).toBe(false);
  });

  it("treats a garment with no link at all as not denied", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    // The closet's save path asks this about every garment, most of which
    // have no link. Answering here rather than guarding at the call site
    // is what makes the rule testable.
    expect(await isDeniedLink(undefined)).toBe(false);
  });

  it("treats an unparseable link as not denied, which is a different answer", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    // Invalid and denied are different facts with different messages;
    // conflating them tells a runner their good link was blocked.
    expect(await isDeniedLink("not a url")).toBe(false);
  });

  it("is idempotent, so adding a domain twice is not an error", async () => {
    const reviewer = await makeUser();
    await denyDomain("spam.example", reviewer, "spam");
    await denyDomain("spam.example", reviewer, "spam");
    expect(await isDeniedLink("https://spam.example/x")).toBe(true);
  });
});

describe("saving a garment with a denied link", () => {
  beforeEach(resetSafetyTables);

  it("is refused, with a message for the runner", async () => {
    const userId = await makeUser();
    await denyDomain("spam.example", userId, "spam");

    await expect(
      createItem(core(), userId, garmentWith("https://spam.example/x")),
    ).rejects.toThrow(DeniedLinkError);
  });

  it("says what happened without naming the list", () => {
    // A message that explained which list, or why, would turn a
    // moderation tool into a probe anyone can query.
    const error = new DeniedLinkError();
    expect(error.message).toContain("isn't allowed here");
    expect(error.message).not.toMatch(/denylist|blocked domain|spam/i);
  });

  it("lands on the link field, as F's other field issues do (round 43 #93)", () => {
    expect(new DeniedLinkError().issues).toEqual([
      {
        path: ["productUrl"],
        message: "That link isn't allowed here. Remove it to save the rest.",
      },
    ]);
  });

  it("is refused on edit too, not only on create", async () => {
    const userId = await makeUser();
    const item = await createItem(core(), userId, garmentWith());
    await denyDomain("spam.example", userId, "spam");

    // Checked on the way in at BOTH doors. A link already stored is one
    // already rendered to someone.
    await expect(
      updateItem(
        core(),
        userId,
        item.id,
        garmentWith("https://spam.example/x"),
      ),
    ).rejects.toThrow(DeniedLinkError);
  });

  it("leaves an ordinary link alone", async () => {
    const userId = await makeUser();
    await denyDomain("spam.example", userId, "spam");

    const item = await createItem(
      core(),
      userId,
      garmentWith("https://janji.com/p/tee"),
    );
    expect(item.productUrl).toBe("https://janji.com/p/tee");
  });

  it("leaves a garment with no link alone", async () => {
    const userId = await makeUser();
    await denyDomain("spam.example", userId, "spam");
    const item = await createItem(core(), userId, garmentWith());
    expect(item.id).toBeTruthy();
  });
});

describe("denying a domain denies everything under it (design 163, Q2)", () => {
  beforeEach(resetSafetyTables);

  it("denies a subdomain of a denied host, at any depth", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    expect(await isDeniedLink("https://shop.spam.example/x")).toBe(true);
    expect(await isDeniedLink("https://a.b.spam.example/x")).toBe(true);
  });

  it("does not deny the parent of a denied subdomain", async () => {
    await denyDomain("shop.spam.example", await makeUser(), "spam");
    expect(await isDeniedLink("https://spam.example/x")).toBe(false);
    expect(await isDeniedLink("https://other.spam.example/x")).toBe(false);
  });

  it("never treats a TLD row as a parent", async () => {
    // A host's last label alone is never one of its suffixes: a row
    // reading "example" must not deny every site under it. `denyDomain`
    // refuses one now (#1312), so the row is written as an older one was.
    await core()
      .insert(domainDenylist)
      .values({
        domain: "example",
        addedBy: await makeUser(),
        reason: "spam",
        createdAt: nowSeconds(),
      });
    expect(await isDeniedLink("https://spam.example/x")).toBe(false);
  });
});

describe("deniedLinksOf, the batched read every surface asks", () => {
  beforeEach(resetSafetyTables);

  it("answers a mixed batch with the links as given", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");

    const denied = await deniedLinksOf(core(), [
      "https://www.spam.example/a",
      "https://shop.spam.example/b",
      "https://janji.com/p/tee",
      undefined,
    ]);

    expect(denied).toEqual(
      new Set(["https://www.spam.example/a", "https://shop.spam.example/b"]),
    );
  });

  it("is empty for a batch with no links at all, and makes no read", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    const queries: string[] = [];
    const watched = drizzle(env.DIALED_CORE, {
      logger: {
        logQuery(sql) {
          queries.push(sql);
        },
      },
    });
    expect(await deniedLinksOf(watched, [])).toEqual(new Set());
    expect(await deniedLinksOf(watched, [undefined, "not a url"])).toEqual(
      new Set(),
    );
    expect(queries).toEqual([]);
  });

  it("never names an unparseable or http link, which is invalid rather than denied", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    expect(
      await deniedLinksOf(core(), [
        "not a url",
        ["http:", "//spam.example/x"].join(""),
      ]),
    ).toEqual(new Set());
  });

  it("reads whichever handle it is given, so a page can ask its replica", async () => {
    // The display read takes the caller's handle (owner Q4). A denial
    // written through one handle is read back through another.
    await denyDomain("spam.example", await makeUser(), "spam");
    expect(
      await deniedLinksOf(drizzle(env.DIALED_CORE), ["https://spam.example/x"]),
    ).toEqual(new Set(["https://spam.example/x"]));
  });
});

/**
An https link whose host is `labels` labels: one-letter ones, then `parent`.
*/
function deepLink(labels: number, parent = "com"): string {
  const parentLabels = parent.split(".").length;
  return `https://${"a.".repeat(labels - parentLabels)}${parent}/p`;
}

describe("deniedLinksOf, whatever the number of parent domains", () => {
  beforeEach(resetSafetyTables);

  it("answers for a link with more parent domains than D1 binds parameters", async () => {
    expect(await deniedLinksOf(core(), [deepLink(102)])).toEqual(new Set());
  });

  it("answers for a link beside a deep one", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    const denied = await deniedLinksOf(core(), [
      "https://spam.example/p",
      deepLink(150),
    ]);
    expect(denied).toEqual(new Set(["https://spam.example/p"]));
  });

  it("still finds a denied parent above a deep host", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    const link = deepLink(150, "spam.example");
    expect(await deniedLinksOf(core(), [link])).toEqual(new Set([link]));
  });

  it("answers for a batch of more links than D1 binds parameters", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    const links = Array.from(
      { length: 150 },
      (_, index) => `https://shop${String(index)}.example/p`,
    );
    const denied = await deniedLinksOf(core(), [
      ...links,
      "https://spam.example/p",
    ]);
    expect(denied).toEqual(new Set(["https://spam.example/p"]));
  });
});

describe("a link is denied by where it lands (R-176)", () => {
  beforeEach(resetSafetyTables);

  const LINK = "https://shop.example/out?to=elsewhere";

  it("records a landing on another domain, and denies the link once that domain is", async () => {
    expect(await isDeniedOnLanding(LINK, "https://spam.example/p")).toBe(false);
    expect(await deniedLinksOf(core(), [LINK])).toEqual(new Set());

    await denyDomain("spam.example", await makeUser(), "spam");
    expect(await deniedLinksOf(core(), [LINK])).toEqual(new Set([LINK]));
    expect(await isDeniedLink(LINK)).toBe(true);
    // The landing denies that link, not its domain.
    expect(await isDeniedLink("https://shop.example/other")).toBe(false);
  });

  it("answers denied at once when the landing is already denied", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    expect(await isDeniedOnLanding(LINK, "https://www.spam.example/p")).toBe(
      true,
    );
    expect(await isDeniedLink(LINK)).toBe(true);
  });

  it("denies by a denied parent of the landing, as for a typed link", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    expect(
      await isDeniedOnLanding(LINK, "https://cdn.shop.spam.example/p"),
    ).toBe(true);
  });

  it("answers by the link's own domain when it lands at home, and keeps no row", async () => {
    expect(await isDeniedOnLanding(LINK, "https://www.shop.example/p")).toBe(
      false,
    );
    await denyDomain("shop.example", await makeUser(), "spam");
    expect(await isDeniedOnLanding(LINK, "https://shop.example/p")).toBe(true);
    await expectNoLanding(LINK);
  });

  it("keeps only the latest landing for a link", async () => {
    await isDeniedOnLanding(LINK, "https://first.example/p");
    await isDeniedOnLanding(LINK, "https://second.example/p");
    const rows = await core().select().from(linkLandings);
    expect(rows.map((row) => [row.url, row.landedDomain])).toEqual([
      [LINK, "second.example"],
    ]);

    await denyDomain("first.example", await makeUser(), "spam");
    expect(await isDeniedLink(LINK)).toBe(false);
  });

  it("stamps when the landing was checked, in seconds", async () => {
    const before = nowSeconds();
    await isDeniedOnLanding(LINK, "https://elsewhere.example/p");
    const [row] = await core().select().from(linkLandings);
    expect(row?.checkedAt).toBeGreaterThanOrEqual(before);
    expect(row?.checkedAt).toBeLessThanOrEqual(nowSeconds());
  });

  it("refuses a read that landed with no https domain, and keeps no row", async () => {
    expect(
      await isDeniedOnLanding(
        LINK,
        ["http:", "//elsewhere.example/p"].join(""),
      ),
    ).toBe(true);
    expect(await isDeniedOnLanding(LINK, "not a url")).toBe(true);
    await expectNoLanding(LINK);
    expect(await isDeniedLink(LINK)).toBe(false);
  });

  it("answers a batch from both tables in one call", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    await isDeniedOnLanding(LINK, "https://spam.example/p");
    await isDeniedOnLanding("https://fine.example/x", "https://ok.example/p");
    expect(
      await deniedLinksOf(core(), [
        LINK,
        "https://fine.example/x",
        "https://spam.example/typed",
        "https://janji.com/p",
      ]),
    ).toEqual(new Set([LINK, "https://spam.example/typed"]));
  });
});

async function expectNoLanding(url: string): Promise<void> {
  const rows = await core()
    .select()
    .from(linkLandings)
    .where(eq(linkLandings.url, url));
  expect(rows).toEqual([]);
}

describe("the Desk's list of denied domains (#1166)", () => {
  beforeEach(resetSafetyTables);

  it("lists every row newest first, with its reason and who added it", async () => {
    const operator = await makeUser({ username: "ops_owner" });
    // Newest is not first by name, so an order by domain fails here.
    await core()
      .insert(domainDenylist)
      .values([
        {
          domain: "bit.ly",
          addedBy: "seed",
          reason: "link shortener",
          createdAt: 100,
        },
        {
          domain: "zzz.example",
          addedBy: operator,
          reason: "spam",
          createdAt: 300,
        },
        {
          domain: "aaa.example",
          addedBy: operator,
          reason: "fraud",
          createdAt: 200,
        },
      ]);

    expect(await deniedDomains()).toStrictEqual([
      {
        domain: "zzz.example",
        reason: "spam",
        who: "@ops_owner",
        createdAt: 300,
      },
      {
        domain: "aaa.example",
        reason: "fraud",
        who: "@ops_owner",
        createdAt: 200,
      },
      {
        domain: "bit.ly",
        reason: "link shortener",
        who: "seed",
        createdAt: 100,
      },
    ]);
  });

  it("orders rows of one moment by domain", async () => {
    await core()
      .insert(domainDenylist)
      .values([
        { domain: "tinyurl.com", addedBy: "seed", reason: "s", createdAt: 100 },
        { domain: "bit.ly", addedBy: "seed", reason: "s", createdAt: 100 },
      ]);
    const listed = await deniedDomains();
    expect(listed.map(({ domain }) => domain)).toStrictEqual([
      "bit.ly",
      "tinyurl.com",
    ]);
  });

  it("names no one for a row whose adder has no handle", async () => {
    await core().insert(domainDenylist).values({
      domain: "spam.example",
      addedBy: "gone-account",
      createdAt: 100,
    });
    expect(await deniedDomains()).toStrictEqual([
      {
        domain: "spam.example",
        reason: undefined,
        who: undefined,
        createdAt: 100,
      },
    ]);
  });
});

/**
When spam.example's row was added, as the Desk lists it.
*/
async function spamListedAt(): Promise<number> {
  const listed = await deniedDomains();
  const row = listed.find(({ domain }) => domain === "spam.example");
  if (row === undefined) throw new Error("spam.example is not listed");
  return row.createdAt;
}

describe("undenying a domain (#1166)", () => {
  beforeEach(resetSafetyTables);

  it("lifts the denial for the domain and every host under it", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    await denyDomain("other.example", await makeUser(), "spam");

    await undenyDomain("spam.example", await spamListedAt());

    expect(await isDeniedLink("https://spam.example/x")).toBe(false);
    expect(await isDeniedLink("https://shop.spam.example/x")).toBe(false);
    expect(await isDeniedLink("https://other.example/x")).toBe(true);
  });

  it("leaves a parent's denial standing", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    await undenyDomain("shop.spam.example", await spamListedAt());
    expect(await isDeniedLink("https://shop.spam.example/x")).toBe(true);
  });

  it("refuses a retried Undeny that did not see a newer denial of the domain, and leaves it", async () => {
    // The first Undeny went through; another operator denied the domain
    // again since, for a new reason. The retry names the old row.
    await core()
      .insert(domainDenylist)
      .values({
        domain: "spam.example",
        addedBy: await makeUser(),
        reason: "again",
        createdAt: 500,
      });

    await expect(undenyDomain("spam.example", 400)).rejects.toThrow(
      "This changed since the page loaded.",
    );

    expect(await isDeniedLink("https://spam.example/x")).toBe(true);
    await undenyDomain("spam.example", 500);
    expect(await isDeniedLink("https://spam.example/x")).toBe(false);
  });

  it("answers a second Undeny of the same row as done", async () => {
    await denyDomain("spam.example", await makeUser(), "spam");
    const listedAt = await spamListedAt();
    await undenyDomain("spam.example", listedAt);

    await expect(
      undenyDomain("spam.example", listedAt),
    ).resolves.toBeUndefined();

    expect(await isDeniedLink("https://spam.example/x")).toBe(false);
  });
});

describe("what denyDomain stores (#1166)", () => {
  beforeEach(resetSafetyTables);

  it("takes the site once from what was typed, so www.www. loses one www.", async () => {
    // The form's confirm names `typedSite` of the same value; a second
    // pass would have stored example.com, a broader host than confirmed.
    await denyDomain(
      "https://www.www.example.com/item",
      await makeUser(),
      "spam",
    );
    const listed = await deniedDomains();
    expect(listed.map(({ domain }) => domain)).toStrictEqual([
      "www.example.com",
    ]);
  });
});
