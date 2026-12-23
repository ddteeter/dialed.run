import { eq } from "drizzle-orm";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";

import { linkReads, wardrobeItems } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import type { linkValuesSchema } from "../../src/lib/contracts/api-v1/links";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { Refused, Unreadable } from "../../src/modules/api/answers";
import { linkReadOf } from "../../src/modules/api/links";
import { deleteItem } from "../../src/modules/closet/service";
import type { LinkFill } from "../../src/modules/enrichment/link-reads";
import { enrichmentMessageSchema } from "../../src/modules/enrichment/queue-messages";
import { denyDomain } from "../../src/modules/safety/rules/denylist";
import { signedIn } from "../auth/app-sessions";
import { makeEntry, makeRun } from "../feed/helpers";
import { bodyOf, call } from "./helpers";

/**
 * Adding one piece by a pasted link (design 378 §B), through the real
 * frame: the read, its poll, the save and its repeats, and the bands.
 */
const db = primaryCoreDb();

const readSchema = z.object({ readId: z.string().max(26) });
const addedSchema = z.object({ data: z.object({ id: z.string().max(26) }) });

/**
A domain the Desk has denied, and a link on it.
*/
async function deniedLink(): Promise<string> {
  const domain = `denied-${newUlid().toLowerCase()}.com`;
  await denyDomain(domain, "operator", "link farm");
  return `https://${domain}/tee`;
}

function pieceNames(userId: string) {
  return db
    .select({ id: wardrobeItems.id, name: wardrobeItems.name })
    .from(wardrobeItems)
    .where(eq(wardrobeItems.userId, userId));
}

describe("POST /v1/link-reads", () => {
  it("starts a read, finds it again for the same link, and is polled", async () => {
    const { bearer } = await signedIn();
    const send = vi.spyOn(env.ENRICHMENT_QUEUE, "send").mockResolvedValue({
      metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
    });
    const url = `https://shop.example.com/${newUlid().toLowerCase()}`;
    const started = await call("/v1/link-reads", bearer, { body: { url } });
    expect(started.status).toBe(200);
    const { readId } = readSchema.parse(started.body);
    expect(started.body).toStrictEqual({
      readId,
      state: "pending",
      values: {},
    });
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: "read-link", readId });
    const again = await call("/v1/link-reads", bearer, { body: { url } });
    expect(again.body).toStrictEqual(started.body);
    expect(send).toHaveBeenCalledOnce();
    const polled = await call(`/v1/link-reads/${readId}`, bearer);
    expect(polled.body).toStrictEqual(started.body);
    send.mockRestore();
  });

  it("answers a link the catalogue had before reads were kept, whose id is no ULID", async () => {
    const { bearer } = await signedIn();
    // An id as core migration 0006 wrote one for each product with a link.
    // Read today: one that found no name is asked again after its first
    // day (#1896), and the next test's is.
    const readId = crypto.randomUUID().replaceAll("-", "");
    const url = `https://shop.example.com/${readId}`;
    await db
      .insert(linkReads)
      .values({ id: readId, url, status: "done", createdAt: nowSeconds() });
    const read = { readId, state: "missed", values: {} };
    const started = await call("/v1/link-reads", bearer, { body: { url } });
    expect(started).toMatchObject({ status: 200, body: read });
    expect(await bodyOf(`/v1/link-reads/${readId}`, bearer)).toStrictEqual(
      read,
    );
  });

  it("asks an old read that found no name again, by the id it had, though that is no ULID", async () => {
    const { bearer } = await signedIn();
    const send = vi.spyOn(env.ENRICHMENT_QUEUE, "send").mockResolvedValue({
      metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
    });
    const readId = crypto.randomUUID().replaceAll("-", "");
    const url = `https://shop.example.com/${readId}`;
    await db
      .insert(linkReads)
      .values({ id: readId, url, status: "done", createdAt: 1 });
    const started = await call("/v1/link-reads", bearer, { body: { url } });
    expect(started).toMatchObject({
      status: 200,
      body: { readId, state: "pending", values: {} },
    });
    expect(send).toHaveBeenCalledOnce();
    // The consumer parses what was sent, the old id included.
    expect(
      enrichmentMessageSchema.parse(send.mock.lastCall?.[0]),
    ).toStrictEqual({ type: "read-link", readId });
    send.mockRestore();
  });

  it("refuses text that is no link by its member, and a denied link", async () => {
    const { bearer } = await signedIn();
    const text = await call("/v1/link-reads", bearer, {
      body: { url: "a blue tee" },
    });
    expect(text.status).toBe(400);
    expect(text.body).toMatchObject({
      code: "INVALID_REQUEST",
      detail: "url isn’t a value we can read.",
      issues: [{ path: ["url"], code: "invalid_format" }],
    });
    const denied = await call("/v1/link-reads", bearer, {
      body: { url: await deniedLink() },
    });
    expect(denied.status).toBe(422);
    expect(denied.body).toMatchObject({ code: "LINK_DENIED" });
  });

  it("says each reason a link was not read", () => {
    const unread = { state: "unread" } as const;
    expect(linkReadOf({ ...unread, reason: "not-a-link" })).toStrictEqual(
      new Unreadable("url"),
    );
    expect(linkReadOf({ ...unread, reason: "denied" })).toStrictEqual(
      new Refused("LINK_DENIED"),
    );
    const over = { ...unread, reason: "over-limit", until: 1000 } as const;
    expect(linkReadOf(over, 940)).toStrictEqual(
      new Refused("RATE_LIMITED", 60),
    );
    expect(linkReadOf(over, 1000)).toStrictEqual(
      new Refused("RATE_LIMITED", 1),
    );
    expect(() => linkReadOf({ ...unread, reason: "failed" })).toThrow(
      new Error("a link's read could not be started"),
    );
  });

  it("answers a poll of no read as a miss", async () => {
    const { bearer } = await signedIn();
    const readId = newUlid();
    expect(await bodyOf(`/v1/link-reads/${readId}`, bearer)).toStrictEqual({
      readId,
      state: "missed",
      values: {},
    });
  });

  it("fills on the wire what a read fills, member for member", () => {
    expectTypeOf<LinkFill>().toEqualTypeOf<
      z.output<ReturnType<typeof linkValuesSchema>>
    >();
  });
});

