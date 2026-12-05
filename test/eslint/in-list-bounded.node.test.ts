/**
 * `dialed/in-list-bounded` (#1584), fed probes. The rule lands at zero
 * hits over `src`, and a rule that read nothing would also report zero, so
 * a clean `npm run lint` proves nothing about it. Each probe is linted at
 * the path of a real file, so it is typed in the real program, drizzle's
 * `inArray` and `src/lib/chunked.ts` included; only this rule's messages
 * are kept.
 *
 * A list declared at module scope is a constant to the rule, so every
 * runtime list here is read inside a function.
 *
 * In the `node` project because ESLint reads the config from disk.
 */
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

import { CHUNKED_HOME } from "../../eslint/in-list-bounded";
import { MIN_REASON } from "../../eslint/opt-out";
import { IN_LIST_CHUNK } from "../../src/lib/chunked";

const eslint = new ESLint({
  ruleFilter: ({ ruleId }) => ruleId === "dialed/in-list-bounded",
});

/**
A real file, three folders down, so the probes' imports resolve.
*/
const AT = "src/modules/feed/following/follows.ts";

const HEAD = `
import { and, eq, inArray, notInArray, or } from "drizzle-orm";
import { follows, outfitEntries, runs } from "../../../db/schema-core";
import { coreDb } from "../../../env";
import { chunked, IN_LIST_CHUNK, readInChunks } from "../../../lib/chunked";
const db = coreDb();
const FIXED_IDS = ["a", "b"];
const read = () => db.select({ id: runs.id }).from(runs);
`;

const HEAD_LINES = HEAD.split("\n").length - 1;

interface Hit {
  readonly id: string;
  /**
  The line in the probe's body, from 1.
  */
  readonly line: number;
}

async function messagesIn(body: string, head = HEAD) {
  const [result] = await eslint.lintText(`${head}${body}`, { filePath: AT });
  return result?.messages ?? [];
}

async function hitsIn(body: string): Promise<Hit[]> {
  const messages = await messagesIn(body);
  return messages.map((message) => ({
    id: message.messageId ?? "none",
    line: message.line - HEAD_LINES,
  }));
}

/**
 * The first lint builds the typed program for the whole repo, which took
 * 20s on CI's runner (and the harness's deadline is 20s), so it runs once
 * here, under a deadline of its own. Every probe after it reuses it.
 */
const COLD_PROGRAM_MS = 120_000;

beforeAll(async () => {
  await hitsIn("export {};");
}, COLD_PROGRAM_MS);

