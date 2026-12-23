import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  entryPhotos,
  outbox,
  outfitEntries,
  wardrobeItems,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { configuredDeployment } from "./configured-deployment";
import {
  entryPhotoKeyFor,
  entryPhotoPrefix,
} from "../../src/lib/entry-photo-key";
import {
  garmentPhotoPrefix,
  photoKeyFor,
} from "../../src/lib/garment-photo-key";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import type { OutboxMessage } from "../../src/lib/sql/outbox";
import { createItem } from "../../src/modules/closet/service";
import { handleScheduled } from "../../src/modules/dispatch";
import {
  backoffSeconds,
  checkOutboxBacklog,
  drainOutbox,
  dueRowsOf,
  OUTBOX_DRAIN_CAP,
  OUTBOX_DRAIN_CAPS,
  OUTBOX_FAST_PATH_GRACE_S,
  OUTBOX_TERMINAL_ATTEMPTS,
  outboxInsert,
  oweFastPathed,
  oweOutbox,
  settleOutbox,
  stillDueOf,
} from "../../src/modules/ops/outbox/outbox";
import { outboxKinds } from "../../src/lib/sql/outbox";
import { operatorEmailMessage } from "../../src/modules/ops/outbox/email-message";
import { outboxHandlers as registryWith } from "../../src/modules/dispatch/outbox-handlers";
import { productLinkHandler } from "../../src/modules/closet/product-link";
import {
  boundHandler,
  type OutboxHandlers,
} from "../../src/modules/ops/outbox/handler";
import {
  isLiveObject,
  reconcileEntryPhotos,
  reconcileItemPhotos,
  UPLOAD_ENDS_WITHIN_S,
} from "../../src/modules/ops/outbox/storage-handlers";
import { OWED_AGAIN } from "../../src/modules/ops/outbox/handler";
import { Uncounted } from "../../src/modules/ops/limits";
import { storedByAPress } from "../stored-by-a-press";

/**
 * The drains' registry, as production assembles it (no linker). Built when
 * a test runs, not while the file is collected (#1844).
 */
function outboxHandlers() {
  return registryWith(undefined);
}

const DIGEST = { cron: "0 12 * * *" } as ScheduledController;
const NOW = 1_800_000_000;
const LINK_CAP = OUTBOX_DRAIN_CAPS.get("product_link");

function db() {
  return primaryCoreDb();
}

function operatorMail(key: string) {
  return operatorEmailMessage(
    new Uncounted("cron"),
    {
      to: { userId: "op" },
      template: { kind: "removal_reminder_summary", count: 1 },
    },
    key,
  );
}

function photoDelete(
  userId: string = newUlid(),
  itemId: string = newUlid(),
): Extract<OutboxMessage, { kind: "photo_delete" }> {
  return { kind: "photo_delete", payload: { userId, itemId } };
}

/**
A row as a past fast path left it: due at `nextAttemptAt`.
*/
async function owedRow(
  overrides: Partial<typeof outbox.$inferInsert> = {},
): Promise<string> {
  const id = newUlid();
  const message = photoDelete();
  await db()
    .insert(outbox)
    .values({
      id,
      kind: message.kind,
      dedupeKey: `${message.payload.userId}:${message.payload.itemId ?? "*"}`,
      payload: JSON.stringify(message.payload),
      nextAttemptAt: NOW,
      createdAt: NOW - 3600,
      ...overrides,
    });
  return id;
}

async function rowById(id: string) {
  const [row] = await db().select().from(outbox).where(eq(outbox.id, id));
  return row;
}

/**
Handlers whose `run` is the given mock, with the real context.
*/
function handlersRunning(run: OutboxHandlers["photo_delete"]["run"]) {
  return {
    ...outboxHandlers(),
    photo_delete: { run, context: outboxHandlers().photo_delete.context },
    email: outboxHandlers().email,
  } satisfies OutboxHandlers;
}

function nothing(): void {
  /*
  console.error is expected on these paths; keep the output quiet
  */
}

configuredDeployment();

beforeEach(async () => {
  await db().delete(outbox);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("backoffSeconds", () => {
  it("waits an hour after the first attempt and doubles, capped at a week", () => {
    expect(backoffSeconds(1)).toBe(3600);
    expect(backoffSeconds(2)).toBe(7200);
    expect(backoffSeconds(8)).toBe(128 * 3600);
    expect(backoffSeconds(9)).toBe(7 * 24 * 3600);
    expect(backoffSeconds(30)).toBe(7 * 24 * 3600);
  });
});

describe("outboxInsert", () => {
  it("writes the debt, due once the fast path's grace has passed", async () => {
    const debt = oweOutbox(photoDelete("u1", "i1"));

    await outboxInsert(db(), debt, NOW);

    const row = await rowById(debt.id);
    // Not sent yet: the email handler marks a row only after its send.
    // (Read as absent, since D1 answers NULL.)
    const unsent = {
      sentAt: row?.sentAt ?? undefined,
      messageId: row?.messageId ?? undefined,
    };
    expect(unsent).toStrictEqual({ sentAt: undefined, messageId: undefined });
    expect({ ...row, sentAt: undefined, messageId: undefined }).toStrictEqual({
      id: debt.id,
      kind: "photo_delete",
      dedupeKey: "u1:i1",
      payload: JSON.stringify({ userId: "u1", itemId: "i1" }),
      attempts: 0,
      // Fifteen minutes: past any fast path, well inside a day.
      nextAttemptAt: NOW + 15 * 60,
      createdAt: NOW,
      sentAt: undefined,
      messageId: undefined,
    });
  });

  it("makes a product link due at once: no fast path works it, so there is no grace to wait out", async () => {
    const debt = oweOutbox({ kind: "product_link", payload: { userId: "u1" } });

    await outboxInsert(db(), debt, NOW);

    expect(await rowById(debt.id)).toMatchObject({
      kind: "product_link",
      nextAttemptAt: NOW,
    });
  });

  it("makes an operator's email due at once, unless its writer settles it by a fast path (#1220)", async () => {
    const scheduled = oweOutbox(operatorMail("scheduled"));
    const fastPathed = oweFastPathed(operatorMail("fast-pathed"));
    expect(fastPathed).toMatchObject({
      hasFastPath: true,
      notBefore: undefined,
    });
    expect(fastPathed.id).not.toBe(scheduled.id);

    await outboxInsert(db(), scheduled, NOW);
    await outboxInsert(db(), fastPathed, NOW);

    expect(await rowById(scheduled.id)).toMatchObject({ nextAttemptAt: NOW });
    expect(await rowById(fastPathed.id)).toMatchObject({
      dedupeKey: "fast-pathed",
      nextAttemptAt: NOW + OUTBOX_FAST_PATH_GRACE_S,
    });
  });

  it("makes a second debt with the same key the same row, taken over by the newer writer", async () => {
    const first = oweOutbox(photoDelete("u1", "i1"));
    const second = oweOutbox(photoDelete("u1", "i1"));
    await outboxInsert(db(), first, NOW);
    await db()
      .update(outbox)
      .set({ attempts: 3, nextAttemptAt: NOW + 99_999 })
      .where(eq(outbox.id, first.id));

    await outboxInsert(db(), second, NOW + 10);

    const rows = await db().select().from(outbox);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: second.id,
      attempts: 3,
      nextAttemptAt: NOW + 10 + OUTBOX_FAST_PATH_GRACE_S,
      createdAt: NOW,
    });
  });
});

