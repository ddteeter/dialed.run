/**
 * `dialed/batch-guarded` (design 277 §4), fed probes. The rule lands at
 * zero hits over `src`, and a rule that read nothing would also report
 * zero, so a clean `npm run lint` proves nothing about it. Each probe is
 * linted at the path of a real file, so it is typed in the real program
 * and reads the real schema's keys; only this rule's messages are kept.
 *
 * In the `node` project because ESLint reads the config from disk.
 */
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

import { MIN_REASON } from "../../eslint/batch-guarded";

const eslint = new ESLint({
  ruleFilter: ({ ruleId }) => ruleId === "dialed/batch-guarded",
});

/**
A real file, three folders down, so the probes' imports resolve.
*/
const AT = "src/modules/feed/following/follows.ts";

const HEAD = `
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import * as schema from "../../../db/schema-core";
import {
  dataExports,
  follows, notifications, outfitEntries, productCorrections, rateLimits } from "../../../db/schema-core";
import { coreDb } from "../../../env";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
const db = coreDb();
const notice = db.insert(follows).values({ followerId: "a", followeeId: "b", createdAt: 1 });
`;

interface Hit {
  readonly id: string;
  /**
  The line in the probe's body, from 1.
  */
  readonly line: number;
  readonly message: string;
}

const HEAD_LINES = HEAD.split("\n").length - 1;

async function hitsIn(body: string): Promise<Hit[]> {
  const [result] = await eslint.lintText(`${HEAD}${body}`, { filePath: AT });
  return (result?.messages ?? []).map((message) => ({
    id: message.messageId ?? "none",
    line: message.line - HEAD_LINES,
    message: message.message,
  }));
}

