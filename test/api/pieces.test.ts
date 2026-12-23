import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  outfitEntries,
  products,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import { coreDb, env, primaryCoreDb } from "../../src/env";
import type { Audience } from "../../src/lib/contracts/audience";
import {
  onePieceSchemas,
  PAGE_MAX,
  piecesPageSchemas,
} from "../../src/lib/contracts/api-v1/reads";
import { newUlid } from "../../src/lib/ids";
import { piecesSelect } from "../../src/modules/api/pieces";
import { operationRows } from "../../src/modules/api/operation-rows";
import {
  makeEntry,
  makeItem,
  makeRun,
  makeVerifiedUser,
  NOW,
  resetTables,
} from "../feed/helpers";
import { UNREAD, readApi, runnerWithToken } from "./helpers";

const AN_ID = "01J0ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A JSON body's null. Parsed rather than written, as
 * `test/feed/judged-conditions.test.ts` does: `unicorn/no-null` forbids
 * the literal.
 */
const NULL = z.null().parse(JSON.parse("null"));

/**
Ids in the order the API pages them: a ULID's characters sort as its bytes.
*/
function byId(left: string, right: string): number {
  return left.localeCompare(right, "en");
}

/**
 * `/v1/pieces` and `/v1/pieces/{pieceId}` (design 346 §Endpoints) on real
 * D1, through the Worker's own deps: each scope, the indicators, and a
 * piece outside a capped token's view answering as a made-up id does.
 */
const db = primaryCoreDb();

beforeEach(async () => {
  await resetTables();
});

/**
A piece worn on one run whose kit has `audience`.
*/
async function wornOn(userId: string, audience: Audience, name = "Piece") {
  const itemId = await makeItem({ userId, name });
  const runId = await makeRun({ userId });
  const entryId = await makeEntry({
    userId,
    runId,
    audience,
    itemIds: [itemId],
  });
  return { itemId, entryId };
}

async function bodyOf(response: Response): Promise<unknown> {
  expect(response.status).toBe(200);
  return response.json();
}

/**
A page of the closet under an `everything` token, parsed.
*/
async function everythingPage(path: string, token: string) {
  const body = await bodyOf(await readApi(path, token));
  return piecesPageSchemas().everything.parse(body);
}