describe("settleOutbox (the fast path)", () => {
  it("runs the handler and deletes its row", async () => {
    const debt = oweOutbox(photoDelete());
    await outboxInsert(db(), debt);
    const run = vi.fn().mockResolvedValue(undefined);

    await settleOutbox(db(), debt, handlersRunning(run), vi.fn());

    // With the row it works, so a handler can mark it before the delete.
    expect(run).toHaveBeenCalledWith(
      expect.anything(),
      debt.message.payload,
      debt.id,
    );
    expect(await rowById(debt.id)).toBeUndefined();
  });

  it("leaves a row another writer has taken over since", async () => {
    const debt = oweOutbox(photoDelete("u1", "i1"));
    const newer = oweOutbox(photoDelete("u1", "i1"));
    await outboxInsert(db(), debt);
    const run = vi.fn(async () => {
      await outboxInsert(db(), newer);
    });

    await settleOutbox(db(), debt, handlersRunning(run), vi.fn());

    expect(await rowById(newer.id)).toBeDefined();
  });

  it("never throws: a failure is reported with ids and the row stays owed", async () => {
    const debt = oweOutbox(photoDelete("u1", "i1"));
    await outboxInsert(db(), debt);
    const report = vi.fn();
    const failure = new Error("R2 down");

    await settleOutbox(
      db(),
      debt,
      handlersRunning(vi.fn().mockRejectedValue(failure)),
      report,
    );

    expect(report).toHaveBeenCalledWith(failure, {
      surface: "outbox-fast-path",
      kind: "photo_delete",
      outboxId: debt.id,
      userId: "u1",
      itemId: "i1",
    });
    expect(await rowById(debt.id)).toBeDefined();
  });
});

/**
A failed import's file, due now.
*/
async function expiring(key: string): Promise<string> {
  return owedRow({
    kind: "import_file_expire",
    dedupeKey: key,
    payload: JSON.stringify({ userId: "u1", key }),
  });
}