describe("POST /v1/closet/pieces", () => {
  const garment = { category: "top", name: "Wind shell" };

  it("saves the piece once per key, and says where it is", async () => {
    const { userId, bearer } = await signedIn();
    const press = { body: { garment }, key: newUlid() };
    const added = await call("/v1/closet/pieces", bearer, press);
    expect(added.status).toBe(201);
    const { id } = addedSchema.parse(added.body).data;
    expect(added.body).toStrictEqual({ data: { id } });
    expect(added.headers.get("location")).toBe(`/v1/closet/pieces/${id}`);
    expect(added.headers.get("cache-control")).toBe("private, no-store");
    const repeat = await call("/v1/closet/pieces", bearer, press);
    expect(repeat.status).toBe(201);
    expect(repeat.body).toStrictEqual(added.body);
    expect(await pieceNames(userId)).toStrictEqual([
      { id, name: "Wind shell" },
    ]);
  });

  it("refuses a press with no key, or one that is no ULID, and saves nothing", async () => {
    const { userId, bearer } = await signedIn();
    for (const key of [undefined, "again"]) {
      const refused = await call("/v1/closet/pieces", bearer, {
        body: { garment },
        ...(key !== undefined && { key }),
      });
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        code: "INVALID_REQUEST",
        issues: [{ path: ["Idempotency-Key"] }],
      });
    }
    expect(await pieceNames(userId)).toStrictEqual([]);
  });

  it("refuses a garment the contract does not take", async () => {
    const { bearer } = await signedIn();
    const refused = await call("/v1/closet/pieces", bearer, {
      body: { garment: { ...garment, name: "" } },
      key: newUlid(),
    });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({
      issues: [{ path: ["garment", "name"], code: "too_small" }],
    });
  });

  it("refuses a denied link, and a repeat whose piece is gone", async () => {
    const { userId, bearer } = await signedIn();
    const denied = await call("/v1/closet/pieces", bearer, {
      body: { garment: { ...garment, productUrl: await deniedLink() } },
      key: newUlid(),
    });
    expect(denied.status).toBe(422);
    expect(denied.body).toMatchObject({ code: "LINK_DENIED" });
    const press = { body: { garment }, key: newUlid() };
    const added = await call("/v1/closet/pieces", bearer, press);
    await deleteItem(db, userId, addedSchema.parse(added.body).data.id);
    const late = await call("/v1/closet/pieces", bearer, press);
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: "CONFLICT" });
    expect(await pieceNames(userId)).toStrictEqual([]);
  });
});

describe("GET /v1/closet/pieces/{pieceId}/bands", () => {
  it("counts the bands the runner's piece has a record in, and none for another's", async () => {
    const { userId, bearer } = await signedIn();
    const itemId = newUlid();
    await db.insert(wardrobeItems).values({
      id: itemId,
      userId,
      category: "top",
      name: "Tee",
      createdAt: 1_700_000_000,
    });
    const runId = await makeRun({ userId });
    await makeEntry({ userId, runId, itemIds: [itemId], verdict: 0 });
    // A run with no weather is in no band.
    const path = `/v1/closet/pieces/${itemId}/bands`;
    expect(await bodyOf(path, bearer)).toStrictEqual({
      data: { bandCount: 0 },
    });
    const other = await signedIn();
    expect(await bodyOf(path, other.bearer)).toStrictEqual({
      data: { bandCount: 0 },
    });
  });
});
