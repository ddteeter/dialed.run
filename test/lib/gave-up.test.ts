import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  gaveUpClear,
  gaveUpClearPrefix,
  gaveUpUpsert,
  giveUpEach,
  MAX_RAW_ERROR_LENGTH,
  type GaveUpWrites,
} from "../../src/modules/ops/gave-up/gave-up";
import { gaveUp, imports } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { guarded } from "../../src/lib/sql/batch-guard";
import { gaveUpRow } from "../gave-up-rows";
import { batchOf, fakeMessage } from "../queue-fakes";

/**
 * The two writes behind the Desk's Gave up (R-119), and the dead-letter
 * loop that puts a job's own writes and its row in one batch.
 */

function db() {
  return drizzle(env.DIALED_CORE);
}

beforeEach(async () => {
  await db().delete(gaveUp);
});

describe("gaveUpUpsert", () => {
  it("records a job that gave up, first and last at the same moment", async () => {
    await gaveUpUpsert(
      db(),
      {
        kind: "weather",
        subjectId: "run-1",
        reason: "No weather.",
        rawError: "boom",
        tries: 5,
      },
      1000,
    );

    expect(await gaveUpRow("weather", "run-1")).toMatchObject({
      reason: "No weather.",
      rawError: "boom",
      tries: 5,
      firstFailedAt: 1000,
      lastFailedAt: 1000,
    });
  });

  it("keeps no more of a raw error than MAX_RAW_ERROR_LENGTH, on insert and on update", async () => {
    const fact = {
      kind: "weather" as const,
      subjectId: "run-long",
      reason: "No weather.",
      rawError: "x".repeat(MAX_RAW_ERROR_LENGTH + 1),
      tries: 1,
    };
    await gaveUpUpsert(db(), fact);
    const inserted = await gaveUpRow("weather", "run-long");
    expect(inserted?.rawError).toBe("x".repeat(MAX_RAW_ERROR_LENGTH));

    await gaveUpUpsert(db(), { ...fact, rawError: "y".repeat(5000) });
    const updated = await gaveUpRow("weather", "run-long");
    expect(updated?.rawError).toBe("y".repeat(MAX_RAW_ERROR_LENGTH));
  });

  it("stores no raw error when the writer had none", async () => {
    await gaveUpUpsert(db(), {
      kind: "weather",
      subjectId: "run-2",
      reason: "No weather.",
      tries: 1,
    });

    const row = await gaveUpRow("weather", "run-2");
    expect(row?.rawError).toBeNull();
  });

  it("makes a job that gives up again the same row: tries add, the first failure stays", async () => {
    const first = { kind: "enrichment", subjectId: "p-1", tries: 1 } as const;
    await gaveUpUpsert(
      db(),
      { ...first, reason: "Old.", rawError: "old" },
      1000,
    );
    await gaveUpUpsert(db(), { ...first, reason: "New.", tries: 4 }, 5000);

    const rows = await db().select().from(gaveUp);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.rawError).toBeNull();
    expect(rows[0]).toMatchObject({
      reason: "New.",
      tries: 5,
      firstFailedAt: 1000,
      lastFailedAt: 5000,
    });
  });

  it("keeps the same subject under two kinds apart", async () => {
    const fact = { subjectId: "same", reason: "x", tries: 1 };
    await gaveUpUpsert(db(), { ...fact, kind: "import" });
    await gaveUpUpsert(db(), { ...fact, kind: "weather" });

    expect(await db().select().from(gaveUp)).toHaveLength(2);
  });
});

describe("gaveUpUpsert under a condition (R-142)", () => {
  it("writes neither the row nor its update unless the condition holds", async () => {
    const fact = { kind: "reminder", reason: "No.", tries: 2 } as const;
    await gaveUpUpsert(db(), { ...fact, subjectId: "held" }, 100, sql`1 = 0`);
    expect(await gaveUpRow("reminder", "held")).toBeUndefined();

    await gaveUpUpsert(db(), { ...fact, subjectId: "kept" }, 100, sql`1 = 1`);
    await gaveUpUpsert(db(), { ...fact, subjectId: "kept" }, 200, sql`1 = 0`);
    expect(await gaveUpRow("reminder", "kept")).toMatchObject({
      tries: 2,
      lastFailedAt: 100,
    });
  });
});

describe("gaveUpClear", () => {
  it("forgets one job and only that one", async () => {
    const fact = { reason: "x", tries: 1 };
    await gaveUpUpsert(db(), { ...fact, kind: "import", subjectId: "a" });
    await gaveUpUpsert(db(), { ...fact, kind: "import", subjectId: "b" });
    await gaveUpUpsert(db(), { ...fact, kind: "weather", subjectId: "a" });

    await gaveUpClear(db(), "import", "a");

    expect(await gaveUpRow("import", "a")).toBeUndefined();
    expect(await gaveUpRow("import", "b")).toBeDefined();
    expect(await gaveUpRow("weather", "a")).toBeDefined();
  });

  it("is a no-op for a job with no row", async () => {
    await expect(gaveUpClear(db(), "import", "none")).resolves.toBeDefined();
  });
});