describe("drainOutbox", () => {
  it("does nothing, and says nothing, when nothing is owed", async () => {
    const anomalies: string[] = [];
    const run = vi.fn();

    await drainOutbox(db(), anomalies, {
      now: NOW,
      handlers: handlersRunning(run),
    });

    expect(anomalies).toStrictEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it("works a due row, deletes it, and reports that it was owed", async () => {
    const id = await owedRow({ nextAttemptAt: NOW });
    const anomalies: string[] = [];
    const run = vi.fn().mockResolvedValue(undefined);

    await drainOutbox(db(), anomalies, {
      now: NOW,
      handlers: handlersRunning(run),
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(await rowById(id)).toBeUndefined();
    expect(anomalies).toStrictEqual([
      "1 photo_delete outbox row(s) were owed; 1 settled",
    ]);
  });

  it("settles a scheduled kind's due rows without a digest line, and names them once one fails", async () => {
    vi.spyOn(console, "error").mockImplementation(nothing);
    // A failed import's file coming due is the schedule arriving, not a
    // fast path that failed: the drain pays it and says nothing.
    const first = await expiring("imports/u1/a.gpx");
    const run = vi.fn().mockResolvedValue(undefined);
    const handlers = {
      ...outboxHandlers(),
      import_file_expire: {
        run,
        context: outboxHandlers().import_file_expire.context,
      },
    } satisfies OutboxHandlers;
    const quiet: string[] = [];

    await drainOutbox(db(), quiet, { now: NOW, handlers });

    expect(run).toHaveBeenCalledTimes(1);
    expect(await rowById(first)).toBeUndefined();
    expect(quiet).toStrictEqual([]);

    // One that does not settle is a debt like any other.
    await expiring("imports/u1/b.gpx");
    await expiring("imports/u1/c.gpx");
    run.mockResolvedValueOnce(undefined);
    run.mockRejectedValueOnce(new Error("R2 down"));
    const loud: string[] = [];

    await drainOutbox(db(), loud, { now: NOW, handlers, report: vi.fn() });

    expect(loud).toStrictEqual([
      "2 import_file_expire outbox row(s) were owed; 1 settled",
    ]);
  });

  it("leaves a row that is not yet due", async () => {
    const id = await owedRow({ nextAttemptAt: NOW + 1 });
    const run = vi.fn();

    await drainOutbox(db(), [], { now: NOW, handlers: handlersRunning(run) });

    expect(run).not.toHaveBeenCalled();
    expect(await rowById(id)).toMatchObject({ attempts: 0 });
  });

  it("does not take a row its fast path may still be settling", async () => {
    const debt = oweOutbox(photoDelete());
    await outboxInsert(db(), debt, NOW);
    const run = vi.fn();

    await drainOutbox(db(), [], {
      now: NOW + OUTBOX_FAST_PATH_GRACE_S - 1,
      handlers: handlersRunning(run),
    });

    expect(run).not.toHaveBeenCalled();
  });

  it("backs off a failed row, and takes it again only once the backoff is due", async () => {
    vi.spyOn(console, "error").mockImplementation(nothing);
    const id = await owedRow({ nextAttemptAt: NOW });
    const report = vi.fn();
    const handlers = handlersRunning(
      vi.fn().mockRejectedValue(new Error("R2 down")),
    );
    const anomalies: string[] = [];

    await drainOutbox(db(), anomalies, { now: NOW, report, handlers });

    expect(anomalies).toStrictEqual([
      "1 photo_delete outbox row(s) were owed; 0 settled",
    ]);
    expect(await rowById(id)).toMatchObject({
      attempts: 1,
      nextAttemptAt: NOW + 3600,
    });

    await drainOutbox(db(), [], { now: NOW + 3599, report, handlers });
    expect(await rowById(id)).toMatchObject({ attempts: 1 });

    await drainOutbox(db(), [], { now: NOW + 3600, report, handlers });
    expect(await rowById(id)).toMatchObject({
      attempts: 2,
      nextAttemptAt: NOW + 3600 + 7200,
    });
  });

  it("reports a failure with the row's ids and the payload's, and marks the terminal one", async () => {
    const message = photoDelete("u1", "i1");
    const early = await owedRow({
      dedupeKey: "early",
      payload: JSON.stringify(message.payload),
      attempts: OUTBOX_TERMINAL_ATTEMPTS - 2,
    });
    const last = await owedRow({
      dedupeKey: "last",
      payload: JSON.stringify(message.payload),
      attempts: OUTBOX_TERMINAL_ATTEMPTS - 1,
      nextAttemptAt: NOW - 1,
    });
    const failure = new Error("R2 down");
    const report = vi.fn();

    await drainOutbox(db(), [], {
      now: NOW,
      report,
      handlers: handlersRunning(vi.fn().mockRejectedValue(failure)),
    });

    expect(report).toHaveBeenCalledWith(failure, {
      surface: "outbox-drain",
      kind: "photo_delete",
      outboxId: last,
      attempts: String(OUTBOX_TERMINAL_ATTEMPTS),
      terminal: "true",
      userId: "u1",
      itemId: "i1",
    });
    expect(report).toHaveBeenCalledWith(failure, {
      surface: "outbox-drain",
      kind: "photo_delete",
      outboxId: early,
      attempts: String(OUTBOX_TERMINAL_ATTEMPTS - 1),
      terminal: "false",
      userId: "u1",
      itemId: "i1",
    });
  });

  it("claims only what it can swap, so overlapping runs work each row once", async () => {
    const ids = [await owedRow(), await owedRow(), await owedRow()];
    const worked: string[] = [];
    const run = vi.fn(
      async (_db: unknown, payload: { itemId?: string | undefined }) => {
        worked.push(payload.itemId ?? "*");
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
    );
    const handlers = handlersRunning(run);

    await Promise.all([
      drainOutbox(db(), [], { now: NOW, handlers }),
      drainOutbox(db(), [], { now: NOW, handlers }),
    ]);

    expect(worked).toHaveLength(3);
    expect(new Set(worked).size).toBe(3);
    for (const id of ids) expect(await rowById(id)).toBeUndefined();
  });

  it("takes at most the cap per kind per run, oldest first", async () => {
    const ids: string[] = [];
    for (let index = 0; index < OUTBOX_DRAIN_CAP + 2; index += 1) {
      // Written newest first, so insertion order is not the answer.
      ids.push(await owedRow({ nextAttemptAt: NOW - index }));
    }
    const run = vi.fn().mockResolvedValue(undefined);
    const anomalies: string[] = [];

    await drainOutbox(db(), anomalies, {
      now: NOW,
      handlers: handlersRunning(run),
    });

    expect(run).toHaveBeenCalledTimes(OUTBOX_DRAIN_CAP);
    expect(anomalies).toStrictEqual([
      `${String(OUTBOX_DRAIN_CAP)} photo_delete outbox row(s) were owed; ${String(OUTBOX_DRAIN_CAP)} settled`,
    ]);
    const left = await db().select({ id: outbox.id }).from(outbox);
    expect(new Set(left.map((row) => row.id))).toStrictEqual(
      new Set(ids.slice(0, 2)),
    );
  });

  it("surfaces a row whose payload does not parse, and keeps it owed", async () => {
    const id = await owedRow({ payload: "{not json" });
    const report = vi.fn();
    const run = vi.fn();

    await drainOutbox(db(), [], {
      now: NOW,
      report,
      handlers: handlersRunning(run),
    });

    expect(run).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(
      new Error("outbox row unreadable: payload is not JSON"),
      {
        surface: "outbox-drain",
        kind: "photo_delete",
        outboxId: id,
        attempts: "1",
        terminal: "false",
      },
    );
    expect(await rowById(id)).toMatchObject({ attempts: 1 });
  });

  it("never claims a kind this build does not know", async () => {
    const id = await owedRow({ kind: "from_a_newer_deploy" });

    await drainOutbox(db(), [], {
      now: NOW,
      handlers: handlersRunning(vi.fn()),
    });

    expect(await rowById(id)).toMatchObject({
      attempts: 0,
      nextAttemptAt: NOW,
    });
  });

  it("names only what did not settle when asked for unsettled lines (design 162)", async () => {
    await owedRow();
    const run = vi.fn().mockResolvedValue(undefined);
    const sent: string[] = [];

    // The hourly drain is the only sender a held reminder has: a row it
    // settles is the schedule, so it says nothing.
    await drainOutbox(db(), sent, {
      now: NOW,
      handlers: handlersRunning(run),
      lines: "unsettled",
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(sent).toStrictEqual([]);

    await owedRow();
    await owedRow();
    run.mockResolvedValueOnce(undefined);
    run.mockRejectedValueOnce(new Error("R2 down"));
    const failed: string[] = [];

    await drainOutbox(db(), failed, {
      now: NOW,
      report: vi.fn(),
      handlers: handlersRunning(run),
      lines: "unsettled",
    });

    expect(failed).toStrictEqual([
      "1 of 2 photo_delete outbox row(s) did not settle",
    ]);
  });
});

describe("the drain's read (D1 bills rows scanned)", () => {
  it("is one range on outbox_kind_due: kind, then due by", async () => {
    const { sql, params } = dueRowsOf(db(), "email", NOW).toSQL();
    const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ detail: string }>();
    expect(plan.results.map((row) => row.detail)).toStrictEqual([
      "SEARCH outbox USING INDEX outbox_kind_due (kind=? AND next_attempt_at<?)",
    ]);
  });
});

describe("boundHandler", () => {
  it("binds each kind's own context, not another's", () => {
    const photo = boundHandler(outboxHandlers(), {
      kind: "photo_delete",
      payload: { userId: "u1", itemId: "i1" },
    });
    expect(photo.context()).toStrictEqual({ userId: "u1", itemId: "i1" });

    const closet = boundHandler(outboxHandlers(), {
      kind: "photo_delete",
      payload: { userId: "u1" },
    });
    expect(closet.context()).toStrictEqual({ userId: "u1", itemId: "*" });

    const entry = boundHandler(outboxHandlers(), {
      kind: "entry_media_delete",
      payload: { userId: "u1" },
    });
    expect(entry.context()).toStrictEqual({ userId: "u1", entryId: "*" });

    const upload = boundHandler(outboxHandlers(), {
      kind: "import_file_delete",
      payload: { userId: "u1", key: "imports/u1/a.gpx" },
    });
    expect(upload.context()).toStrictEqual({
      userId: "u1",
      key: "imports/u1/a.gpx",
    });
  });
});

describe("checkOutboxBacklog", () => {
  it("names rows past their terminal attempt, and rows no build here can drain", async () => {
    await owedRow({ attempts: OUTBOX_TERMINAL_ATTEMPTS });
    await owedRow({ attempts: OUTBOX_TERMINAL_ATTEMPTS + 3 });
    await owedRow({ attempts: OUTBOX_TERMINAL_ATTEMPTS - 1 });
    await owedRow({ kind: "from_a_newer_deploy" });
    const anomalies: string[] = [];

    await checkOutboxBacklog(db(), anomalies);

    expect(anomalies).toStrictEqual([
      `2 photo_delete outbox row(s) exhausted ${String(OUTBOX_TERMINAL_ATTEMPTS)} attempts and are still owed`,
      "1 outbox row(s) of kind from_a_newer_deploy, which this build cannot drain",
    ]);
  });

  it("says nothing about a healthy outbox", async () => {
    await owedRow({ attempts: 1 });
    const anomalies: string[] = [];

    await checkOutboxBacklog(db(), anomalies);

    expect(anomalies).toStrictEqual([]);
  });

  it("names rows still due, and how long the oldest has waited (design 162)", async () => {
    await owedRow({ nextAttemptAt: NOW - 2 * 3600 - 5 });
    await owedRow({ nextAttemptAt: NOW - 60 });
    // Due at this very second counts: `now` is the drain's own.
    await owedRow({ nextAttemptAt: NOW });
    // Not yet due: a row in its backoff, or held back.
    await owedRow({ nextAttemptAt: NOW + 1 });
    // A newer deploy's kind is named by its own line, never this one.
    await owedRow({ kind: "from_a_newer_deploy", nextAttemptAt: NOW - 60 });
    const anomalies: string[] = [];

    await checkOutboxBacklog(db(), anomalies, NOW);

    expect(anomalies).toStrictEqual([
      "1 outbox row(s) of kind from_a_newer_deploy, which this build cannot drain",
      `3 photo_delete outbox row(s) still due after the drain, which takes ${String(OUTBOX_DRAIN_CAP)} a run; the oldest has waited 2h`,
    ]);
  });

  it("names each kind's still-due rows on a line of its own", async () => {
    await owedRow({ nextAttemptAt: NOW - 3600 });
    await owedRow({
      kind: "product_link",
      dedupeKey: "u1",
      payload: JSON.stringify({ userId: "u1" }),
      nextAttemptAt: NOW,
    });
    const anomalies: string[] = [];

    await checkOutboxBacklog(db(), anomalies, NOW);

    expect(new Set(anomalies)).toStrictEqual(
      new Set([
        `1 photo_delete outbox row(s) still due after the drain, which takes ${String(OUTBOX_DRAIN_CAP)} a run; the oldest has waited 1h`,
        `1 product_link outbox row(s) still due after the drain, which takes ${String(LINK_CAP)} a run; the oldest has waited 0h`,
      ]),
    );
  });
});

describe("outbox depth after a drain (design 162)", () => {
  it("names the rows the cap left, and not the ones it worked", async () => {
    for (let index = 0; index < OUTBOX_DRAIN_CAP + 3; index += 1) {
      await owedRow({ nextAttemptAt: NOW - index });
    }
    const run = vi.fn().mockResolvedValue(undefined);
    const anomalies: string[] = [];

    await drainOutbox(db(), anomalies, {
      now: NOW,
      handlers: handlersRunning(run),
    });
    await checkOutboxBacklog(db(), anomalies, NOW);

    expect(anomalies).toStrictEqual([
      `${String(OUTBOX_DRAIN_CAP)} photo_delete outbox row(s) were owed; ${String(OUTBOX_DRAIN_CAP)} settled`,
      `3 photo_delete outbox row(s) still due after the drain, which takes ${String(OUTBOX_DRAIN_CAP)} a run; the oldest has waited 0h`,
    ]);
  });

  it("does not count a row the drain failed and backed off", async () => {
    await owedRow();
    const failing = vi.fn().mockRejectedValue(new Error("down"));
    const anomalies: string[] = [];

    await drainOutbox(db(), anomalies, {
      now: NOW,
      report: vi.fn(),
      handlers: handlersRunning(failing),
    });
    await checkOutboxBacklog(db(), anomalies, NOW);

    expect(anomalies).toStrictEqual([
      "1 photo_delete outbox row(s) were owed; 0 settled",
    ]);
  });
});

describe("the still-due read (D1 bills rows scanned)", () => {
  it("searches outbox_kind_due rather than scanning the table", async () => {
    const { sql, params } = stillDueOf(db(), NOW).toSQL();
    const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ detail: string }>();
    expect(plan.results.map((row) => row.detail)).toStrictEqual([
      "SEARCH outbox USING COVERING INDEX outbox_kind_due (kind=? AND next_attempt_at<?)",
    ]);
  });
});

describe("the daily digest drains the outbox", () => {
  it("drains a real photo debt, and reports a terminal row and an unreadable one", async () => {
    vi.spyOn(console, "error").mockImplementation(nothing);
    const userId = newUlid();
    const itemId = newUlid();
    const key = `${photoKeyFor(userId, itemId)}/01V1/card.webp`;
    await env.MEDIA.put(key, new Uint8Array([1]));
    await owedRow({
      dedupeKey: `${userId}:${itemId}`,
      payload: JSON.stringify({ userId, itemId }),
      nextAttemptAt: nowSeconds() - 1,
    });
    // Unparseable and already at its last attempt: the drain claims it,
    // cannot read it, and the backlog check then names it as terminal.
    await owedRow({
      dedupeKey: "garbled",
      payload: "{not json",
      attempts: OUTBOX_TERMINAL_ATTEMPTS - 1,
      nextAttemptAt: nowSeconds() - 1,
    });

    const outcome = await handleScheduled(DIGEST);

    expect(await env.MEDIA.head(key)).toBeNull();
    expect(outcome.anomalies).toStrictEqual([
      "2 photo_delete outbox row(s) were owed; 1 settled",
      `1 photo_delete outbox row(s) exhausted ${String(OUTBOX_TERMINAL_ATTEMPTS)} attempts and are still owed`,
    ]);
  });
});

describe("isLiveObject", () => {
  it("keeps only the named photo's own objects", () => {
    expect(isLiveObject("items/u/i/01V1/card.webp", "items/u/i/01V1")).toBe(
      true,
    );
    expect(isLiveObject("items/u/i/01V0/card.webp", "items/u/i/01V1")).toBe(
      false,
    );
    expect(isLiveObject("items/u/i/01V1X/card.webp", "items/u/i/01V1")).toBe(
      false,
    );
  });

  it("keeps a legacy unversioned photo, and not the versions beside it", () => {
    expect(isLiveObject("items/u/i/card.webp", "items/u/i")).toBe(true);
    expect(isLiveObject("items/u/i/01V1/card.webp", "items/u/i")).toBe(false);
  });

  it("keeps nothing when no photo is named, even at a key its absence spells", () => {
    expect(isLiveObject("undefined/card.webp", undefined)).toBe(false);
  });
});

async function stored(prefix: string): Promise<string[]> {
  const listed = await env.MEDIA.list({ prefix });
  return listed.objects.map((object) => object.key);
}

describe("reconcileItemPhotos", () => {
  it("clears every page of a garment that is gone, and nothing beside it", async () => {
    const userId = newUlid();
    const itemId = newUlid();
    const prefix = photoKeyFor(userId, itemId);
    const beside = `${prefix}X/card.webp`;
    for (const name of ["a", "b", "c", "d", "e"]) {
      await env.MEDIA.put(`${prefix}/01V1/${name}.webp`, new Uint8Array([1]));
    }
    await env.MEDIA.put(beside, new Uint8Array([1]));

    await reconcileItemPhotos(db(), userId, itemId, 2);

    expect(await stored(`${prefix}/`)).toStrictEqual([]);
    expect(await stored(beside)).toStrictEqual([beside]);
    await env.MEDIA.delete(beside);
  });

  it("keeps the photo the garment's row names", async () => {
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "top",
      name: "Reconciled",
    });
    const prefix = photoKeyFor(userId, item.id);
    const live = `${prefix}/01V2`;
    await db()
      .update(wardrobeItems)
      .set({ photoKey: live })
      .where(eq(wardrobeItems.id, item.id));
    await env.MEDIA.put(`${prefix}/01V1/card.webp`, new Uint8Array([1]));
    await storedByAPress(userId, "garment_photo", `${prefix}/01V1`);
    await env.MEDIA.put(`${live}/card.webp`, new Uint8Array([1]));

    await reconcileItemPhotos(db(), userId, item.id);

    expect(await stored(`${prefix}/`)).toStrictEqual([`${live}/card.webp`]);
  });

  it("reads only that garment's row, not the rest of the closet", async () => {
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "top",
      name: "Reconciled",
    });
    const other = await createItem(db(), userId, {
      category: "bottom",
      name: "Beside it",
    });
    const prefix = photoKeyFor(userId, item.id);
    // A row naming a version under another garment's prefix: no write
    // makes one, but a read of the whole closet would keep it.
    await db()
      .update(wardrobeItems)
      .set({ photoKey: `${prefix}/01V1` })
      .where(eq(wardrobeItems.id, other.id));
    await env.MEDIA.put(`${prefix}/01V1/card.webp`, new Uint8Array([1]));
    await storedByAPress(userId, "garment_photo", `${prefix}/01V1`);

    await reconcileItemPhotos(db(), userId, item.id);

    expect(await stored(`${prefix}/`)).toStrictEqual([]);
  });
});

describe("reconcileItemPhotos with no garment: the runner's whole closet", () => {
  it("clears every page of every garment that is gone, and nothing beside it", async () => {
    const userId = newUlid();
    const garments = [newUlid(), newUlid(), newUlid()];
    for (const itemId of garments) {
      const prefix = photoKeyFor(userId, itemId);
      await env.MEDIA.put(`${prefix}/01V1/card.webp`, new Uint8Array([1]));
      await env.MEDIA.put(`${prefix}/card.webp`, new Uint8Array([1]));
    }
    const beside = `${garmentPhotoPrefix(userId).slice(0, -1)}X/i/card.webp`;
    const theirs = `${photoKeyFor(newUlid(), garments[0] ?? "")}/card.webp`;
    await env.MEDIA.put(beside, new Uint8Array([1]));
    await env.MEDIA.put(theirs, new Uint8Array([1]));

    await reconcileItemPhotos(db(), userId, undefined, 2);

    expect(await stored(garmentPhotoPrefix(userId))).toStrictEqual([]);
    expect(await stored(beside)).toStrictEqual([beside]);
    expect(await stored(theirs)).toStrictEqual([theirs]);
    await env.MEDIA.delete([beside, theirs]);
  });

  it("keeps the photo each of the runner's garments still names", async () => {
    const userId = newUlid();
    const kept = await createItem(db(), userId, {
      category: "top",
      name: "Kept",
    });
    const legacy = await createItem(db(), userId, {
      category: "bottom",
      name: "Unversioned",
    });
    const keptLive = `${photoKeyFor(userId, kept.id)}/01V2`;
    const legacyLive = photoKeyFor(userId, legacy.id);
    await db()
      .update(wardrobeItems)
      .set({ photoKey: keptLive })
      .where(eq(wardrobeItems.id, kept.id));
    await db()
      .update(wardrobeItems)
      .set({ photoKey: legacyLive })
      .where(eq(wardrobeItems.id, legacy.id));
    const gone = `${photoKeyFor(userId, newUlid())}/01V1/card.webp`;
    const keys = [
      `${photoKeyFor(userId, kept.id)}/01V1/card.webp`,
      `${keptLive}/card.webp`,
      `${legacyLive}/card.webp`,
      `${legacyLive}/01V1/card.webp`,
      gone,
    ];
    for (const key of keys) await env.MEDIA.put(key, new Uint8Array([1]));

    await reconcileItemPhotos(db(), userId, undefined);

    expect(await stored(garmentPhotoPrefix(userId))).toStrictEqual(
      [`${keptLive}/card.webp`, `${legacyLive}/card.webp`].toSorted((a, b) =>
        a.localeCompare(b),
      ),
    );
    await env.MEDIA.delete(await stored(garmentPhotoPrefix(userId)));
  });

  it("keeps no photo another runner's garment names", async () => {
    const userId = newUlid();
    const other = newUlid();
    const item = await createItem(db(), other, {
      category: "top",
      name: "Theirs",
    });
    const live = photoKeyFor(userId, item.id);
    await db()
      .update(wardrobeItems)
      .set({ photoKey: live })
      .where(eq(wardrobeItems.id, item.id));
    await env.MEDIA.put(`${live}/card.webp`, new Uint8Array([1]));

    await reconcileItemPhotos(db(), userId, undefined);

    expect(await stored(garmentPhotoPrefix(userId))).toStrictEqual([]);
  });
});

/**
A photo row naming `key`, as the upload path writes one.
*/
async function namedPhoto(key: string): Promise<void> {
  await db()
    .insert(entryPhotos)
    .values({
      id: key.slice(key.lastIndexOf("/") + 1),
      entryId: newUlid(),
      photoKey: key,
      position: 0,
    });
}

/**
`count` one-byte objects under `prefix`, each its own key.
*/
async function putUnder(prefix: string, count: number): Promise<void> {
  for (let n = 0; n < count; n += 1) {
    await env.MEDIA.put(`${prefix}${String(n)}.webp`, new Uint8Array([1]));
  }
}

const PAST_THE_CAP = new Error(
  "listed 2 pages under one prefix without reaching its end",
);

describe("a listing's page cap", () => {
  it("stops a garment's listing past it, so the drain retries and reports it", async () => {
    const userId = newUlid();
    const itemId = newUlid();
    const prefix = `${photoKeyFor(userId, itemId)}/01V1/`;
    await putUnder(prefix, 3);
    await expect(
      reconcileItemPhotos(db(), userId, itemId, 1, 2),
    ).rejects.toStrictEqual(PAST_THE_CAP);
    // The pages it read were cleared; the rest wait for the retry.
    expect(await stored(prefix)).toHaveLength(1);
    await env.MEDIA.delete(await stored(prefix));
  });

  it("says a cap of one page in the singular (#1348)", async () => {
    const userId = newUlid();
    const itemId = newUlid();
    const prefix = `${photoKeyFor(userId, itemId)}/01V1/`;
    await putUnder(prefix, 2);
    await expect(
      reconcileItemPhotos(db(), userId, itemId, 1, 1),
    ).rejects.toStrictEqual(
      new Error("listed 1 page under one prefix without reaching its end"),
    );
    await env.MEDIA.delete(await stored(prefix));
  });

  it("reads a garment's listing to its end when it ends on the cap", async () => {
    const userId = newUlid();
    const itemId = newUlid();
    const prefix = `${photoKeyFor(userId, itemId)}/01V1/`;
    await putUnder(prefix, 2);
    await reconcileItemPhotos(db(), userId, itemId, 1, 2);
    expect(await stored(prefix)).toStrictEqual([]);
  });

  it("stops an entry's listing past it", async () => {
    const userId = newUlid();
    const entryId = newUlid();
    const prefix = entryPhotoPrefix(userId, entryId);
    await putUnder(prefix, 3);
    await expect(
      reconcileEntryPhotos(db(), userId, entryId, 1, 2),
    ).rejects.toStrictEqual(PAST_THE_CAP);
    await env.MEDIA.delete(await stored(prefix));
  });

  it("reads an entry's listing to its end when it ends on the cap", async () => {
    const userId = newUlid();
    const entryId = newUlid();
    const prefix = entryPhotoPrefix(userId, entryId);
    await putUnder(prefix, 2);
    await reconcileEntryPhotos(db(), userId, entryId, 1, 2);
    expect(await stored(prefix)).toStrictEqual([]);
  });
});

describe("reconcileEntryPhotos (task 128)", () => {
  it("clears every page of an entry with no rows left, and nothing beside it", async () => {
    const userId = newUlid();
    const entryId = newUlid();
    const other = entryPhotoKeyFor(userId, newUlid(), newUlid());
    for (let n = 0; n < 5; n += 1) {
      await env.MEDIA.put(
        entryPhotoKeyFor(userId, entryId, newUlid()),
        new Uint8Array([1]),
      );
    }
    await env.MEDIA.put(other, new Uint8Array([1]));

    await reconcileEntryPhotos(db(), userId, entryId, 2);

    expect(await stored(entryPhotoPrefix(userId, entryId))).toStrictEqual([]);
    expect(await stored(other)).toStrictEqual([other]);
    await env.MEDIA.delete(other);
  });

  it("keeps every photo a row still names", async () => {
    const userId = newUlid();
    const entryId = newUlid();
    const kept = entryPhotoKeyFor(userId, entryId, newUlid());
    const dropped = entryPhotoKeyFor(userId, entryId, newUlid());
    await namedPhoto(kept);
    await env.MEDIA.put(kept, new Uint8Array([1]));
    await env.MEDIA.put(dropped, new Uint8Array([1]));

    await reconcileEntryPhotos(db(), userId, entryId);

    expect(await stored(entryPhotoPrefix(userId, entryId))).toStrictEqual([
      kept,
    ]);
    await env.MEDIA.delete(kept);
  });

  it("does not keep an object because its id matches a row under another key", async () => {
    const userId = newUlid();
    const entryId = newUlid();
    const photoId = newUlid();
    const orphan = entryPhotoKeyFor(userId, entryId, photoId);
    await namedPhoto(entryPhotoKeyFor(newUlid(), newUlid(), photoId));
    await env.MEDIA.put(orphan, new Uint8Array([1]));

    await reconcileEntryPhotos(db(), userId, entryId);

    expect(await stored(orphan)).toStrictEqual([]);
  });

  it("with no entry, clears everything of the runner's that no row names", async () => {
    const userId = newUlid();
    const first = entryPhotoKeyFor(userId, newUlid(), newUlid());
    const second = entryPhotoKeyFor(userId, newUlid(), newUlid());
    const someoneElse = entryPhotoKeyFor(newUlid(), newUlid(), newUlid());
    for (const key of [first, second, someoneElse]) {
      await env.MEDIA.put(key, new Uint8Array([1]));
    }

    await outboxHandlers().entry_media_delete.run(db(), { userId }, "row");

    expect(await stored(entryPhotoPrefix(userId))).toStrictEqual([]);
    expect(await stored(someoneElse)).toStrictEqual([someoneElse]);
    await env.MEDIA.delete(someoneElse);
  });

  it("names the runner and the entry — or all of them — for Sentry", () => {
    expect(
      outboxHandlers().entry_media_delete.context({
        userId: "u1",
        entryId: "e1",
      }),
    ).toStrictEqual({ userId: "u1", entryId: "e1" });
    expect(
      outboxHandlers().entry_media_delete.context({ userId: "u1" }),
    ).toStrictEqual({ userId: "u1", entryId: "*" });
  });
});

describe("the import_file_expire handler (owner, 2026-10-04)", () => {
  it("is the same delete as a run's file, owed on a date", async () => {
    const userId = newUlid();
    const key = `imports/${userId}/${newUlid()}.fit`;
    await env.IMPORTS.put(key, new Uint8Array([1]));

    await outboxHandlers().import_file_expire.run(db(), { userId, key }, "row");

    expect(await env.IMPORTS.head(key)).toBeNull();
    expect(
      outboxHandlers().import_file_expire.context({ userId: "u1", key: "k" }),
    ).toStrictEqual({ userId: "u1", key: "k" });
  });
});

describe("the import_file_delete handler (task 128)", () => {
  it("deletes the named upload, and a second run is a no-op", async () => {
    const userId = newUlid();
    const key = `imports/${userId}/${newUlid()}.gpx`;
    await env.IMPORTS.put(key, new Uint8Array([1]));

    await outboxHandlers().import_file_delete.run(db(), { userId, key }, "row");
    expect(await env.IMPORTS.head(key)).toBeNull();
    await expect(
      outboxHandlers().import_file_delete.run(db(), { userId, key }, "row"),
    ).resolves.toBeUndefined();
  });

  it("names the runner and the key for Sentry", () => {
    expect(
      outboxHandlers().import_file_delete.context({
        userId: "u1",
        key: "imports/u1/a.gpx",
      }),
    ).toStrictEqual({ userId: "u1", key: "imports/u1/a.gpx" });
  });
});

describe("the product link's handler (design 133, D-113 Q1)", () => {
  it("runs the linker it was handed, for the payload's runner", async () => {
    const link = vi.fn(() => Promise.resolve("linked" as const));
    const userId = newUlid();
    const debt = oweOutbox({ kind: "product_link", payload: { userId } });
    await db()
      .insert(outbox)
      .values({
        id: debt.id,
        kind: "product_link",
        dedupeKey: userId,
        payload: JSON.stringify({ userId }),
        nextAttemptAt: NOW,
        createdAt: NOW,
      });

    await settleOutbox(
      db(),
      debt,
      {
        ...outboxHandlers(),
        product_link: productLinkHandler(link),
      },
      vi.fn(),
    );

    expect(link).toHaveBeenCalledWith(expect.anything(), userId);
    expect(await db().select().from(outbox)).toStrictEqual([]);
  });

  it("owes the link again from when the runner's count starts over", async () => {
    const until = nowSeconds() + 3600;
    const link = vi.fn(() => Promise.resolve({ until }));
    const userId = newUlid();
    const debt = oweOutbox({ kind: "product_link", payload: { userId } });
    await db()
      .insert(outbox)
      .values({
        id: debt.id,
        kind: "product_link",
        dedupeKey: userId,
        payload: JSON.stringify({ userId }),
        nextAttemptAt: NOW,
        createdAt: NOW,
      });

    await settleOutbox(
      db(),
      debt,
      {
        ...outboxHandlers(),
        product_link: productLinkHandler(link),
      },
      vi.fn(),
    );

    const rows = await db().select().from(outbox);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "product_link",
      dedupeKey: userId,
      nextAttemptAt: until,
    });
    expect(rows[0]?.id).not.toBe(debt.id);
  });

  it("names the runner for Sentry, whatever the linker", () => {
    expect(
      productLinkHandler(undefined).context({ userId: "u1" }),
    ).toStrictEqual({ userId: "u1" });
  });

  it("fails loudly with no linker, naming the runner in the report", async () => {
    const report = vi.fn();
    const userId = newUlid();
    const debt = oweOutbox({ kind: "product_link", payload: { userId } });

    await settleOutbox(db(), debt, outboxHandlers(), report);

    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "product_link drained with no linker handed in",
      }),
      expect.objectContaining({ kind: "product_link", userId }),
    );
  });
});

