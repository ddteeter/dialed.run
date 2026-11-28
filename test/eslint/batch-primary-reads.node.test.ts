/**
 * `dialed/batch-primary-reads` (design 277 §1b), fed probes. The rule
 * lands at zero hits over `src`, and a rule that read nothing would also
 * report zero, so a clean `npm run lint` proves nothing about it. Each
 * probe is linted at the path of a real file, so it is typed in the real
 * program, with the real `primaryCoreDb()`; only this rule's messages are
 * kept.
 *
 * In the `node` project because ESLint reads the config from disk.
 */
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const eslint = new ESLint({
  ruleFilter: ({ ruleId }) => ruleId === "dialed/batch-primary-reads",
});

/**
A real file, three folders down, so the probes' imports resolve.
*/
const AT = "src/modules/feed/following/follows.ts";

const HEAD = `
import { eq, inArray } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import { follows, notifications } from "../../../db/schema-core";
import { coreDb, primaryCoreDb, type PrimaryCoreDb } from "../../../env";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
type Db = ReturnType<typeof drizzle>;
const notice = (db: Db) => db.insert(follows).values({ followerId: "a", followeeId: "b", createdAt: 1 });
const followersOf = (db: Db, id: string) => db.select().from(follows).where(eq(follows.followeeId, id));
async function countOf(db: Db): Promise<number> { return (await followersOf(db, "a")).length; }
async function countIn(deps: { db: Db; now: number }): Promise<number> { return (await followersOf(deps.db, "a")).length; }
`;

interface Hit {
  readonly id: string;
  /**
  The line in the probe's body, from 1.
  */
  readonly line: number;
}

const HEAD_LINES = HEAD.split("\n").length - 1;

async function hitsIn(body: string): Promise<Hit[]> {
  const [result] = await eslint.lintText(`${HEAD}${body}`, { filePath: AT });
  return (result?.messages ?? []).map((message) => ({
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

/**
A function that reads with `handle`, then batches two writes.
*/
function readThenBatch(handle: string, read: string): string {
  return `
export async function f(db: ${handle}) {
  ${read}
  await db.batch([notice(db), notice(db)]);
}`;
}

const READ = `const rows = await db.select().from(follows);`;

/**
A function that makes its own handle with `make`, reads, then batches.
*/
function madeThenBatch(make: string): string {
  return `
export async function f() {
  const db = ${make}();
  ${READ}
  await db.batch([notice(db), notice(db)]);
}`;
}

describe("a read before a batch that writes", () => {
  it("fails on a handle that may read a replica", async () => {
    expect(await hitsIn(readThenBatch("Db", READ))).toStrictEqual([
      { id: "read", line: 3 },
    ]);
  });

  it("passes on a handle typed `PrimaryCoreDb`", async () => {
    expect(await hitsIn(readThenBatch("PrimaryCoreDb", READ))).toStrictEqual(
      [],
    );
  });

  it("takes `primaryCoreDb()` for the primary, and `coreDb()` not", async () => {
    expect(await hitsIn(madeThenBatch("primaryCoreDb"))).toStrictEqual([]);
    expect(await hitsIn(madeThenBatch("coreDb"))).toStrictEqual([
      { id: "read", line: 4 },
    ]);
  });

  it("fails a batch of selects that comes first", async () => {
    const read = `const [rows] = await db.batch([followersOf(db, "a")]);`;
    expect(await hitsIn(readThenBatch("Db", read))).toStrictEqual([
      { id: "read", line: 3 },
    ]);
  });

  it("fails before `runGuarded`'s batch as before `db.batch`", async () => {
    const body = `
export async function f(db: Db) {
  ${READ}
  await runGuarded(db, [...guarded(db, notice(db), "noticed"), notice(db)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "read", line: 3 }]);
  });

  it("fails a read in the function a batching callback is written in", async () => {
    const body = `
export async function f(db: Db, ids: string[]) {
  ${READ}
  await Promise.all(ids.map(async () => {
    await db.batch([notice(db), notice(db)]);
  }));
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "read", line: 3 }]);
  });

  it("reports a read once, however many batches follow it", async () => {
    const body = `
export async function f(db: Db) {
  ${READ}
  await db.batch([notice(db), notice(db)]);
  await db.batch([notice(db), notice(db)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "read", line: 3 }]);
  });
});

describe("a call before a batch that writes", () => {
  it("fails an async call given the handle", async () => {
    const read = `const count = await countOf(db);`;
    expect(await hitsIn(readThenBatch("Db", read))).toStrictEqual([
      { id: "handOff", line: 3 },
    ]);
    expect(await hitsIn(readThenBatch("PrimaryCoreDb", read))).toStrictEqual(
      [],
    );
  });

  it("fails an async call given the handle inside an object", async () => {
    const read = `const count = await countIn({ db, now: 1 });`;
    expect(await hitsIn(readThenBatch("Db", read))).toStrictEqual([
      { id: "handOff", line: 3 },
    ]);
    expect(await hitsIn(readThenBatch("PrimaryCoreDb", read))).toStrictEqual(
      [],
    );
  });

  it("passes a call that only builds a statement with the handle", async () => {
    const read = `const first = notice(db);`;
    expect(await hitsIn(readThenBatch("Db", read))).toStrictEqual([]);
  });
});

describe("what the rule does not hold", () => {
  it("passes a batch of selects alone", async () => {
    const body = `
export async function f(db: Db, ids: string[]) {
  ${READ}
  await db.batch([followersOf(db, "a"), followersOf(db, "b")]);
  const [first, ...rest] = ids.map((id) => followersOf(db, id));
  if (first !== undefined) await db.batch([first, ...rest]);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a select built before the batch and run inside it", async () => {
    const body = `
export async function f(db: Db) {
  const theirs = db.select({ id: follows.followerId }).from(follows);
  await db.batch([db.delete(notifications).where(inArray(notifications.userId, theirs)), notice(db)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a read after the batch", async () => {
    const body = `
export async function f(db: Db) {
  await db.batch([notice(db), notice(db)]);
  ${READ}
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a write awaited before the batch, which reads nothing", async () => {
    const read = `await notice(db);`;
    expect(await hitsIn(readThenBatch("Db", read))).toStrictEqual([]);
  });

  it("passes a read in another named function", async () => {
    const body = `
export async function reads(db: Db) {
  ${READ}
}
export async function writes(db: Db) {
  await db.batch([notice(db), notice(db)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a function that reads and never batches", async () => {
    const body = `
export async function f(db: Db) {
  ${READ}
  await notice(db);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });
});