async function idsIn(body: string): Promise<string[]> {
  const hits = await hitsIn(body);
  return hits.map((hit) => hit.id);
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
A status guard: `id` is the key, `moderationStatus` goes beyond it.
*/
const CLAIM = `db.update(outfitEntries).set({ caption: "x" }).where(and(eq(outfitEntries.id, "e"), eq(outfitEntries.moderationStatus, "ok")))`;

const REASON =
  "a kit already hidden keeps its caption, and the notice is owed either way";

describe("a write beyond its key, in a batch", () => {
  it("fails beside another statement, naming the table and the columns", async () => {
    const [hit, ...rest] = await hitsIn(`await db.batch([${CLAIM}, notice]);`);
    expect(rest).toStrictEqual([]);
    expect(hit?.id).toBe("unguarded");
    expect(hit?.line).toBe(1);
    expect(hit?.message).toContain(
      "This update of `outfit_entries` goes into a batch",
    );
    expect(hit?.message).toContain(
      "no one key of the table holds `id` and `moderationStatus`",
    );
  });

  it("fails a delete as it does an update", async () => {
    const [hit] = await hitsIn(
      `await db.batch([db.delete(notifications).where(eq(notifications.linkId, "l")), notice]);`,
    );
    expect(hit?.message).toContain("This delete of `notifications`");
    expect(hit?.message).toContain("no one key of the table holds `linkId`");
  });

  it("fails beside a spread, which may hold any number of statements", async () => {
    const body = `
const rest = [notice];
await db.batch([${CLAIM}, ...rest]);`;
    expect(await idsIn(body)).toStrictEqual(["unguarded"]);
  });

  it("fails in `runGuarded`'s batch when it is not the guarded one", async () => {
    const body = `await runGuarded(db, [...guarded(db, notice, "noticed"), ${CLAIM}]);`;
    expect(await idsIn(body)).toStrictEqual(["unguarded"]);
  });

  it.each([
    [
      "a subquery",
      `inArray(follows.followerId, db.select({ id: outfitEntries.userId }).from(outfitEntries))`,
    ],
    ["raw SQL", `sql\`\${follows.followerId} = 'a'\``],
    ["another column", `eq(follows.followerId, follows.followeeId)`],
    ["another table's column", `eq(outfitEntries.id, "e")`],
    ["an operator that is not `eq` or `inArray`", `isNull(follows.followerId)`],
    ["a predicate handed in", `handedIn`],
    [
      "an `and` with a part that may be absent",
      `and(eq(follows.followerId, "a"), maybe)`,
    ],
  ])("fails a WHERE that holds %s", async (_what, where) => {
    const body = `
declare const handedIn: ReturnType<typeof eq>;
const maybe = Math.random() > 0.5 ? eq(follows.followeeId, "b") : undefined;
await db.batch([db.delete(follows).where(${where}), notice]);`;
    const [hit, ...rest] = await hitsIn(body);
    expect(rest).toStrictEqual([]);
    expect(hit?.message).toContain(
      "its WHERE is more than `eq`/`inArray` on the table's own columns",
    );
  });

  it("fails a write whose table its type does not name", async () => {
    const body = `
function sweep(table: SQLiteTable, cutoff: number) {
  return [db.delete(table).where(sql\`created_at < \${cutoff}\`), notice];
}
export { sweep };`;
    const [hit] = await hitsIn(body);
    expect(hit?.message).toContain(
      "which table it writes cannot be read from its type",
    );
  });
});

function deleteCorrectionsWhere(columns: string): string {
  return `await db.batch([db.delete(productCorrections).where(${columns}), notice]);`;
}

describe("a write the rule does not hold", () => {
  it.each([
    [
      "inside `guarded()`",
      `await runGuarded(db, [...guarded(db, ${CLAIM}, "claimed"), notice]);`,
    ],
    ["awaited on its own", `await ${CLAIM};`],
    ["alone in its batch", `await db.batch([${CLAIM}]);`],
    ["with no WHERE at all", `await db.batch([db.delete(follows), notice]);`],
    [
      "by its primary key",
      `await db.batch([db.update(outfitEntries).set({ caption: "x" }).where(eq(outfitEntries.id, "e")), notice]);`,
    ],
    [
      "by a list of primary keys",
      `await db.batch([db.delete(outfitEntries).where(inArray(outfitEntries.id, ["e", "f"])), notice]);`,
    ],
    [
      "by a composite primary key",
      `await db.batch([db.delete(rateLimits).where(and(eq(rateLimits.kind, "report"), eq(rateLimits.subject, "u"))), notice]);`,
    ],
    [
      "by a unique index",
      `await db.batch([db.delete(follows).where(and(eq(follows.followerId, "a"), eq(follows.followeeId, "b"))), notice]);`,
    ],
    [
      "by part of one key",
      `await db.batch([db.delete(follows).where(eq(follows.followerId, "a")), notice]);`,
    ],
    [
      "through a schema namespace",
      `await db.batch([db.delete(schema.follows).where(eq(schema.follows.followerId, "a")), notice]);`,
    ],
    [
      "by a key, through a predicate held in a `const`",
      `const mine = eq(follows.followerId, "a");
await db.batch([db.delete(follows).where(mine), notice]);`,
    ],
    [
      "among statements `Promise.all` awaits one by one",
      `await Promise.all([${CLAIM}, notice]);
await Promise.allSettled(["e", "f"].map((id) => db.delete(notifications).where(eq(notifications.linkId, id))));`,
    ],
    ["an insert", `await db.batch([notice, notice]);`],
  ])("passes a write %s", async (_what, body) => {
    expect(await idsIn(body)).toStrictEqual([]);
  });

  it("does not take a partial unique index for a key", async () => {
    // `product_corrections_waiting` is unique on (user, product, field)
    // only among the waiting rows; `product_corrections_idempotency` is
    // unique on (user, idempotency key) everywhere.
    const [hit] = await hitsIn(
      deleteCorrectionsWhere(
        `and(eq(productCorrections.userId, "u"), eq(productCorrections.productId, "p"), eq(productCorrections.field, "weight"))`,
      ),
    );
    expect(hit?.message).toContain(
      "no one key of the table holds `userId` and `productId` and `field`",
    );
    expect(
      await idsIn(
        deleteCorrectionsWhere(
          `and(eq(productCorrections.userId, "u"), eq(productCorrections.idempotencyKey, "k"))`,
        ),
      ),
    ).toStrictEqual([]);
  });

  it("does not put the columns of two keys together", async () => {
    // `id` is one key and `linkToken` another; a row can match one and
    // not the other, so the second is a guard on the first.
    const body = `await db.batch([db.delete(dataExports).where(and(eq(dataExports.id, "x"), eq(dataExports.linkToken, "t"))), notice]);`;
    expect(await idsIn(body)).toStrictEqual(["unguarded"]);
  });
});

describe("a builder that is held or returned", () => {
  it("fails a held builder that goes into a batch, where it is built", async () => {
    const body = `
const claim = ${CLAIM};
await db.batch([claim, notice]);`;
    const [hit, ...rest] = await hitsIn(body);
    expect(rest).toStrictEqual([]);
    expect(hit).toMatchObject({ id: "unguarded", line: 2 });
  });

  it("fails a held builder handed to another function", async () => {
    const body = `
const statements = [notice];
const claim = ${CLAIM};
statements.push(claim);`;
    expect(await idsIn(body)).toStrictEqual(["unguarded"]);
  });

  it("passes a held builder that is guarded, or awaited", async () => {
    const guardedLater = `
const claim = ${CLAIM};
await runGuarded(db, [...guarded(db, claim, "claimed"), notice]);`;
    const awaitedLater = `
const claim = ${CLAIM};
await claim;`;
    expect(await idsIn(guardedLater)).toStrictEqual([]);
    expect(await idsIn(awaitedLater)).toStrictEqual([]);
  });

  it("fails a builder a callback returns, which has no caller to read", async () => {
    const body = `await db.batch(["e", "f"].map((id) => db.delete(notifications).where(eq(notifications.linkId, id))));`;
    expect(await idsIn(body)).toStrictEqual(["unguarded"]);
  });

  it("passes a builder an async function returns, which runs it alone", async () => {
    const body = `
export async function claim() {
  return ${CLAIM};
}`;
    expect(await idsIn(body)).toStrictEqual([]);
  });

  it("reads a named function's builder where it is called, not where it is built", async () => {
    const body = `
function claim(id: string) {
  return db.update(outfitEntries).set({ caption: "x" }).where(and(eq(outfitEntries.id, id), eq(outfitEntries.moderationStatus, "ok")));
}
await db.batch([claim("e"), notice]);
await runGuarded(db, [...guarded(db, claim("e"), "claimed"), notice]);
await claim("e");`;
    const [hit, ...rest] = await hitsIn(body);
    expect(rest).toStrictEqual([]);
    expect(hit).toMatchObject({ id: "unguarded", line: 5 });
    expect(hit?.message).toContain("This update of `outfit_entries`");
  });

  it("follows a builder through a function that returns another's", async () => {
    const body = `
const claim = (id: string) => db.delete(notifications).where(eq(notifications.linkId, id));
function claimFirst() {
  return claim("e");
}
await db.batch([claimFirst(), notice]);`;
    const [hit, ...rest] = await hitsIn(body);
    expect(rest).toStrictEqual([]);
    expect(hit).toMatchObject({ id: "unguarded", line: 6 });
  });
});

describe("the opt-out", () => {
  it("passes a write with its reason on the line before", async () => {
    const body = `
await db.batch([
  // batch-unguarded -- ${REASON}
  ${CLAIM},
  notice,
]);`;
    expect(await idsIn(body)).toStrictEqual([]);
  });

  it("reads a reason carried on over the next comment lines", async () => {
    const body = `
await db.batch([
  // batch-unguarded -- a kit
  // already hidden keeps its caption
  ${CLAIM},
  notice,
]);`;
    expect(await idsIn(body)).toStrictEqual([]);
  });

  it.each([
    ["no reason", "// batch-unguarded"],
    ["an empty reason", "// batch-unguarded --"],
    [
      "a reason one character short",
      `// batch-unguarded -- ${"x".repeat(MIN_REASON - 1)}`,
    ],
  ])("fails an opt-out with %s, at the opt-out", async (_what, comment) => {
    const body = `
await db.batch([
  ${comment}
  ${CLAIM},
  notice,
]);`;
    const [hit, ...rest] = await hitsIn(body);
    expect(rest).toStrictEqual([]);
    expect(hit).toMatchObject({ id: "shortReason", line: 3 });
    expect(hit?.message).toContain(`at least ${String(MIN_REASON)} characters`);
  });

  it("passes a reason of exactly the shortest length", async () => {
    const body = `
await db.batch([
  // batch-unguarded -- ${"x".repeat(MIN_REASON)}
  ${CLAIM},
  notice,
]);`;
    expect(await idsIn(body)).toStrictEqual([]);
  });

  it("does not reach past a line of code", async () => {
    const body = `
// batch-unguarded -- ${REASON}
const rest = [notice];
await db.batch([${CLAIM}, ...rest]);`;
    expect(await idsIn(body)).toStrictEqual(["unused", "unguarded"]);
  });

  it("fails an opt-out on a write the rule does not hold", async () => {
    const body = `
// batch-unguarded -- ${REASON}
await ${CLAIM};`;
    const [hit, ...rest] = await hitsIn(body);
    expect(rest).toStrictEqual([]);
    expect(hit).toMatchObject({ id: "unused", line: 2 });
  });

  it("settles a named function's builder for every caller", async () => {
    const body = `
function sweep(cutoff: number) {
  // batch-unguarded -- ${REASON}
  return db.delete(notifications).where(sql\`\${notifications.createdAt} < \${cutoff}\`);
}
await db.batch([sweep(1), notice]);`;
    expect(await idsIn(body)).toStrictEqual([]);
  });

  it("holds a settled function's opt-out to the same reason", async () => {
    const body = `
function sweep(cutoff: number) {
  // batch-unguarded -- too short
  return db.delete(notifications).where(sql\`\${notifications.createdAt} < \${cutoff}\`);
}
await db.batch([sweep(1), notice]);`;
    expect(await idsIn(body)).toStrictEqual(["shortReason"]);
  });
});
