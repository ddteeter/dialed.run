/**
 * `dialed/batch-primary-reads` (design 277 §1b, #1362), fed probes. The rule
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
import { and, eq, exists, inArray, sql } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import { follows, notifications, outfitEntries, reactions, userProfiles } from "../../../db/schema-core";
import { coreDb, primaryCoreDb, type PrimaryCoreDb } from "../../../env";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { rowWhere } from "../../../lib/sql/row-where";
import { entryVisibleTo, notBlockedEitherWay, runnerInStanding, runnerVisibleToViewer } from "../../safety/rules";
type Db = ReturnType<typeof drizzle>;
const notice = (db: Db) => db.insert(follows).values({ followerId: "a", followeeId: "b", createdAt: 1 });
const followersOf = (db: Db, id: string) => db.select().from(follows).where(eq(follows.followeeId, id));
async function countOf(db: Db): Promise<number> { return (await followersOf(db, "a")).length; }
async function countIn(deps: { db: Db; now: number }): Promise<number> { return (await followersOf(deps.db, "a")).length; }
function db() { return coreDb(); }
function primary() { return primaryCoreDb(); }
`;

interface Hit {
  readonly id: string;
  /**
  The line in the probe's body, from 1.
  */
  readonly line: number;
}

const HEAD_LINES = HEAD.split("\n").length - 1;

async function hitsIn(body: string, at = AT): Promise<Hit[]> {
  const [result] = await eslint.lintText(`${HEAD}${body}`, { filePath: at });
  return (result?.messages ?? []).map((message) => ({
    id: message.messageId ?? "none",
    line: message.line - HEAD_LINES,
  }));
}