/**
A due `product_link` row for a fresh runner, as a confirmation owes it.
*/
async function owedLink(): Promise<string> {
  const id = newUlid();
  const userId = newUlid();
  await db()
    .insert(outbox)
    .values({
      id,
      kind: "product_link",
      dedupeKey: userId,
      payload: JSON.stringify({ userId }),
      nextAttemptAt: NOW,
      createdAt: NOW,
      attempts: 3,
    });
  return id;
}

function linking(answer: "linked" | "more") {
  const link = vi.fn(() => Promise.resolve(answer));
  return {
    link,
    handlers: {
      ...outboxHandlers(),
      product_link: productLinkHandler(link),
    } satisfies OutboxHandlers,
  };
}

describe("a run that owes the rest (design 232)", () => {
  it("keeps a product link whose run left garments for the next drain, its attempts back at none", async () => {
    const id = await owedLink();
    const anomalies: string[] = [];

    await drainOutbox(db(), anomalies, {
      now: NOW,
      kinds: ["product_link"],
      handlers: linking("more").handlers,
    });

    expect(await rowById(id)).toMatchObject({ attempts: 0 });
    expect(anomalies).toStrictEqual([]);
  });

  it("deletes a product link whose run linked everything", async () => {
    const id = await owedLink();

    await drainOutbox(db(), [], {
      now: NOW,
      kinds: ["product_link"],
      handlers: linking("linked").handlers,
    });

    expect(await rowById(id)).toBeUndefined();
  });

  it("keeps the row on the fast path too", async () => {
    const userId = newUlid();
    const debt = oweOutbox({ kind: "product_link", payload: { userId } });
    await db()
      .insert(outbox)
      .values({
        id: debt.id,
        kind: "product_link",
        dedupeKey: userId,
        payload: JSON.stringify({ userId }),
        nextAttemptAt: NOW,
        createdAt: NOW,
      });

    await settleOutbox(db(), debt, linking("more").handlers, vi.fn());

    expect(await rowById(debt.id)).toMatchObject({ attempts: 0 });
  });

  it("drains OUTBOX_DRAIN_CAPS' product links a run, not OUTBOX_DRAIN_CAP", async () => {
    const cap = OUTBOX_DRAIN_CAPS.get("product_link") ?? OUTBOX_DRAIN_CAP;
    for (let n = 0; n <= cap; n += 1) await owedLink();
    const { link, handlers } = linking("linked");

    await drainOutbox(db(), [], {
      now: NOW,
      kinds: ["product_link"],
      handlers,
    });

    expect(cap).toBeLessThan(OUTBOX_DRAIN_CAP);
    expect(link).toHaveBeenCalledTimes(cap);
  });
});