describe("/v1/pieces", () => {
  it("reads the whole closet under everything, newest first, each piece's facts", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const productId = newUlid();
    await db.insert(products).values({
      id: productId,
      brandId: newUlid(),
      name: "Harrier Half-Zip",
      normalizedName: "harrier half-zip",
      createdBy: userId,
      createdAt: NOW,
    });
    // Two pieces added in one millisecond are ordered by their ids' random
    // part, so the test names them by id rather than by when it made them.
    const [older, newer] = [
      await makeItem({ userId }),
      await makeItem({ userId }),
    ].toSorted(byId);
    await db
      .update(wardrobeItems)
      .set({ name: "Old tee", type: "tee" })
      .where(eq(wardrobeItems.id, String(older)));
    await db
      .update(wardrobeItems)
      .set({
        name: "Half-zip",
        brand: "Tracksmith",
        productId,
        retired: true,
        retiredAt: NOW + 60,
      })
      .where(eq(wardrobeItems.id, String(newer)));
    const body = await bodyOf(await readApi("/v1/pieces", token));
    expect(piecesPageSchemas().everything.parse(body)).toStrictEqual(body);
    expect(body).toStrictEqual({
      data: [
        {
          id: newer,
          name: "Half-zip",
          brand: "Tracksmith",
          model: "Harrier Half-Zip",
          category: "top",
          type: NULL,
          retired: true,
          retiredAt: new Date((NOW + 60) * 1000).toISOString(),
          addedAt: new Date(NOW * 1000).toISOString(),
          onSharedRun: false,
          onPublicRun: false,
          closetPublic: false,
        },
        expect.objectContaining({
          id: older,
          brand: NULL,
          model: NULL,
          type: "tee",
          retired: false,
          retiredAt: NULL,
        }),
      ],
      scope: "everything",
    });
  });

  it("says a piece is retired when it has no date for it (#2072)", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const { itemId } = await wornOn(userId, "private");
    await db
      .update(wardrobeItems)
      .set({ retired: true })
      .where(eq(wardrobeItems.id, itemId));
    expect(await bodyOf(await readApi("/v1/pieces", token))).toMatchObject({
      data: [{ id: itemId, retired: true, retiredAt: NULL }],
    });
  });

  it("reads none of another runner's pieces", async () => {
    const { token } = await runnerWithToken("everything");
    const other = await makeVerifiedUser();
    await wornOn(other, "world");
    const body = await bodyOf(await readApi("/v1/pieces", token));
    expect(body).toStrictEqual({ data: [], scope: "everything" });
  });

  it("marks a piece on a shared run, on a public run, and on neither", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const shared = await wornOn(userId, "runners");
    const world = await wornOn(userId, "world");
    const kept = await wornOn(userId, "private");
    const { data } = await everythingPage("/v1/pieces", token);
    const flags = new Map(
      data.map(({ id, onSharedRun, onPublicRun }) => [
        id,
        [onSharedRun, onPublicRun],
      ]),
    );
    expect(flags.get(shared.itemId)).toStrictEqual([true, false]);
    expect(flags.get(world.itemId)).toStrictEqual([false, true]);
    expect(flags.get(kept.itemId)).toStrictEqual([false, false]);
  });

  it.each([
    ["the page and the closet are both on", {}, true],
    ["the page is off", { publicProfile: false }, false],
    ["the closet is off", { publicCloset: false }, false],
    ["the runner has no handle", { username: NULL }, false],
  ])(
    "says the closet is public only while it is on the web: %s",
    async (_, change, isPublic) => {
      const { userId, token } = await runnerWithToken("everything");
      await makeItem({ userId });
      await db
        .update(userProfiles)
        .set({ publicProfile: true, publicCloset: true, ...change })
        .where(eq(userProfiles.userId, userId));
      const { data } = await everythingPage("/v1/pieces", token);
      expect(data.map((piece) => piece.closetPublic)).toStrictEqual([isPublic]);
    },
  );

  it("says a closet the runner never opened is not public", async () => {
    const { userId, token } = await runnerWithToken("everything");
    await makeItem({ userId });
    const { data } = await everythingPage("/v1/pieces", token);
    expect(data.map((piece) => piece.closetPublic)).toStrictEqual([false]);
  });

  it("reads only the pieces on shared or public runs under shared_and_public", async () => {
    const { userId, token } = await runnerWithToken("shared_and_public");
    const shared = await wornOn(userId, "runners", "Shared");
    const world = await wornOn(userId, "world", "Public");
    await wornOn(userId, "private", "Private");
    await wornOn(userId, "groups", "Groups");
    await makeItem({ userId, name: "Never worn" });
    const hidden = await wornOn(userId, "runners", "Hidden");
    await db
      .update(outfitEntries)
      .set({ moderationStatus: "removed" })
      .where(eq(outfitEntries.id, hidden.entryId));
    const body = await bodyOf(await readApi("/v1/pieces", token));
    const page = piecesPageSchemas().shared_and_public.parse(body);
    expect(page.scope).toBe("shared_and_public");
    expect(page.data.map(({ id }) => id).toSorted(byId)).toStrictEqual(
      [shared.itemId, world.itemId].toSorted(byId),
    );
  });

  it("pages by its cursor, and says no next page on the last", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      ids.push(await makeItem({ userId, name: `Piece ${String(index)}` }));
    }
    // Newest first is by id: a ULID is its time, to the millisecond.
    const newestFirst = ids.toSorted(byId).toReversed();
    const first = await everythingPage("/v1/pieces?limit=2", token);
    expect(first.data.map(({ id }) => id)).toStrictEqual(
      newestFirst.slice(0, 2),
    );
    expect(first.next).toMatch(/^[\w-]+$/u);
    const second = await everythingPage(
      `/v1/pieces?limit=2&cursor=${String(first.next)}`,
      token,
    );
    expect(second.data.map(({ id }) => id)).toStrictEqual(newestFirst.slice(2));
    expect(second.next).toBeUndefined();
    const exact = await everythingPage("/v1/pieces?limit=3", token);
    expect(exact.next).toBeUndefined();
  });

  it("holds a page to 200 when no limit is given", async () => {
    const { userId, token } = await runnerWithToken("everything");
    // Ten rows a statement: D1 binds at most 100 values to one.
    for (let index = 0; index <= PAGE_MAX; index += 10) {
      await db.insert(wardrobeItems).values(
        Array.from({ length: Math.min(10, PAGE_MAX + 1 - index) }, () => ({
          id: newUlid(),
          userId,
          category: "socks" as const,
          name: "Sock",
          createdAt: NOW,
        })),
      );
    }
    const page = await everythingPage("/v1/pieces", token);
    expect(page.data).toHaveLength(PAGE_MAX);
    expect(page.next).toBeDefined();
  });

  it.each([
    ["a limit of 0", "limit=0", "limit"],
    ["a limit past the page", "limit=201", "limit"],
    ["a limit that is not a number", "limit=ten", "limit"],
    ["a cursor that is no id", "cursor=bm90LWFuLWlk", "cursor"],
    ["a cursor that is not base64url", "cursor=a%2Bb", "cursor"],
  ])("refuses %s as a 400 naming it", async (_, query, name) => {
    const { token } = await runnerWithToken("everything");
    const response = await readApi(`/v1/pieces?${query}`, token);
    expect(response.status).toBe(400);
    const problem: unknown = await response.json();
    expect(problem).toMatchObject({
      detail: `${name} isn’t a value we can read.`,
    });
  });
});

