import { describe, expect, it } from "vitest";

import { isInstrumented, repoPath, withoutComments } from "./source-text";

/**
 * A takedown hold moves one way (D-246). It is `hidden` only when it is
 * made, under a new id, and a counter-notice or court-action stamp, once
 * set, stays. Four Desk actions are held by their own write on that
 * footing: each lands only while the hold is in the state it needs, so a
 * press made on a stale page finds the state gone and changes nothing.
 * That stops being true the day some write puts a hold back, so this
 * reads every write to `copyright_holds` in `src/` and refuses one that
 * could:
 *
 * - an update sets `status` only to a state after `hidden`, written out
 *   (or to the null that fails a batch on purpose, and so never lands);
 * - an update that sets a stamp is held to that stamp being unset;
 * - what an update spreads into its row is typed where it is spread, and
 *   carries neither;
 * - an insert never updates the row it collides with;
 * - no statement writes the table in SQL text, where none of this is
 *   read.
 */
const production = import.meta.glob<string>("../../src/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

const HOLDS = "copyrightHolds";

/**
The states a hold moves to, and the batch-failing null: never `hidden`.
*/
const AFTER_HIDDEN = new Set([
  '"restored"',
  '"purging"',
  '"purged"',
  "sql`null`",
]);

/**
The stamps a Desk action sets once.
*/
const STAMPS = ["counterNoticeAt", "courtActionAt"] as const;

/**
What a spread may not carry in: the columns the rules above hold.
*/
const HELD_COLUMNS = /\b(?:status|counterNoticeAt|courtActionAt)\b/u;

/**
Where the bracket opened at `open` closes.
*/
function closeOf(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source.charAt(index);
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (depth === 0) return index;
  }
  return source.length;
}

/**
 * The argument of the first `call` in `chain`, and what follows it:
 * `.set(` gives the row an update writes, `.where(` what it is held to.
 */
function argumentOf(
  chain: string,
  call: string,
): { argument: string; rest: string } | undefined {
  const at = chain.indexOf(call);
  if (at === -1) return undefined;
  const open = at + call.length - 1;
  const close = closeOf(chain, open);
  return {
    argument: chain.slice(open + 1, close),
    rest: chain.slice(close + 1),
  };
}

/**
Each place `source` starts a write of `kind` on the holds, as the text from there.
*/
function writesOf(source: string, kind: "update" | "insert"): string[] {
  return source.split(`.${kind}(${HOLDS})`).slice(1);
}

/**
Each `status` the row sets that is not a state after `hidden`.
*/
function wrongStatuses(row: string): string[] {
  const wrong: string[] = [];
  for (const [, value] of row.matchAll(/\bstatus\b(?:\s*:\s*([^,}]*))?/gu)) {
    if (!AFTER_HIDDEN.has((value ?? "").trim())) {
      wrong.push(`status set to ${(value ?? "a variable").trim()}`);
    }
  }
  return wrong;
}

/**
Each stamp the row sets that `where` does not hold to being unset.
*/
function wrongStamps(row: string, where: string): string[] {
  const wrong: string[] = [];
  for (const stamp of STAMPS) {
    const isSet = new RegExp(String.raw`\b${stamp}\b`, "u").test(row);
    if (isSet && !where.includes(`isNull(${HOLDS}.${stamp})`)) {
      wrong.push(`${stamp} set by a write not held to it being unset`);
    }
  }
  return wrong;
}

/**
Each spread in the row whose type, in `source`, may carry a held column.
*/
function wrongSpreads(source: string, row: string): string[] {
  const wrong: string[] = [];
  for (const [, name = ""] of row.matchAll(/\.\.\.(\w+)/gu)) {
    const typed = new RegExp(String.raw`\b${name}: \{([^}]*)\}`, "u").exec(
      source,
    );
    if (typed === null || HELD_COLUMNS.test(typed[1] ?? "")) {
      wrong.push(`...${name} may carry a held column`);
    }
  }
  return wrong;
}

