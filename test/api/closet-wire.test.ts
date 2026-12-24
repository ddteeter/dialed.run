/**
 * The app's closet rows on the wire (design 374 §B3): what one of a
 * runner's own pieces says through the Worker's frame, member by member —
 * its record, its working range, its product's defaults and what it is
 * made of, its link and what enrichment made of it, and the pieces it
 * pairs with — and that each is left out when the closet has nothing to
 * say. `./closet.test.ts` holds the rows' filters, refusals and photos.
 */
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import samplePhotoBytes from "../fixtures/sample-photo.bin";
import { user } from "../../src/db/schema-auth";
import {
  outfitEntries,
  outfitEntryItems,
  productLinks,
  products,
  runs,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { API_ORIGIN } from "../../src/lib/api-origin";
import { closetSchemas } from "../../src/lib/contracts/api-v1/closet";
import { apiInstant } from "../../src/lib/contracts/api-v1/reads";
import { garmentVersionId } from "../../src/lib/garment-photo-key";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { apiDeps, serveApi } from "../../src/modules/api";
import { createItem, getOwnedItem } from "../../src/modules/closet/service";
import { isPhotoBeingChecked } from "../../src/modules/closet/ops";
import { uploadItemPhoto } from "../../src/modules/closet/photos";
import { abandonedBefore } from "../../src/modules/enrichment/abandon";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";
import { urlKey } from "../../src/modules/products/links";
import type { Classify } from "../../src/modules/safety/screening";
import { signedIn } from "../auth/app-sessions";

const db = primaryCoreDb();

/**
The link a linked piece carries, and the page its product's specs came from.
*/
const LINK = "https://janji.com/p/rover";
const SPEC_PAGE = "https://www.rabbit.run/p/rover";

/**
A screening that passes every photo, so no test reaches the network.
*/
const clean: Classify = () =>
  Promise.resolve({
    flagged: false,
    scores: {
      sexual: 0,
      violence: 0,
      "violence/graphic": 0,
      "self-harm": 0,
      "self-harm/intent": 0,
      "self-harm/instructions": 0,
    },
  });

/**
`id`'s piece in full, as the runner holding `bearer` reads it.
*/
async function detailOf(id: string, bearer: string) {
  const answered = await serveApi(
    new Request(`${API_ORIGIN}/v1/closet/pieces/${id}`, {
      headers: { authorization: `Bearer ${bearer}` },
    }),
    { ...apiDeps(), keepAlive: vi.fn() },
  );
  expect(answered.status).toBe(200);
  return closetSchemas().one.parse(await answered.json()).data;
}

/**
 * A run `userId` wore `itemIds` on, with `verdict`, `distanceM` long and
 * started and logged `createdAt`, or logged later at `loggedAt`.
 */
async function logEntry(
  userId: string,
  itemIds: readonly string[],
  run: Readonly<{
    verdict: number | undefined;
    distanceM: number;
    createdAt: number;
    loggedAt?: number;
  }>,
) {
  const runId = newUlid();
  await db.insert(runs).values({
    id: runId,
    userId,
    source: "manual",
    startedAt: run.createdAt,
    durationS: 2400,
    distanceM: run.distanceM,
    title: "Test run",
  });
  const entryId = newUlid();
  await db.insert(outfitEntries).values({
    id: entryId,
    runId,
    userId,
    verdict: run.verdict,
    audience: "runners",
    createdAt: run.loggedAt ?? run.createdAt,
  });
  for (const itemId of itemIds) {
    await db.insert(outfitEntryItems).values({ entryId, itemId });
  }
}

/**
 * A piece of `userId`'s linked to a product of its own brand, carrying
 * `LINK`, with the product's row set as `product` says.
 */
async function linkedPiece(
  userId: string,
  product: Partial<typeof products.$inferInsert>,
) {
  const brand = await createOrGetBrand(db, `Janji ${newUlid()}`);
  const made = await createOrGetProduct(db, {
    brandId: brand.id,
    name: "Rover Half-Zip",
    createdBy: userId,
  });
  await db.update(products).set(product).where(eq(products.id, made.id));
  return createItem(db, userId, {
    category: "top",
    name: "Rover Half-Zip",
    brand: "Janji",
    productId: made.id,
    productUrl: LINK,
  });
}

type Detail = Awaited<ReturnType<typeof detailOf>>;

/**
The member `key` of `id`'s piece, as the runner holding `bearer` reads it.
*/
async function memberOf<Key extends keyof Detail>(
  id: string,
  bearer: string,
  key: Key,
): Promise<Detail[Key]> {
  const data = await detailOf(id, bearer);
  return data[key];
}

/**
What enrichment made of `id`'s link, as the runner holding `bearer` reads it.
*/
async function outcomeOf(id: string, bearer: string) {
  const { outcome } = await memberOf(id, bearer, "link");
  return outcome;
}

describe("a piece's record", () => {
  it("was last worn when its run was, not when its kit was logged (#2071)", async () => {
    const runner = await signedIn();
    const shirt = await createItem(db, runner.userId, {
      category: "top",
      name: "Shirt",
    });
    const aYearAgo = nowSeconds() - 365 * 24 * 3600;
    await logEntry(runner.userId, [shirt.id], {
      verdict: 0,
      distanceM: 5000,
      createdAt: aYearAgo,
      loggedAt: nowSeconds(),
    });
    const { record } = await detailOf(shirt.id, runner.bearer);
    expect(record?.lastWornAt).toBe(apiInstant(aYearAgo));
    expect(record?.buckets).toContain("retire_candidate");
  });

  it("counts its runs, verdicts each way, mileage and buckets, and names what it is dialed with", async () => {
    const runner = await signedIn();
    const shirt = await createItem(db, runner.userId, {
      category: "top",
      name: "Shirt",
    });
    const shorts = await createItem(db, runner.userId, {
      category: "bottom",
      name: "Shorts",
    });
    const lastRun = nowSeconds() - 3600;
    const dialed = { verdict: 0, distanceM: 5000, createdAt: lastRun - 600 };
    for (let index = 0; index < 3; index += 1) {
      await logEntry(runner.userId, [shirt.id, shorts.id], dialed);
    }
    await logEntry(runner.userId, [shirt.id], {
      verdict: 1,
      distanceM: 3000,
      createdAt: lastRun - 300,
    });
    await logEntry(runner.userId, [shirt.id], {
      verdict: -2,
      distanceM: 2000,
      createdAt: lastRun,
    });
    await logEntry(runner.userId, [shirt.id], {
      verdict: undefined,
      distanceM: 1000,
      createdAt: lastRun - 900,
    });

    const { record } = await detailOf(shirt.id, runner.bearer);
    expect(record).toStrictEqual({
      runCount: 6,
      verdictCount: 5,
      dialedCount: 3,
      warmCount: 1,
      coldCount: 1,
      lastWornAt: apiInstant(lastRun),
      mileageM: 21_000,
      buckets: ["most_dialed"],
      pairsWith: [{ pieceId: shorts.id, count: 3 }],
    });
  });

  it("is left out for a piece never worn", async () => {
    const runner = await signedIn();
    const cap = await createItem(db, runner.userId, {
      category: "headwear",
      name: "Cap",
    });
    const data = await detailOf(cap.id, runner.bearer);
    expect(data).not.toHaveProperty("record");
  });
});

describe("a piece's working range", () => {
  it("says where the piece works, and is left out where nothing says", async () => {
    const runner = await signedIn();
    const buff = await createItem(db, runner.userId, {
      category: "accessory",
      name: "Buff",
      estTempLowC: -5,
      estTempHighC: 10,
    });
    const shoe = await createItem(db, runner.userId, {
      category: "shoes",
      name: "Daily trainer",
    });
    expect(await memberOf(buff.id, runner.bearer, "range")).toStrictEqual({
      lowC: -5,
      highC: 10,
    });
    expect(await detailOf(shoe.id, runner.bearer)).not.toHaveProperty("range");
  });
});

describe("a piece's product", () => {
  it("lends a linked piece its defaults and its category hint, and a generic piece none", async () => {
    const runner = await signedIn();
    const linked = await linkedPiece(runner.userId, {
      weight: "light",
      fabric: "synthetic",
      windResistant: true,
      waterResistant: false,
      categoryHint: "top",
    });
    const generic = await createItem(db, runner.userId, {
      category: "top",
      name: "Green L/S Crew",
    });
    expect(await memberOf(linked.id, runner.bearer, "defaults")).toStrictEqual({
      weight: "light",
      fabric: "synthetic",
      windResistant: true,
      waterResistant: false,
      categoryHint: "top",
    });
    expect(await detailOf(generic.id, runner.bearer)).not.toHaveProperty(
      "defaults",
    );
  });

  it("quotes what the linked product is made of, in its words and in its parts", async () => {
    const runner = await signedIn();
    const parts = [
      { part: "Body", materials: [{ material: "nylon", pct: 100 }] },
    ];
    const labelled = await linkedPiece(runner.userId, {
      fabricComposition: "100% nylon",
      fabricParts: JSON.stringify(parts),
    });
    const unlabelled = await linkedPiece(runner.userId, {
      categoryHint: "top",
    });
    const generic = await createItem(db, runner.userId, {
      category: "top",
      name: "Green L/S Crew",
    });
    expect(
      await memberOf(labelled.id, runner.bearer, "composition"),
    ).toStrictEqual({ verbatim: "100% nylon", parts });
    // A product with no label says no words and no parts.
    expect(
      await memberOf(unlabelled.id, runner.bearer, "composition"),
    ).toStrictEqual({ parts: [] });
    expect(await detailOf(generic.id, runner.bearer)).not.toHaveProperty(
      "composition",
    );
  });
});

describe("a piece's link and what enrichment made of it", () => {
  it("shows the link, the site its specs came from, and that they were found", async () => {
    const runner = await signedIn();
    const piece = await linkedPiece(runner.userId, {
      sourceUrl: SPEC_PAGE,
      extractionStatus: "done",
      extracted: JSON.stringify({
        rung: "jsonld",
        found: {},
        written: { weight: "light" },
      }),
    });
    expect(await memberOf(piece.id, runner.bearer, "link")).toStrictEqual({
      url: LINK,
      outcome: { kind: "found", source: "rabbit.run" },
      specSource: "rabbit.run",
    });
  });

  it("says a page read had nothing, naming the page where there was one", async () => {
    const runner = await signedIn();
    const named = await linkedPiece(runner.userId, {
      sourceUrl: SPEC_PAGE,
      extractionStatus: "done",
    });
    const unnamed = await linkedPiece(runner.userId, {
      extractionStatus: "done",
    });
    expect(await memberOf(named.id, runner.bearer, "link")).toStrictEqual({
      url: LINK,
      outcome: { kind: "nothing", source: "rabbit.run" },
      specSource: "rabbit.run",
    });
    expect(await memberOf(unnamed.id, runner.bearer, "link")).toStrictEqual({
      url: LINK,
      outcome: { kind: "nothing" },
    });
  });

  it("says its page doesn't match when that page was read and set aside (#2133)", async () => {
    const runner = await signedIn();
    const piece = await linkedPiece(runner.userId, {
      sourceUrl: LINK,
      extractionStatus: "done",
    });
    await db.insert(productLinks).values({
      id: newUlid(),
      productId: String(piece.productId),
      url: LINK,
      urlKey: urlKey(LINK),
      domain: "janji.com",
      firstSeenAt: nowSeconds(),
      readOk: false,
    });
    expect(await outcomeOf(piece.id, runner.bearer)).toStrictEqual({
      kind: "mismatch",
    });
  });

  it("says a failed read is tried again inside its first day, and not after", async () => {
    const runner = await signedIn();
    const recent = await linkedPiece(runner.userId, {
      sourceUrl: SPEC_PAGE,
      extractionStatus: "failed",
    });
    const old = await linkedPiece(runner.userId, {
      sourceUrl: SPEC_PAGE,
      extractionStatus: "failed",
      createdAt: abandonedBefore() - 60,
    });
    expect(await outcomeOf(recent.id, runner.bearer)).toStrictEqual({
      kind: "unread",
      source: "rabbit.run",
      retrying: true,
    });
    expect(await outcomeOf(old.id, runner.bearer)).toStrictEqual({
      kind: "unread",
      source: "rabbit.run",
      retrying: false,
    });
  });

  it("says a read still under way is reading, and nothing more", async () => {
    const runner = await signedIn();
    const piece = await linkedPiece(runner.userId, {
      sourceUrl: SPEC_PAGE,
      extractionStatus: "pending",
    });
    expect(await outcomeOf(piece.id, runner.bearer)).toStrictEqual({
      kind: "reading",
    });
  });

  it("asks for a brand when a linked piece has no product and no brand", async () => {
    const runner = await signedIn();
    const piece = await createItem(db, runner.userId, {
      category: "top",
      name: "Rover Half-Zip",
      productUrl: LINK,
    });
    expect(await memberOf(piece.id, runner.bearer, "link")).toStrictEqual({
      url: LINK,
      outcome: { kind: "noIdentity" },
    });
  });

  it("waits on the runner's confirmation for a piece with a brand and no product", async () => {
    const runner = await signedIn();
    await db
      .update(user)
      .set({ emailVerified: false })
      .where(eq(user.id, runner.userId));
    const piece = await createItem(db, runner.userId, {
      category: "top",
      name: "Rover Half-Zip",
      brand: "Janji",
      productUrl: LINK,
    });
    expect(await memberOf(piece.id, runner.bearer, "link")).toStrictEqual({
      url: LINK,
      outcome: { kind: "unconfirmed" },
    });
  });

  it("says no more than not read for a confirmed runner's piece with a brand and no product (#2135)", async () => {
    const runner = await signedIn();
    await db
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.id, runner.userId));
    const piece = await createItem(db, runner.userId, {
      category: "top",
      name: "Rover Half-Zip",
      brand: "Janji",
      productUrl: LINK,
    });
    expect(await outcomeOf(piece.id, runner.bearer)).toStrictEqual({
      kind: "noProduct",
    });
  });

  it("says nothing of a link for a piece with none", async () => {
    const runner = await signedIn();
    const piece = await createItem(db, runner.userId, {
      category: "top",
      name: "Green L/S Crew",
    });
    expect(await memberOf(piece.id, runner.bearer, "link")).toStrictEqual({});
  });
});