describe("gaveUpClearPrefix (R-142)", () => {
  it("forgets every job of the kind whose subject starts with the prefix, and nothing either side", async () => {
    const fact = { reason: "x", tries: 1 };
    // "&" is 0x26: "%" sorts just below it and "'" just above, so the
    // range's two ends are each tried by a subject sitting on them.
    const subjects = ["a=1%", "a=1&", "a=1&b=2", "a=1'", "a=12&b=2"];
    for (const subjectId of subjects) {
      await gaveUpUpsert(db(), { ...fact, kind: "reminder", subjectId });
    }
    await gaveUpUpsert(db(), { ...fact, kind: "import", subjectId: "a=1&b" });

    await gaveUpClearPrefix(db(), "reminder", "a=1&");

    const left = await db()
      .select({ kind: gaveUp.kind, subjectId: gaveUp.subjectId })
      .from(gaveUp)
      .orderBy(gaveUp.kind, gaveUp.subjectId);
    expect(left).toStrictEqual([
      { kind: "import", subjectId: "a=1&b" },
      { kind: "reminder", subjectId: "a=1%" },
      { kind: "reminder", subjectId: "a=1'" },
      { kind: "reminder", subjectId: "a=12&b=2" },
    ]);
  });

  it("finds the rows through the (kind, subject) index, not a scan", async () => {
    const query = gaveUpClearPrefix(db(), "reminder", "a=1&").toSQL();
    const { results } = await env.DIALED_CORE.prepare(
      `EXPLAIN QUERY PLAN ${query.sql}`,
    )
      .bind(...query.params)
      .all<{ detail: string }>();

    expect(results.map((row) => row.detail).join("\n")).toMatch(
      /USING (COVERING )?INDEX gave_up_kind_subject \(kind=\? AND subject_id>\? AND subject_id<\?\)/u,
    );
  });

  it("refuses an empty prefix, which would be every row of the kind", () => {
    expect(() => gaveUpClearPrefix(db(), "reminder", "")).toThrow(
      new RangeError("an empty prefix would clear every row of the kind"),
    );
  });
});

/**
A dead letter's own write, beside its row, so the batch is seen to carry both.
*/
function writesFor(job: { id: string }) {
  return Promise.resolve({
    subject: { kind: "import" as const, subjectId: job.id },
    writes: [
      db().insert(imports).values({
        id: job.id,
        userId: "u",
        r2Key: "k",
        status: "failed",
        createdAt: 1,
      }),
    ],
  });
}

function handlers(
  onJob: (job: { id: string }) => Promise<GaveUpWrites | undefined>,
) {
  return {
    db: db(),
    tries: 4,
    onJob: vi.fn(onJob),
    deadLettered: "dead-lettered test message",
    captureException: vi.fn(),
  };
}

describe("giveUpEach", () => {
  const jobSchema = z.object({ id: z.string() });

  it("writes the job's own writes and its Gave up row together, then reports and acks", async () => {
    const id = newUlid();
    const h = handlers(writesFor);
    const message = fakeMessage("d1", { id });

    await giveUpEach(batchOf("q-dlq", [message]), jobSchema, h);

    const gaveUpAs = await gaveUpRow("import", id);
    expect(gaveUpAs?.rawError).toBeNull();
    expect(gaveUpAs).toMatchObject({
      reason:
        "It failed every try the queue gives a job, so the queue stopped. Each error is in Sentry.",
      tries: 4,
    });
    const [row] = await db().select().from(imports).where(eq(imports.id, id));
    expect(row).toBeDefined();
    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(h.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "dead-lettered test message" }),
      { queue: "q-dlq", messageId: "d1" },
    );
  });

  it("writes a row with no other writes, for a job that has nothing else", async () => {
    const h = handlers((job) =>
      Promise.resolve({
        subject: { kind: "reminder" as const, subjectId: job.id },
        writes: [],
      }),
    );

    await giveUpEach(
      batchOf("q-dlq", [fakeMessage("d2", { id: "r-1" })]),
      jobSchema,
      h,
    );

    expect(await gaveUpRow("reminder", "r-1")).toBeDefined();
  });

  it("writes nothing for a job its handler has nothing to record for, and still acks", async () => {
    const h = handlers(() => Promise.resolve(undefined));
    const message = fakeMessage("d3", { id: "x" });

    await giveUpEach(batchOf("q-dlq", [message]), jobSchema, h);

    expect(await db().select().from(gaveUp)).toStrictEqual([]);
    expect(message.ack).toHaveBeenCalledTimes(1);
  });

  it("writes nothing, the Gave up row included, when a guard in the job's writes misses, and still acks", async () => {
    // The job's row moved on between its read and this batch (#1327): the
    // guarded write finds no `pending` import, as for one never there.
    const h = handlers((job) => {
      const pending = and(
        eq(imports.id, job.id),
        eq(imports.status, "pending"),
      );
      const failure = db()
        .update(imports)
        .set({ status: "failed" })
        .where(pending);
      return Promise.resolve({
        subject: { kind: "import" as const, subjectId: job.id },
        writes: [...guarded(db(), failure, "test-import-failure")],
      });
    });
    const message = fakeMessage("d5", { id: newUlid() });

    await giveUpEach(batchOf("q-dlq", [message]), jobSchema, h);

    expect(await db().select().from(gaveUp)).toStrictEqual([]);
    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(h.captureException).toHaveBeenCalledTimes(1);
  });

  it("asks nothing of a body that does not parse, and reports and acks it", async () => {
    const h = handlers(writesFor);
    const message = fakeMessage("d4", "garbage");

    await giveUpEach(batchOf("q-dlq", [message]), jobSchema, h);

    expect(h.onJob).not.toHaveBeenCalled();
    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(h.captureException).toHaveBeenCalledTimes(1);
  });
});