/**
What is wrong with the row one update writes, held as `where` says.
*/
function wrongInUpdate(source: string, chain: string): string[] {
  const set = /^\s*\.set\(/u.test(chain)
    ? argumentOf(chain, ".set(")
    : undefined;
  if (set === undefined) return ["an update whose row is not written at it"];
  const where = argumentOf(set.rest, ".where(")?.argument ?? "";
  return [
    ...wrongStatuses(set.argument),
    ...wrongStamps(set.argument, where),
    ...wrongSpreads(source, set.argument),
  ];
}

/**
 * Every way `source` could put a hold back: see the rules at the top.
 */
function holdMovesBack(source: string): string[] {
  const code = withoutComments(source);
  const wrong = writesOf(code, "update").flatMap((chain) =>
    wrongInUpdate(code, chain),
  );
  for (const chain of writesOf(code, "insert")) {
    const statement = chain.slice(0, chain.indexOf(";"));
    if (statement.includes("onConflictDoUpdate")) {
      wrong.push("an insert that updates the hold it collides with");
    }
  }
  if (
    /\b(?:update|into)\s+(?:\$\{copyrightHolds\}|copyright_holds\b)/iu.test(
      code,
    )
  ) {
    wrong.push("a write in SQL text");
  }
  return wrong;
}

const written = Object.entries(production).filter(
  ([, source]) => !isInstrumented(source),
);

describe("a takedown hold moves one way (D-246)", () => {
  it("reads the writes where the holds are kept", () => {
    const home =
      production["../../src/modules/safety/takedowns/copyright-holds.ts"];
    expect(home).toBeDefined();
    const source = home ?? "";
    // A mutation run rewrites the file it is measuring, which is skipped
    // below, so the count is of what a human wrote.
    expect(
      isInstrumented(source) || writesOf(source, "update").length > 5,
    ).toBe(true);
  });

  it("has no write that returns a hold to hidden or clears a stamp", () => {
    const wrong = written.flatMap(([path, source]) =>
      holdMovesBack(source).map((what) => `${repoPath(path)}: ${what}`),
    );
    expect(wrong).toStrictEqual([]);
  });
});

describe("the one-way check", () => {
  it.each([
    [
      "a claim that moves a hold on",
      `db.update(copyrightHolds).set({ status: "purging", settledAt: now }).where(heldForCase(id));`,
    ],
    [
      "the null that fails a batch",
      "db.update(copyrightHolds).set({ status: sql`null` }).where(holds);",
    ],
    [
      "a stamp held to being unset",
      `db.update(copyrightHolds).set({ courtActionAt: now }).where(and(eq(copyrightHolds.id, id), isNull(copyrightHolds.courtActionAt)));`,
    ],
    [
      "a spread typed without a held column",
      `function f(settle: { readonly settledAt: number }) { return db.update(copyrightHolds).set({ status: "restored", ...settle }).where(due); }`,
    ],
    [
      "an insert that ignores a collision",
      `db.insert(copyrightHolds).values({ status: "hidden" }).onConflictDoNothing(); db.insert(other).values(row).onConflictDoUpdate(set);`,
    ],
    [
      "a comment that names a way back",
      `// update copyright_holds set status = 'hidden'\nconst x = 1;`,
    ],
  ])("passes %s", (_name, source) => {
    expect(holdMovesBack(source)).toStrictEqual([]);
  });

  it.each([
    [
      "a hold set back to hidden",
      `db.update(copyrightHolds).set({ status: "hidden" }).where(mine);`,
      ['status set to "hidden"'],
    ],
    [
      "a status from a variable",
      "db.update(copyrightHolds).set({ status: next }).where(mine);",
      ["status set to next"],
    ],
    [
      "a status by shorthand",
      "db.update(copyrightHolds).set({ status, settledAt }).where(mine);",
      ["status set to a variable"],
    ],
    [
      "a stamp cleared",
      "db.update(copyrightHolds).set({ counterNoticeAt: null }).where(eq(copyrightHolds.id, id));",
      ["counterNoticeAt set by a write not held to it being unset"],
    ],
    [
      "a stamp held to the other stamp",
      "db.update(copyrightHolds).set({ courtActionAt: now }).where(isNull(copyrightHolds.counterNoticeAt));",
      ["courtActionAt set by a write not held to it being unset"],
    ],
    [
      "a spread with no type beside it",
      "db.update(copyrightHolds).set({ ...changes }).where(mine);",
      ["...changes may carry a held column"],
    ],
    [
      "a spread typed with a held column",
      "function f(changes: { status: string }) { return db.update(copyrightHolds).set({ ...changes }).where(mine); }",
      ["...changes may carry a held column"],
    ],
    [
      "a row built elsewhere",
      "db.update(copyrightHolds).where(mine).set(row);",
      ["an update whose row is not written at it"],
    ],
    [
      "an insert that updates on a collision",
      "db.insert(copyrightHolds).values(row).onConflictDoUpdate(reset);",
      ["an insert that updates the hold it collides with"],
    ],
    [
      "an update in SQL text",
      "db.run(sql`update ${copyrightHolds} set status = 'hidden'`);",
      ["a write in SQL text"],
    ],
    [
      "an upsert in SQL text",
      "db.run(sql`insert or replace into copyright_holds values (1)`);",
      ["a write in SQL text"],
    ],
  ])("refuses %s", (_name, source, wrong) => {
    expect(holdMovesBack(source)).toStrictEqual(wrong);
  });
});