async function messagesIn(body: string): Promise<string[]> {
  const [result] = await eslint.lintText(`${HEAD}${body}`, { filePath: AT });
  return (result?.messages ?? []).map((message) => message.message);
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

  it("passes a function that reads and never writes", async () => {
    const body = `
export async function f(db: Db) {
  ${READ}
  return rows.length;
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a read after a single write", async () => {
    const body = `
export async function f(db: Db) {
  await notice(db);
  ${READ}
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a same-file helper that takes the handle it reads", async () => {
    // Its read is the caller's hand-off, held where the handle is passed.
    const body = `
async function owns(db: PrimaryCoreDb, id: string) {
  return (await followersOf(db, id)).length > 0;
}
export async function f() {
  const db = primaryCoreDb();
  if (!(await owns(db, "a"))) return;
  await db.batch([notice(db), notice(db)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a same-file helper whose own handle is the primary", async () => {
    const body = `
async function owns(id: string) {
  return (await primary().select().from(follows).where(eq(follows.followeeId, id))).length > 0;
}
export async function f() {
  const db = primaryCoreDb();
  if (!(await owns("a"))) return;
  await db.batch([notice(db), notice(db)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a same-file helper that reads nothing", async () => {
    const body = `
async function later(): Promise<void> {}
export async function f() {
  const db = primaryCoreDb();
  await later();
  await db.batch([notice(db), notice(db)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a synchronous same-file helper", async () => {
    const body = `
function label(id: string): string { return id; }
export async function f() {
  const db = primaryCoreDb();
  label("a");
  await db.batch([notice(db), notice(db)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });
});

/**
 * #1324's two sites, as they were and as they are now: the ownership
 * check before a verdict's batch, and the confirmed check before a
 * shared product row's single insert.
 */
describe("a read before a single write (#1362)", () => {
  it("fails a read before an awaited insert, update or delete", async () => {
    for (const write of [
      "await notice(db);",
      `await db.update(follows).set({ createdAt: 2 }).where(eq(follows.followerId, "a"));`,
      `await db.delete(follows).where(eq(follows.followerId, "a"));`,
    ]) {
      const body = `
export async function f(db: Db) {
  ${READ}
  if (rows.length === 0) return;
  ${write}
}`;
      expect(await hitsIn(body)).toStrictEqual([{ id: "read", line: 3 }]);
    }
  });

  it("fails #1324's closet check, a call given the replica before an insert", async () => {
    const body = `
export async function f(db: Db) {
  if ((await countOf(db)) > 0) return;
  await notice(db);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "handOff", line: 3 }]);
  });

  it("passes it once the handle is the primary", async () => {
    const body = `
export async function f(db: PrimaryCoreDb) {
  if ((await countOf(db)) > 0) return;
  await notice(db);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("takes what an async function hands back for a write, since it is awaited for it", async () => {
    for (const write of [
      "return notice(db);",
      "await Promise.all([1].map(async () => notice(db)));",
    ]) {
      const body = `
export async function f(db: Db) {
  ${READ}
  ${write}
}`;
      expect(await hitsIn(body)).toStrictEqual([{ id: "read", line: 3 }]);
    }
  });

  it("does not take a write a plain function only builds for one", async () => {
    const body = `
export async function f(db: Db) {
  ${READ}
  return [1].map(() => notice(db));
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("reports a read once, however many writes follow it", async () => {
    const body = `
export async function f(db: Db) {
  ${READ}
  await notice(db);
  await notice(db);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "read", line: 3 }]);
  });
});

describe("a same-file helper that reads on its own handle (#1362)", () => {
  it("fails #1324's ownership check, read through the module's db()", async () => {
    const body = `
async function owns(id: string) {
  const [row] = await db().select().from(follows).where(eq(follows.followeeId, id));
  return row !== undefined;
}
export async function f() {
  const database = primaryCoreDb();
  if (!(await owns("a"))) return;
  await database.batch([notice(database), notice(database)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "helper", line: 8 }]);
  });

  it("passes it once the helper takes the primary", async () => {
    const body = `
async function owns(database: PrimaryCoreDb, id: string) {
  const [row] = await database.select().from(follows).where(eq(follows.followeeId, id));
  return row !== undefined;
}
export async function f() {
  const database = primaryCoreDb();
  if (!(await owns(database, "a"))) return;
  await database.batch([notice(database), notice(database)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails a helper that hands its own handle on", async () => {
    const body = `
async function counted() {
  return countOf(db());
}
export async function f() {
  const database = primaryCoreDb();
  await counted();
  await notice(database);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "helper", line: 7 }]);
  });

  it("fails a helper that reaches another that reads, and ends on a cycle", async () => {
    const body = `
async function inner(depth: number): Promise<number> {
  if (depth > 0) return outer(depth - 1);
  return (await db().select().from(follows)).length;
}
async function outer(depth: number): Promise<number> {
  return inner(depth);
}
export async function f() {
  const database = primaryCoreDb();
  await outer(2);
  await notice(database);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "helper", line: 11 }]);
  });

  it("fails a helper held in a variable", async () => {
    const body = `
const owns = async (id: string) =>
  (await db().select().from(follows).where(eq(follows.followeeId, id))).length > 0;
export async function f() {
  const database = primaryCoreDb();
  if (!(await owns("a"))) return;
  await notice(database);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "helper", line: 6 }]);
  });

  it("passes a same-file function given the handle only to build a write", async () => {
    // `emailLinkWrite`'s shape: async for its own reasons, and the handle
    // only builds the statement it hands back.
    const body = `
async function linkWrite(db: Db, id: string) {
  await Promise.resolve(id);
  return { write: notice(db) };
}
export async function f(db: Db) {
  const { write } = await linkWrite(db, "a");
  await write;
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails a same-file function given the handle that reads with it", async () => {
    const body = `
async function linkWrite(db: Db, id: string) {
  const rows = await followersOf(db, id);
  return { write: notice(db), rows };
}
export async function f(db: Db) {
  const { write } = await linkWrite(db, "a");
  await write;
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "handOff", line: 7 }]);
  });

  it("passes a helper whose handle comes in a bag it was handed", async () => {
    const body = `
async function counted(deps: { db: PrimaryCoreDb }) {
  return (await deps.db.select().from(follows)).length;
}
export async function f() {
  const database = primaryCoreDb();
  await counted({ db: database });
  await notice(database);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });
});

/**
The profile read H makes: is `runner` someone `viewer` may see.
*/
const SEEN = `const [seen] = await database.select({ id: userProfiles.userId }).from(userProfiles).where(and(eq(userProfiles.userId, runner), runnerVisibleToViewer(viewer)));`;

const ROW = `{ followerId: viewer, followeeId: runner, createdAt: 1 }`;

/**
The same rule as a clause, as the statement runs.
*/
const STILL_VISIBLE = `
function stillVisible(viewer: string, runner: string) {
  return exists(primary().select({ one: sql\`1\` }).from(userProfiles).where(and(eq(userProfiles.userId, runner), runnerVisibleToViewer(viewer))));
}`;

/**
A function that reads who `viewer` may see, then runs `write`.
*/
function seenThenWrite(write: string): string {
  return `
export async function f(viewer: string, runner: string) {
  const database = primaryCoreDb();
  ${SEEN}
  if (seen === undefined) return;
  ${write}
}`;
}

const WHY = "the row is the viewer's own note, and says nothing of the runner";

describe("a write after a read that asked who may see", () => {
  it("fails when the write does not ask it, naming the predicate", async () => {
    const body = seenThenWrite(
      `await database.insert(follows).values(${ROW});`,
    );
    expect(await hitsIn(body)).toStrictEqual([{ id: "unheld", line: 6 }]);
    expect(await messagesIn(body)).toStrictEqual([
      expect.stringContaining(
        "A read before this write asked `runnerVisibleToViewer`,",
      ),
    ]);
  });

  it("passes when the insert selects its row under the same predicate, through a helper", async () => {
    const body = `${STILL_VISIBLE}${seenThenWrite(
      `await database.insert(follows).select(rowWhere(follows, ${ROW}, stillVisible(viewer, runner)));`,
    )}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes when the write's own WHERE asks it", async () => {
    const body = seenThenWrite(
      `await database.update(userProfiles).set({ tempUnit: "c" }).where(and(eq(userProfiles.userId, runner), runnerVisibleToViewer(viewer)));`,
    );
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails a batch none of whose statements asks it", async () => {
    const body = seenThenWrite(
      `await database.batch([notice(database), notice(database)]);`,
    );
    expect(await hitsIn(body)).toStrictEqual([{ id: "unheld", line: 6 }]);
  });

  it("passes a batch one of whose statements asks it", async () => {
    const body = `${STILL_VISIBLE}${seenThenWrite(
      `await database.batch([database.insert(follows).select(rowWhere(follows, ${ROW}, stillVisible(viewer, runner))), notice(database)]);`,
    )}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes the mark's shape: the read in a helper, the write held through a const", async () => {
    const body = `
async function assertSeen(entry: string, viewer: string) {
  const [row] = await primary().select({ id: outfitEntries.id }).from(outfitEntries).where(and(eq(outfitEntries.id, entry), entryVisibleTo(viewer)));
  if (row === undefined) throw new Error("not visible");
}
function seenBy(entry: string, viewer: string) {
  return sql\`exists (select 1 from \${outfitEntries} where \${and(eq(outfitEntries.id, entry), entryVisibleTo(viewer))})\`;
}
export async function f(entry: string, viewer: string, isOn: boolean) {
  const database = primaryCoreDb();
  if (isOn) await assertSeen(entry, viewer);
  const mine = and(eq(reactions.entryId, entry), eq(reactions.userId, viewer));
  const write = isOn
    ? database.insert(reactions).select(sql\`SELECT \${entry}, \${viewer}, 'useful', 1 WHERE \${seenBy(entry, viewer)}\`).onConflictDoNothing()
    : database.delete(reactions).where(mine);
  await database.batch([write, database.select().from(reactions).where(mine)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails the same shape when the write drops the clause", async () => {
    const body = `
async function assertSeen(entry: string, viewer: string) {
  const [row] = await primary().select({ id: outfitEntries.id }).from(outfitEntries).where(and(eq(outfitEntries.id, entry), entryVisibleTo(viewer)));
  if (row === undefined) throw new Error("not visible");
}
export async function f(entry: string, viewer: string) {
  const database = primaryCoreDb();
  await assertSeen(entry, viewer);
  const write = database.insert(reactions).values({ entryId: entry, userId: viewer, createdAt: 1 }).onConflictDoNothing();
  await database.batch([write, database.select().from(reactions)]);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "unheld", line: 10 }]);
  });

  it("follows a read held in a record of readers, and names each predicate it asked", async () => {
    const body = `
const readers = {
  profile: (id: string) => primary().select({ id: userProfiles.userId }).from(userProfiles).where(and(eq(userProfiles.userId, id), runnerInStanding(), notBlockedEitherWay("v", userProfiles.userId))),
};
export async function f(kind: "profile", id: string) {
  const database = primaryCoreDb();
  const rows = await readers[kind](id);
  if (rows.length === 0) return;
  await notice(database);
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "unheld", line: 9 }]);
    expect(await messagesIn(body)).toStrictEqual([
      expect.stringContaining(
        "asked `notBlockedEitherWay` and `runnerInStanding`,",
      ),
    ]);
  });

  it("holds a write whose builder a const holds, whatever it returns", async () => {
    const body = seenThenWrite(
      `const filing = database.insert(follows).values(${ROW}).returning({ at: follows.createdAt });
  const [row] = await filing;`,
    );
    expect(await hitsIn(body)).toStrictEqual([{ id: "unheld", line: 7 }]);
  });

  it("holds a write an async function hands back", async () => {
    const body = seenThenWrite(
      `return database.insert(follows).values(${ROW});`,
    );
    expect(await hitsIn(body)).toStrictEqual([{ id: "unheld", line: 6 }]);
  });

  it("fails a write that only uses a row the read returned: a value, not the question", async () => {
    const body = `
export async function f(viewer: string, runner: string) {
  const database = primaryCoreDb();
  const rows = await database.select({ id: userProfiles.userId }).from(userProfiles).where(and(eq(userProfiles.userId, runner), runnerVisibleToViewer(viewer)));
  const followeeId = rows[0]?.id ?? runner;
  await database.insert(follows).values({ followerId: viewer, followeeId, createdAt: 1 });
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "unheld", line: 6 }]);
  });

  it("fails a write that uses what an awaited helper answered", async () => {
    const body = `
async function seenIdOf(viewer: string, runner: string) {
  const rows = await primary().select({ id: userProfiles.userId }).from(userProfiles).where(and(eq(userProfiles.userId, runner), runnerVisibleToViewer(viewer)));
  return rows[0]?.id ?? runner;
}
export async function f(viewer: string, runner: string) {
  const database = primaryCoreDb();
  const followeeId = await seenIdOf(viewer, runner);
  await database.insert(follows).values({ followerId: viewer, followeeId, createdAt: 1 });
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "unheld", line: 9 }]);
  });

  it("fails a write that awaits the answer inside itself", async () => {
    const body = `
async function seenIdOf(viewer: string, runner: string) {
  const rows = await primary().select({ id: userProfiles.userId }).from(userProfiles).where(and(eq(userProfiles.userId, runner), runnerVisibleToViewer(viewer)));
  return rows[0]?.id ?? runner;
}${seenThenWrite(
      `await database.insert(follows).values({ followerId: viewer, followeeId: await seenIdOf(viewer, runner), createdAt: 1 });`,
    )}`;
    expect(await hitsIn(body)).toMatchObject([{ id: "unheld" }]);
  });

  it("passes a read that comes after the write", async () => {
    const body = `
export async function f(viewer: string, runner: string) {
  const database = primaryCoreDb();
  await database.insert(follows).values(${ROW});
  ${SEEN}
  return seen;
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("does not take an earlier write for a read", async () => {
    const body = `${STILL_VISIBLE}
export async function f(viewer: string, runner: string) {
  const database = primaryCoreDb();
  await database.insert(follows).select(rowWhere(follows, ${ROW}, stillVisible(viewer, runner)));
  await database.batch([database.insert(follows).select(rowWhere(follows, ${ROW}, stillVisible(viewer, runner))), notice(database)]);
  await notice(database);
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a read that asks nothing on the list", async () => {
    const body = `
export async function f(viewer: string, runner: string) {
  const database = primaryCoreDb();
  const rows = await database.select().from(follows).where(eq(follows.followerId, viewer));
  if (rows.length > 0) await database.insert(follows).values(${ROW});
}`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });
});

describe("a `write-unheld` opt-out", () => {
  it("settles the write it is on the line before", async () => {
    const body = seenThenWrite(
      `// write-unheld -- ${WHY}
  await database.insert(follows).values(${ROW});`,
    );
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("gives a reason long enough to be one", async () => {
    const body = seenThenWrite(
      `// write-unheld -- it is fine
  await database.insert(follows).values(${ROW});`,
    );
    expect(await hitsIn(body)).toStrictEqual([{ id: "shortReason", line: 6 }]);
  });

  it("is reported on a write that needed none", async () => {
    const body = `
export async function f(viewer: string, runner: string) {
  const database = primaryCoreDb();
  // write-unheld -- ${WHY}
  await database.insert(follows).values(${ROW});
}`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "unused", line: 4 }]);
  });
});

describe("SQL written out by hand that stands for a listed predicate", () => {
  /**
  Where the list says `eitherBlocked` is declared.
  */
  const NOTICES = "src/modules/feed/following/follow-notices.ts";

  const body = `
function eitherBlocked(viewer: string, runner: string) {
  return sql\`exists (select 1 from \${follows} where \${follows.followerId} = \${viewer} and \${follows.followeeId} = \${runner})\`;
}
export async function f(viewer: string, runner: string) {
  const database = primaryCoreDb();
  const rows = await database.select({ id: userProfiles.userId }).from(userProfiles).where(and(eq(userProfiles.userId, runner), notBlockedEitherWay(viewer, userProfiles.userId)));
  if (rows.length === 0) return;
  await database.insert(follows).select(rowWhere(follows, ${ROW}, sql\`not \${eitherBlocked(viewer, runner)}\`));
}`;

  it("holds the write, in the file the list names", async () => {
    expect(await hitsIn(body, NOTICES)).toStrictEqual([]);
  });

  it("is only a function of that name anywhere else", async () => {
    expect(await hitsIn(body)).toStrictEqual([{ id: "unheld", line: 9 }]);
  });
});