/**
`n` owed email rows of `kind`, due an hour ago and older.
*/
async function owedMail(
  kind: "email" | "operator_email",
  n: number,
  now = NOW,
): Promise<void> {
  for (let index = 0; index < n; index += 1) {
    const dedupeKey = `${kind}:${newUlid()}`;
    await db()
      .insert(outbox)
      .values({
        id: newUlid(),
        kind,
        dedupeKey,
        payload: JSON.stringify({
          dedupeKey,
          email: {
            to: { address: "someone@example.test" },
            template: {
              kind: "removal_request_received",
              dueAt: NOW,
              isHidden: false,
            },
          },
        }),
        nextAttemptAt: kind === "email" ? now - 3600 - index : now - 60,
        createdAt: now - 7200,
      });
  }
}

/**
Handlers that record which email kind each send was, and send nothing.
*/
function recordingMail(sent: string[]): OutboxHandlers {
  return {
    ...outboxHandlers(),
    email: {
      run: () => {
        sent.push("email");
        return Promise.resolve();
      },
      context: outboxHandlers().email.context,
    },
    operator_email: {
      run: () => {
        sent.push("operator_email");
        return Promise.resolve();
      },
      context: outboxHandlers().operator_email.context,
    },
  };
}

describe("the operators' mail (design 232)", () => {
  it("is sent ahead of a backlog of other mail older than it", async () => {
    await owedMail("email", OUTBOX_DRAIN_CAP + 10);
    await owedMail("operator_email", 1);
    const sent: string[] = [];

    await drainOutbox(db(), [], {
      now: NOW,
      kinds: ["operator_email", "email"],
      handlers: recordingMail(sent),
    });

    expect(sent[0]).toBe("operator_email");
    expect(sent.filter((kind) => kind === "email")).toHaveLength(
      OUTBOX_DRAIN_CAP,
    );
  });

  it("is a kind the daily drain works before the other mail", () => {
    expect(outboxKinds.indexOf("operator_email")).toBeLessThan(
      outboxKinds.indexOf("email"),
    );
  });

  it("says what a drain left due of its own kinds, when asked to", async () => {
    await owedMail("email", OUTBOX_DRAIN_CAP + 2);
    await owedRow({ nextAttemptAt: NOW - 3600 });
    const anomalies: string[] = [];

    await drainOutbox(db(), anomalies, {
      now: NOW,
      kinds: ["operator_email", "email"],
      lines: "unsettled",
      backlog: true,
      handlers: recordingMail([]),
    });

    expect(anomalies).toStrictEqual([
      `2 email outbox row(s) still due after the drain, which takes ${String(OUTBOX_DRAIN_CAP)} a run; the oldest has waited 1h`,
    ]);
  });

  it("says nothing of what was left when not asked", async () => {
    await owedMail("email", OUTBOX_DRAIN_CAP + 2);
    const anomalies: string[] = [];

    await drainOutbox(db(), anomalies, {
      now: NOW,
      kinds: ["email"],
      lines: "unsettled",
      handlers: recordingMail([]),
    });

    expect(anomalies).toStrictEqual([]);
  });
});