describe("the pieces a piece pairs with", () => {
  it("names each with its photo and the dialed runs they share", async () => {
    const runner = await signedIn();
    const shirt = await createItem(db, runner.userId, {
      category: "top",
      name: "Shirt",
    });
    const shorts = await createItem(db, runner.userId, {
      category: "bottom",
      name: "Split shorts",
      brand: "Acme",
    });
    await import("@cf-wasm/photon/workerd");
    const { photoKey } = await uploadItemPhoto(
      db,
      runner.userId,
      shorts.id,
      new Uint8Array(samplePhotoBytes),
      "image/jpeg",
      clean,
    );
    const run = { verdict: 0, distanceM: 5000, createdAt: nowSeconds() };
    for (let index = 0; index < 3; index += 1) {
      await logEntry(runner.userId, [shirt.id, shorts.id], run);
    }
    const stored = await getOwnedItem(db, runner.userId, shorts.id);
    const path = (size: string) =>
      `/v1/closet/pieces/${shorts.id}/photos/${size}?v=${garmentVersionId(photoKey)}`;

    const { pairs } = await detailOf(shirt.id, runner.bearer);
    expect(pairs).toStrictEqual([
      {
        piece: {
          id: shorts.id,
          name: "Split shorts",
          brand: "Acme",
          category: "bottom",
          type: stored.type,
          retired: false,
          retiredAt: stored.retiredAt,
          addedAt: apiInstant(stored.createdAt),
          photo: {
            thumb: path("thumb"),
            card: path("card"),
            full: path("full"),
            checking: isPhotoBeingChecked(stored),
          },
        },
        count: 3,
      },
    ]);
  });
});