describe("lists fixed before any row is read", () => {
  it("passes a subquery, a written list and a module constant", async () => {
    const body = `
export async function probe() {
  await read().where(inArray(runs.id, db.select({ id: outfitEntries.runId }).from(outfitEntries)));
  await read().where(inArray(runs.id, ["a", "b"]));
  await read().where(notInArray(runs.id, FIXED_IDS));
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a tuple, and a list whose items are a closed set, by their types", async () => {
    const body = `
function keys(either: boolean): [string] | [string, string] {
  return either ? ["a"] : ["a", "b"];
}
export async function probe(kinds: readonly ("weather" | "enrichment")[]) {
  await read().where(inArray(runs.id, keys(true)));
  await read().where(inArray(runs.id, kinds));
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a word that stands for every row, which is no list", async () => {
    const body = `
function scoped(scope: "all" | readonly string[]) {
  return scope === "all" ? read() : read().where(inArray(runs.id, scope));
}
export async function probe() {
  await scoped("all");
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });
});

describe("rows read at run time", () => {
  it("fails rows read with no limit, on the line of the inArray", async () => {
    const body = `
export async function probe() {
  const rows = await read();
  await read().where(inArray(runs.id, rows.map((row) => row.id)));
}`;
    const [message] = await messagesIn(body);
    expect(message?.line).toBe(HEAD_LINES + 4);
    expect(message?.messageId).toBe("unbounded");
    expect(message?.message).toContain(
      "rows read with no `.limit()` (await read())",
    );
  });

  it("passes rows read under a limit of at most IN_LIST_CHUNK, and fails one over it", async () => {
    const body = `
export async function probe() {
  const few = await read().limit(${String(IN_LIST_CHUNK)});
  await read().where(inArray(runs.id, few.map((row) => row.id)));
  const many = await read().limit(${String(IN_LIST_CHUNK + 1)});
  await read().where(inArray(runs.id, many.map((row) => row.id)));
}`;
    const messages = await messagesIn(body);
    expect(messages.map((message) => message.line - HEAD_LINES)).toStrictEqual([
      6,
    ]);
    expect(messages[0]?.message).toContain(
      `may hold ${String(IN_LIST_CHUNK + 1)}, over IN_LIST_CHUNK`,
    );
  });

  it("fails a limit no literal type gives", async () => {
    const body = `
export async function probe(size: number) {
  const rows = await read().limit(size);
  await read().where(inArray(runs.id, rows.map((row) => row.id)));
}`;
    const [message] = await messagesIn(body);
    expect(message?.message).toContain(
      "rows read under a `.limit()` no literal type gives",
    );
  });

  it("passes a list cut by slice(0, K), and not one cut by a size it cannot read", async () => {
    const body = `
export async function probe(size: number) {
  const rows = await read();
  await read().where(inArray(runs.id, rows.slice(0, 10).map((row) => row.id)));
  await read().where(inArray(runs.id, rows.slice(0, size).map((row) => row.id)));
  await read().where(inArray(runs.id, rows.slice(1, 10).map((row) => row.id)));
  await read().where(inArray(runs.id, FIXED_IDS.slice(0, size)));
}`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "unbounded", line: 5 },
      { id: "unbounded", line: 6 },
    ]);
  });

  it("passes a bounded list filtered, sorted, spread, copied or de-duplicated", async () => {
    const body = `
export async function probe() {
  const rows = await read().limit(20);
  const ids = rows.map((row) => row.id);
  await read().where(inArray(runs.id, ids.filter((id) => id !== "a").toSorted()));
  await read().where(inArray(runs.id, [...new Set(ids)]));
  await read().where(inArray(runs.id, Array.from(new Set(ids))));
  await read().where(inArray(runs.id, [...ids, "a"]));
  await read().where(inArray(runs.id, ids.length > 1 ? ids : FIXED_IDS));
  await read().where(inArray(runs.id, [...ids, ...FIXED_IDS.slice(0, 1)]));
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails a flatMap, which can grow a list, and a list spread beside a constant of unknown length", async () => {
    const body = `
export async function probe() {
  const rows = await read().limit(20);
  await read().where(inArray(runs.id, rows.flatMap((row) => [row.id, row.id])));
  await read().where(inArray(runs.id, [...rows.map((row) => row.id), ...FIXED_IDS]));
}`;
    const messages = await messagesIn(body);
    expect(messages.map((message) => message.line - HEAD_LINES)).toStrictEqual([
      4, 5,
    ]);
    expect(messages[1]?.message).toContain(
      "a constant list of unknown length beside a runtime one",
    );
  });

  it("fails a let, an item of a destructured list, and a Set made from rows", async () => {
    const body = `
export async function probe() {
  let ids: string[] = [];
  ids = (await read()).map((row) => row.id);
  await read().where(inArray(runs.id, ids));
  const [rows] = await Promise.all([read()]);
  await read().where(inArray(runs.id, rows.map((row) => row.id)));
  const unique = new Set((await read()).map((row) => row.id));
  await read().where(inArray(runs.id, [...unique]));
}`;
    const messages = await messagesIn(body);
    expect(
      messages.map((message) => [
        message.line - HEAD_LINES,
        /run time: (.+?)\. Read/u.exec(message.message)?.[1],
      ]),
    ).toStrictEqual([
      [5, "a `let` can be given another list"],
      [7, "an item of a destructured list"],
      [9, "rows read with no `.limit()` (await read())"],
    ]);
  });
});

describe("chunks", () => {
  it("passes readInChunks' chunk, a callback's over chunked(), and a loop's over it", async () => {
    const body = `
export async function probe() {
  const ids = (await read()).map((row) => row.id);
  await readInChunks(ids, (chunk) => read().where(inArray(runs.id, chunk)));
  await Promise.all(chunked(ids, IN_LIST_CHUNK).map((chunk) => read().where(inArray(runs.id, chunk))));
  const pages = chunked(ids, 40);
  await Promise.all(pages.map((chunk) => read().where(inArray(runs.id, chunk))));
  for (const chunk of chunked(ids, 10)) await read().where(inArray(runs.id, chunk));
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails chunks over IN_LIST_CHUNK, or of a size no literal type gives", async () => {
    const body = `
export async function probe(size: number) {
  const ids = (await read()).map((row) => row.id);
  await readInChunks(ids, (chunk) => read().where(inArray(runs.id, chunk)), 120);
  for (const chunk of chunked(ids, size)) await read().where(inArray(runs.id, chunk));
}`;
    const messages = await messagesIn(body);
    expect(
      messages.map((message) => [
        message.line - HEAD_LINES,
        /run time: (.+?)\. Read/u.exec(message.message)?.[1],
      ]),
    ).toStrictEqual([
      [4, "may hold 120, over IN_LIST_CHUNK"],
      [5, "chunks of a size no literal type gives"],
    ]);
  });

  it("fails a loop over a list that is not chunked, and a callback's parameter written in place", async () => {
    const body = `
export async function probe(lists: string[][]) {
  for (const list of lists) await read().where(inArray(runs.id, list));
  await Promise.all(lists.map((list) => read().where(inArray(runs.id, list))));
}`;
    const messages = await messagesIn(body);
    expect(
      messages.map(
        (message) => /run time: (.+?)\. Read/u.exec(message.message)?.[1],
      ),
    ).toStrictEqual([
      "an item of a loop's list",
      "a parameter of a callback written in place",
    ]);
  });
});

describe("a named function's parameter", () => {
  const HELPER = `
function byIds(ids: readonly string[]) {
  return read().where(inArray(runs.id, [...ids]));
}
async function viaAsk(ask: { ids: readonly string[] }) {
  return byIds(ask.ids);
}`;

  it("passes each call that hands it a bounded list, through helpers and properties", async () => {
    const body = `${HELPER}
export async function probe() {
  const rows = await read().limit(20);
  await byIds(rows.map((row) => row.id));
  await viaAsk({ ids: rows.map((row) => row.id) });
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails a call that hands it rows read with no limit, at that call's argument", async () => {
    const body = `${HELPER}
export async function probe() {
  const rows = await read();
  await byIds(rows.map((row) => row.id));
  await viaAsk({ ids: rows.map((row) => row.id) });
}`;
    const messages = await messagesIn(body);
    expect(
      messages.map((message) => [
        message.messageId,
        message.line - HEAD_LINES,
        message.column,
      ]),
    ).toStrictEqual([
      ["unboundedArgument", 10, 15],
      ["unboundedArgument", 11, 16],
    ]);
    expect(messages[0]?.message).toMatch(/^`byIds` puts this into an IN list/u);
    expect(messages[1]?.message).toMatch(/^`viaAsk` puts this/u);
  });

  it("follows a destructured parameter, and a property left out of the object", async () => {
    const body = `
function byAsk({ ids }: { ids: readonly string[] }) {
  return read().where(inArray(runs.id, [...ids]));
}
export async function probe(spread: { ids: string[] }) {
  await byAsk({ ids: ["a"] });
  await byAsk({ ...spread });
}`;
    const messages = await messagesIn(body);
    expect(
      messages.map((message) => [message.line - HEAD_LINES, message.messageId]),
    ).toStrictEqual([[7, "unboundedArgument"]]);
    expect(messages[0]?.message).toContain("`ids`, not written in the object");
  });

  it("checks a default a call leaves to the parameter", async () => {
    const body = `
async function byIds(ids: readonly string[] = (await read()).map((row) => row.id)) {
  return read().where(inArray(runs.id, [...ids]));
}
export async function probe() {
  await byIds();
}`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "unboundedArgument", line: 6 },
    ]);
  });

  it("fails such a function handed on as a value, where it is handed on", async () => {
    const body = `${HELPER}
declare function later(fn: unknown): void;
export function probe() {
  later(byIds);
  later([byIds]);
  later({ run: byIds });
  later({ byIds });
  later(read);
}`;
    const messages = await messagesIn(body);
    expect(
      messages.map((message) => [message.line - HEAD_LINES, message.messageId]),
    ).toStrictEqual([
      [10, "helperAsValue"],
      [11, "helperAsValue"],
      [12, "helperAsValue"],
      [13, "helperAsValue"],
    ]);
    expect(messages[0]?.message).toMatch(/^`byIds` puts a parameter/u);
  });
});