describe("the hourly firings' email drain (design 232)", () => {
  it("drains the operators' mail and says what it left due", async () => {
    // The firing reads the real clock.
    await owedMail("operator_email", 1, nowSeconds());
    await owedMail("email", OUTBOX_DRAIN_CAP + 2, nowSeconds());

    const outcome = await handleScheduled({
      cron: "15 * * * *",
    } as ScheduledController);

    expect(
      outcome.anomalies.filter((line) => line.includes("still due after")),
    ).toHaveLength(1);
    expect(
      await db().select().from(outbox).where(eq(outbox.kind, "operator_email")),
    ).toStrictEqual([]);
  });
});

/**
How long after an upload's last object the clean-up runs.
*/
function secondsLater(seconds: number): void {
  vi.setSystemTime(Date.now() + seconds * 1000);
}

async function pieceFile() {
  const userId = newUlid();
  const { id } = await createItem(db(), userId, {
    category: "top",
    name: "No photo yet",
  });
  const version = `${photoKeyFor(userId, id)}/${newUlid()}`;
  const key = `${version}/card.webp`;
  await env.MEDIA.put(key, new Uint8Array([1]));
  return {
    key,
    press: () => storedByAPress(userId, "garment_photo", version),
    pressOf: (runner: string) =>
      storedByAPress(runner, "garment_photo", version),
    clear: () => reconcileItemPhotos(db(), userId, id),
    clearAll: () => reconcileItemPhotos(db(), userId, undefined),
  };
}