describe("/v1/pieces/{pieceId}", () => {
  it("reads one piece of the holder's, in its scope's envelope", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const itemId = await makeItem({ userId, name: "Shell" });
    const body = await bodyOf(await readApi(`/v1/pieces/${itemId}`, token));
    expect(onePieceSchemas().everything.parse(body)).toStrictEqual(body);
    expect(body).toMatchObject({
      data: { id: itemId, name: "Shell" },
      scope: "everything",
    });
  });

  it("is the piece row's own answer, read from a table built for this test", async () => {
    const userId = await makeVerifiedUser();
    const itemId = await makeItem({ userId, name: "Shell" });
    const row = operationRows().find(({ id }) => id === "piece");
    const holder = {
      userId,
      tokenId: newUlid(),
      scope: "everything",
      lastUsedAt: NULL,
    } as const;
    const answer =
      row?.scheme === "apiToken"
        ? await row.handle({
            readBody: UNREAD,
            bodyType: undefined,
            connectingIp: undefined,
            ifNoneMatch: undefined,
            idempotencyKey: undefined,
            params: { pieceId: itemId },
            query: {},
            holder,
          })
        : undefined;
    expect(answer).toMatchObject({
      answer: "body",
      body: { data: { id: itemId, name: "Shell" }, scope: "everything" },
    });
  });

  it("answers another runner's piece, one outside a capped token's view, and a made-up id alike", async () => {
    const { userId, token } = await runnerWithToken("shared_and_public");
    const other = await makeVerifiedUser();
    const theirs = await wornOn(other, "world");
    const kept = await wornOn(userId, "private");
    const bodies = await Promise.all(
      [theirs.itemId, kept.itemId, newUlid()].map(async (id) => {
        const response = await readApi(`/v1/pieces/${id}`, token);
        expect(response.status).toBe(404);
        return response.text();
      }),
    );
    expect(new Set(bodies).size).toBe(1);
    const shown = await wornOn(userId, "runners");
    const body = await bodyOf(
      await readApi(`/v1/pieces/${shown.itemId}`, token),
    );
    expect(onePieceSchemas().shared_and_public.parse(body)).toMatchObject({
      data: { id: shown.itemId, onSharedRun: true },
    });
  });

  it.each([
    "not-an-id",
    "01J0ABCDEFGHJKMNPQRSTVWXY",
    "01j0abcdefghjkmnpqrstvwxyz",
  ])("answers %s, which is no id, as not found", async (id) => {
    const { token } = await runnerWithToken("everything");
    const response = await readApi(`/v1/pieces/${id}`, token);
    expect(response.status).toBe(404);
  });
});

/**
How many of a plan's lines seek a piece's kits.
*/
function kitSeeks(details: readonly string[]): number {
  return details.filter((detail) => detail.includes("entry_items_item")).length;
}

describe("the pieces read seeks its indexes (D1 bills rows scanned)", () => {
  it.each(["everything", "shared_and_public"] as const)(
    "reads the closet by its owner and each kit by the piece, under %s",
    async (scope) => {
      const holder = { userId: AN_ID, tokenId: AN_ID, scope, lastUsedAt: 1 };
      const { sql: text, params } = piecesSelect(
        coreDb(),
        holder,
        sql`1`,
        PAGE_MAX,
      ).toSQL();
      const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${text}`)
        .bind(...params)
        .all<{ detail: string }>();
      const details = plan.results.map(({ detail }) => detail);
      // The one scan is of the page itself, its rows chosen first.
      expect(
        details.filter((detail) => detail.startsWith("SCAN ")),
      ).toStrictEqual(["SCAN page"]);
      const pageAt = details.indexOf("SCAN page");
      expect(details.slice(0, 2)).toStrictEqual([
        "CO-ROUTINE page",
        expect.stringMatching(
          /^SEARCH wardrobe_items USING .*\(user_id=\?\)$/u,
        ),
      ]);
      // The indicators are read for the page's rows alone; only the
      // scope's filter is read before its LIMIT.
      expect(kitSeeks(details.slice(0, pageAt))).toBe(
        scope === "everything" ? 0 : 1,
      );
      expect(kitSeeks(details.slice(pageAt))).toBe(2);
      // Each kit read starts at the piece, never at the site's kits.
      expect(
        details.filter((detail) =>
          detail.includes(
            "outfit_entry_items USING COVERING INDEX entry_items_item (item_id=?)",
          ),
        ),
      ).toHaveLength(scope === "everything" ? 2 : 3);
      const kitReads = details.filter((detail) =>
        detail.includes("SEARCH outfit_entries "),
      );
      expect(kitReads).toHaveLength(scope === "everything" ? 2 : 3);
      expect(
        kitReads.filter((detail) => !detail.endsWith(" (id=?)")),
      ).toStrictEqual([]);
    },
  );
});
