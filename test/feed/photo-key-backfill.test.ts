import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { entryPhotos, idempotencyKeys } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { makeEntry, makeRun, makeUser, resetTables } from "./helpers";

/**
 * Migration 0005's backfill (design 321): a kit photo's key moved from its
 * own row to `idempotency_keys`, so the keys stored before it come with
 * it, and a retry of an upload that landed before the deploy still
 * answers the photo it made. The suite's database has every migration
 * applied already; this runs the backfill again over photos stored now,
 * which `ON CONFLICT DO NOTHING` makes safe to repeat.
 */
const migration: string = Object.values(
  import.meta.glob("../../src/db/migrations/core/0005_add_replay_guards.sql", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)
  .map(String)
  .join("");

const backfill = migration
  .split("--> statement-breakpoint")
  .map((statement) => statement.trim())
  .find((statement) => statement.includes("INSERT INTO `idempotency_keys`"));

function core() {
  return primaryCoreDb();
}

async function photo(entryId: string, idempotencyKey: string | undefined) {
  const id = newUlid();
  await core()
    .insert(entryPhotos)
    .values({
      id,
      entryId,
      photoKey: `entries/x/${entryId}/${id}.webp`,
      position: 0,
      idempotencyKey,
      fingerprint: "0000000000000000",
      screenStatus: "pass",
    });
  return `entries/x/${entryId}/${id}.webp`;
}

beforeEach(async () => {
  await resetTables();
});

describe("migration 0005's photo key backfill", () => {
  it("carries each keyed photo's key to its runner, naming the stored key, and skips a photo with none", async () => {
    const userId = await makeUser();
    const entryId = await makeEntry({
      userId,
      runId: await makeRun({ userId }),
    });
    const key = newUlid();
    const stored = await photo(entryId, key);
    await photo(entryId, undefined);

    expect(backfill).toBeDefined();
    await env.DIALED_CORE.prepare(backfill ?? "").run();
    // Again, as a re-applied migration would: still the one row.
    await env.DIALED_CORE.prepare(backfill ?? "").run();

    const rows = await core()
      .select({
        kind: idempotencyKeys.kind,
        key: idempotencyKeys.idempotencyKey,
        targetId: idempotencyKeys.targetId,
      })
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));
    expect(rows).toStrictEqual([
      { kind: "entry_photo", key, targetId: stored },
    ]);
  });
});