async function kitFile() {
  const userId = newUlid();
  const entryId = newUlid();
  await db().insert(outfitEntries).values({
    id: entryId,
    runId: newUlid(),
    userId,
    createdAt: NOW,
  });
  const key = entryPhotoKeyFor(userId, entryId, newUlid());
  await env.MEDIA.put(key, new Uint8Array([1]));
  return {
    userId,
    entryId,
    key,
    press: () => storedByAPress(userId, "entry_photo", key),
    pressOf: (runner: string) => storedByAPress(runner, "entry_photo", key),
    clear: () => reconcileEntryPhotos(db(), userId, entryId),
    clearAll: () => reconcileEntryPhotos(db(), userId, undefined),
  };
}

describe("a file no row names, on a piece or kit still there (#2161)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe.each([
    ["a piece", pieceFile],
    ["a kit", kitFile],
  ])("%s", (_what, made) => {
    it("is kept while its upload may still be running, and stays owed", async () => {
      const file = await made();

      expect(await file.clear()).toBe(OWED_AGAIN);

      expect(await stored(file.key)).toStrictEqual([file.key]);
      await env.MEDIA.delete(file.key);
    });

    it("goes at once when a press stored it: its photo was taken off", async () => {
      const file = await made();
      await file.press();

      expect(await file.clear()).toBeUndefined();

      expect(await stored(file.key)).toStrictEqual([]);
    });

    it("is not told by another runner's press", async () => {
      const file = await made();
      await file.pressOf(newUlid());

      await file.clear();

      expect(await stored(file.key)).toStrictEqual([file.key]);
      await env.MEDIA.delete(file.key);
    });

    it("goes once no upload could still be running", async () => {
      const file = await made();
      secondsLater(UPLOAD_ENDS_WITHIN_S + 5);

      expect(await file.clear()).toBeUndefined();

      expect(await stored(file.key)).toStrictEqual([]);
    });

    it("goes with the account, however new", async () => {
      const file = await made();

      expect(await file.clearAll()).toBeUndefined();

      expect(await stored(file.key)).toStrictEqual([]);
    });
  });

  it("stays owed for a file left on any page, not only the last", async () => {
    const { userId, entryId, key } = await kitFile();
    // Named after it in the listing, and stored by a press.
    const later = `${key}~`;
    await env.MEDIA.put(later, new Uint8Array([1]));
    await storedByAPress(userId, "entry_photo", later);

    expect(await reconcileEntryPhotos(db(), userId, entryId, 1)).toBe(
      OWED_AGAIN,
    );

    expect(await stored(key)).toStrictEqual([key]);
    await env.MEDIA.delete(key);
  });

  it("leaves the debt on the fast path, and the drain takes the file once its hour is up", async () => {
    // A second copy of an upload that died before clearing its own file:
    // the photo it copied is taken off, and nothing else comes back for it.
    const { userId, entryId, key } = await kitFile();
    const debt = oweOutbox({
      kind: "entry_media_delete",
      payload: { userId, entryId },
    });
    await db().batch([outboxInsert(db(), debt)]);
    const report = vi.fn();
    await settleOutbox(db(), debt, outboxHandlers(), report);
    expect(await stored(key)).toStrictEqual([key]);
    expect(report).not.toHaveBeenCalled();

    secondsLater(UPLOAD_ENDS_WITHIN_S + 5);
    await drainOutbox(db(), [], { report, handlers: outboxHandlers() });

    expect(await stored(key)).toStrictEqual([]);
    expect(
      await db().select().from(outbox).where(eq(outbox.id, debt.id)),
    ).toStrictEqual([]);
    expect(report).not.toHaveBeenCalled();
  });

  it("holds a file on its last second", async () => {
    const file = await kitFile();
    const object = await env.MEDIA.head(file.key);
    vi.setSystemTime(
      Math.floor((object?.uploaded.getTime() ?? 0) / 1000) * 1000 +
        UPLOAD_ENDS_WITHIN_S * 1000,
    );

    await file.clear();

    expect(await stored(file.key)).toStrictEqual([file.key]);
    await env.MEDIA.delete(file.key);
  });
});