describe("lists in one where", () => {
  it("fails two chunks in one tree, or two lists whose bounds pass IN_LIST_CHUNK together", async () => {
    const half = IN_LIST_CHUNK / 2;
    const body = `
export async function probe() {
  const ids = (await read()).map((row) => row.id);
  await readInChunks(ids, (chunk) =>
    read().where(or(inArray(runs.id, chunk), and(eq(runs.id, "a"), notInArray(runs.userId, chunk)))),
  );
  const a = (await read().limit(${String(half)})).map((row) => row.id);
  const b = (await read().limit(${String(half)})).map((row) => row.id);
  const c = (await read().limit(${String(half + 1)})).map((row) => row.id);
  await read().where(or(inArray(runs.id, a), inArray(runs.userId, b)));
  await read().where(or(inArray(runs.id, a), inArray(runs.userId, c)));
}`;
    const messages = await messagesIn(body);
    expect(
      messages.map((message) => [message.line - HEAD_LINES, message.messageId]),
    ).toStrictEqual([
      [5, "sharedWhere"],
      [11, "sharedWhere"],
    ]);
    expect(messages[0]?.message).toContain(
      `These 2 IN lists share one statement's 100 bound parameters, and the rule cannot prove that together they hold at most IN_LIST_CHUNK (${String(IN_LIST_CHUNK)}).`,
    );
  });

  it("fails two parameters' lists in one tree, which no call can sum", async () => {
    const body = `
function kits(ask: { entryIds: readonly string[]; runIds: readonly string[] }) {
  return read().where(or(inArray(runs.id, [...ask.entryIds]), inArray(runs.userId, [...ask.runIds])));
}
export async function probe() {
  await kits({ entryIds: ["a"], runIds: ["b"] });
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "sharedWhere", line: 3 }]);
  });

  it("counts neither a subquery nor a fixed list beside a chunk, nor lists in separate statements", async () => {
    const body = `
export async function probe() {
  const ids = (await read()).map((row) => row.id);
  await readInChunks(ids, (chunk) =>
    read().where(or(inArray(runs.id, chunk), inArray(runs.userId, ["a"]), inArray(runs.id, db.select({ id: follows.followeeId }).from(follows)))),
  );
  await readInChunks(ids, (chunk) => read().where(inArray(runs.id, chunk)));
  await readInChunks(ids, (chunk) => read().where(inArray(runs.userId, chunk)));
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });
});

describe("the opt-out", () => {
  const REASON = "x".repeat(MIN_REASON);

  it("settles a list at the inArray, at its declaration, or at the call that hands it over", async () => {
    const body = `
function byIds(ids: readonly string[]) {
  return read().where(inArray(runs.id, [...ids]));
}
export async function probe() {
  const rows = await read();
  await read().where(
    // in-list-bounded -- ${REASON}
    inArray(runs.id, rows.map((row) => row.id)),
  );
  // in-list-bounded -- ${REASON}
  const ids = rows.map((row) => row.id);
  await read().where(inArray(runs.id, ids));
  // in-list-bounded -- ${REASON}
  await byIds(rows.map((row) => row.id));
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("settles every caller from the helper's inArray, and reads a reason carried over lines", async () => {
    const body = `
function byIds(ids: readonly string[]) {
  // in-list-bounded -- the reason
  // carries on here, long enough
  return read().where(inArray(runs.id, [...ids]));
}
export async function probe() {
  await byIds((await read()).map((row) => row.id));
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("reads a marker prettier put after a conditional's colon", async () => {
    const body = `
export async function probe(either: boolean) {
  const rows = await read();
  const where = either
    ? undefined
    : // in-list-bounded -- ${REASON}
      inArray(runs.id, rows.map((row) => row.id));
  await read().where(where);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it(`fails a reason under ${String(MIN_REASON)} characters, on the marker's line, and still settles the list`, async () => {
    const body = `
export async function probe() {
  const rows = await read();
  // in-list-bounded -- ${"x".repeat(MIN_REASON - 1)}
  await read().where(inArray(runs.id, rows.map((row) => row.id)));
}`;
    const messages = await messagesIn(body);
    expect(
      messages.map((message) => [message.line - HEAD_LINES, message.messageId]),
    ).toStrictEqual([[4, "shortReason"]]);
    expect(messages[0]?.message).toContain(
      `in at least ${String(MIN_REASON)} characters`,
    );
  });

  it("fails a marker on nothing the rule holds, and one cut off from its list by code", async () => {
    const body = `
export async function probe() {
  const rows = await read();
  // in-list-bounded -- ${REASON}
  const unused = 1;
  await read().where(inArray(runs.id, rows.map((row) => row.id)));
  return unused;
}`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "unused", line: 4 },
      { id: "unbounded", line: 6 },
    ]);
  });

  it("fails a marker before a call whose helper's list is already settled", async () => {
    const body = `
function byIds(ids: readonly string[]) {
  // in-list-bounded -- ${REASON}
  return read().where(inArray(runs.id, [...ids]));
}
export async function probe() {
  // in-list-bounded -- ${REASON}
  await byIds((await read()).map((row) => row.id));
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "unused", line: 7 }]);
  });
});

describe("where it reads its sizes from", () => {
  it("names chunked.ts as the home of readInChunks, chunked and the cap", () => {
    expect(CHUNKED_HOME).toBe("src/lib/chunked.ts");
  });

  it("passes a chunk only of chunked.ts's own readInChunks", async () => {
    const body = `
async function readInChunks<T, R>(ids: readonly T[], read: (chunk: T[]) => Promise<R[]>): Promise<R[]> {
  return read([...ids]);
}
export async function probe() {
  const ids = (await read()).map((row) => row.id);
  await readInChunks(ids, (chunk) => read().where(inArray(runs.id, chunk)));
}`;
    const head = HEAD.replace(
      "readInChunks } from",
      "readInChunks as chunkedReads } from",
    );
    const messages = await messagesIn(
      `${body}\nexport { chunkedReads };`,
      head,
    );
    expect(
      messages.map((message) => [message.line - HEAD_LINES, message.messageId]),
    ).toStrictEqual([[7, "unbounded"]]);
  });
});
