/**
 * The static-mutant budget (design 363, #1341), and the RuntimeError one
 * beside it (#1850): `scripts/mutation-shards/budget.ts`, on hand-built
 * reports, then the CLI
 * the Mutation workflow runs after each shard. The `node` project: the CLI
 * spawns tsx, which workerd cannot.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  type Budget,
  checkBudget,
  checkRuntimeErrors,
  countRuntimeErrors,
  countStatic,
  describeRuntimeErrors,
  describeVerdict,
} from "../../scripts/mutation-shards/budget";

interface Mutant {
  static?: boolean;
  status: string;
  duration?: number;
  mutatorName?: string;
  statusReason?: string;
  location?: { start: { line: number; column: number } };
}

function reportOf(files: Record<string, Mutant[]>): unknown {
  return {
    files: Object.fromEntries(
      Object.entries(files).map(([file, mutants]) => [file, { mutants }]),
    ),
  };
}

function statics(count: number, status = "Killed"): Mutant[] {
  return Array.from({ length: count }, () => ({
    static: true,
    status,
    duration: 60_000,
  }));
}

const BUDGET: Budget = {
  "//": "test",
  defaults: { file: 3, shard: 5 },
  files: { "src/pinned.ts": 4 },
  shards: { "pinned (ts)": 8 },
  runtimeErrors: { "src/pinned.ts": 2 },
};

describe("counting a report's static mutants", () => {
  it("counts each file's static mutants, and only the static ones", () => {
    const count = countStatic(
      reportOf({
        "src/a.ts": [
          ...statics(2),
          { static: false, status: "Killed", duration: 999_999 },
          { status: "Killed" },
        ],
        "src/b.ts": statics(1, "Timeout"),
      }),
    );

    expect(count?.files).toStrictEqual(
      new Map([
        ["src/a.ts", 2],
        ["src/b.ts", 1],
      ]),
    );
    expect(count?.total).toBe(3);
  });

  it("leaves out a file with none", () => {
    const count = countStatic(
      reportOf({ "src/a.ts": [{ static: false, status: "Killed" }] }),
    );

    expect(count?.files.size).toBe(0);
    expect(count?.total).toBe(0);
  });

  it("does not count a mutant that never ran: ignored, or one that did not compile", () => {
    const count = countStatic(
      reportOf({
        "src/a.ts": [
          ...statics(1, "Ignored"),
          ...statics(1, "CompileError"),
          ...statics(1, "RuntimeError"),
          ...statics(1, "Survived"),
        ],
      }),
    );

    expect(count?.total).toBe(2);
  });

  it("sums the static mutants' durations in minutes, missing ones as nothing", () => {
    const count = countStatic(
      reportOf({
        "src/a.ts": [
          { static: true, status: "Killed", duration: 90_000 },
          { static: true, status: "Killed" },
          { static: false, status: "Killed", duration: 600_000 },
        ],
      }),
    );

    expect(count?.minutes).toBe(1.5);
  });

  it("refuses what is not a report", () => {
    expect(countStatic({ files: [] })).toBeUndefined();
    expect(countStatic(undefined)).toBeUndefined();
  });
});

function verdictFor(files: Record<string, number>, shard = "x (ts)") {
  const report = reportOf(
    Object.fromEntries(
      Object.entries(files).map(([file, count]) => [file, statics(count)]),
    ),
  );
  const count = countStatic(report);
  if (count === undefined) throw new Error("not a report");
  return checkBudget(shard, count, BUDGET);
}

describe("the budget", () => {
  it("passes a file at its default, and fails one past it", () => {
    expect(verdictFor({ "src/a.ts": 3 })).toStrictEqual({
      over: [],
      under: [],
    });
    expect(verdictFor({ "src/a.ts": 4 }).over).toStrictEqual([
      { subject: "src/a.ts", count: 4, limit: 3, isPinned: false },
    ]);
  });

  it("holds a pinned file to its pin rather than the default", () => {
    expect(verdictFor({ "src/pinned.ts": 4 }).over).toStrictEqual([]);
    expect(verdictFor({ "src/pinned.ts": 5 }).over).toStrictEqual([
      { subject: "src/pinned.ts", count: 5, limit: 4, isPinned: true },
    ]);
  });

  it("says a pinned file under its pin can fall, and passes it", () => {
    expect(verdictFor({ "src/pinned.ts": 1 })).toStrictEqual({
      over: [],
      under: [{ subject: "src/pinned.ts", count: 1, limit: 4, isPinned: true }],
    });
  });

  it("never calls a file under its default a pin that can fall", () => {
    expect(verdictFor({ "src/a.ts": 1 }).under).toStrictEqual([]);
  });

  it("holds the shard's total to the shard default, over files each within theirs", () => {
    expect(verdictFor({ "src/a.ts": 3, "src/b.ts": 2 }).over).toStrictEqual([]);
    expect(verdictFor({ "src/a.ts": 3, "src/b.ts": 3 }).over).toStrictEqual([
      { subject: "x (ts)", count: 6, limit: 5, isPinned: false },
    ]);
  });

  it("holds a pinned shard to its pin", () => {
    const files = { "src/a.ts": 3, "src/b.ts": 3, "src/c.ts": 2 };
    expect(verdictFor(files, "pinned (ts)").over).toStrictEqual([]);
    expect(
      verdictFor({ ...files, "src/d.ts": 1 }, "pinned (ts)").over,
    ).toStrictEqual([
      { subject: "pinned (ts)", count: 9, limit: 8, isPinned: true },
    ]);
    expect(verdictFor({ "src/a.ts": 1 }, "pinned (ts)").under).toStrictEqual([
      { subject: "pinned (ts)", count: 1, limit: 8, isPinned: true },
    ]);
  });

  it("says what is over and what can fall, after the shard's count and minutes", () => {
    const count = countStatic(
      reportOf({ "src/a.ts": statics(4), "src/pinned.ts": statics(1) }),
    );
    if (count === undefined) throw new Error("not a report");

    expect(
      describeVerdict("x (ts)", count, checkBudget("x (ts)", count, BUDGET)),
    ).toStrictEqual([
      "x (ts): 5 static mutants, 5 worker-minutes.",
      "Over budget: src/a.ts has 4 static mutants, over the default of 3. Build module-scope code on call (design 283), never raise a pin.",
      "Under its pin: src/pinned.ts has 1 static mutants; its pin of 4 can fall to that.",
    ]);
    expect(
      describeVerdict("x (ts)", count, {
        over: [{ subject: "src/p.ts", count: 9, limit: 4, isPinned: true }],
        under: [],
      }),
    ).toContain(
      "Over budget: src/p.ts has 9 static mutants, over its pin of 4. Build module-scope code on call (design 283), never raise a pin.",
    );
  });
});

/**
A RuntimeError mutant at `line`, with Stryker's reason.
*/
function crashed(line: number, statusReason = "TypeError: boom"): Mutant {
  return {
    status: "RuntimeError",
    mutatorName: "ConditionalExpression",
    statusReason,
    location: { start: { line, column: 7 } },
  };
}

describe("a report's RuntimeError mutants", () => {
  it("lists each file's, with where each is and the first line of its reason", () => {
    const report = reportOf({
      "src/a.ts": [
        crashed(12, "Test runner crashed.\n    at run (x.js:1)"),
        { status: "Killed" },
        { status: "Timeout" },
      ],
      "src/b.ts": [{ status: "Killed" }],
    });

    expect(countRuntimeErrors(report)).toStrictEqual(
      new Map([
        [
          "src/a.ts",
          [
            {
              where: "src/a.ts:12:7 (ConditionalExpression)",
              reason: "Test runner crashed.",
            },
          ],
        ],
        ["src/b.ts", []],
      ]),
    );
  });

  it("says where it can when the report leaves out the place, the mutator or the reason", () => {
    expect(
      countRuntimeErrors(
        reportOf({ "src/a.ts": [{ status: "RuntimeError" }] }),
      ),
    ).toStrictEqual(
      new Map([
        ["src/a.ts", [{ where: "src/a.ts", reason: "no reason given" }]],
      ]),
    );
    const unexplained = reportOf({ "src/a.ts": [crashed(3, "")] });
    expect(countRuntimeErrors(unexplained)).toStrictEqual(
      new Map([
        [
          "src/a.ts",
          [
            {
              where: "src/a.ts:3:7 (ConditionalExpression)",
              reason: "no reason given",
            },
          ],
        ],
      ]),
    );
  });

  it("refuses what is not a report", () => {
    expect(countRuntimeErrors({ files: [] })).toBeUndefined();
  });

  it("fails a file with one and no pin, and holds a pinned file to its pin", () => {
    const errors = countRuntimeErrors(
      reportOf({
        "src/a.ts": [crashed(1)],
        "src/pinned.ts": [crashed(1), crashed(2)],
        "src/clean.ts": [{ status: "Killed" }],
      }),
    );
    if (errors === undefined) throw new Error("not a report");

    expect(checkRuntimeErrors(errors, BUDGET)).toStrictEqual({
      over: [{ subject: "src/a.ts", count: 1, limit: 0, isPinned: false }],
      under: [],
    });
  });

  it("says a pinned file under its pin can fall, and judges no file the shard does not hold", () => {
    const errors = countRuntimeErrors(
      reportOf({ "src/pinned.ts": [crashed(1)] }),
    );
    if (errors === undefined) throw new Error("not a report");

    expect(checkRuntimeErrors(errors, BUDGET)).toStrictEqual({
      over: [],
      under: [{ subject: "src/pinned.ts", count: 1, limit: 2, isPinned: true }],
    });
    expect(checkRuntimeErrors(new Map(), BUDGET)).toStrictEqual({
      over: [],
      under: [],
    });
  });

  it("prints each over its pin with its mutants' reasons, then each pin that can fall", () => {
    const errors = countRuntimeErrors(
      reportOf({
        "src/a.ts": [crashed(1), crashed(9, "Error: leaked")],
        "src/pinned.ts": [],
      }),
    );
    if (errors === undefined) throw new Error("not a report");

    expect(
      describeRuntimeErrors(errors, checkRuntimeErrors(errors, BUDGET)),
    ).toStrictEqual([
      "RuntimeError: src/a.ts has 2 mutants Stryker could not score, over the default of 0. Make the test that catches each fail inside a test, with an error that prints.",
      "  src/a.ts:1:7 (ConditionalExpression): TypeError: boom",
      "  src/a.ts:9:7 (ConditionalExpression): Error: leaked",
      "Under its pin: src/pinned.ts has 0 RuntimeError mutants; its pin of 2 can fall to that.",
    ]);
    expect(
      describeRuntimeErrors(new Map(), {
        over: [{ subject: "src/p.ts", count: 3, limit: 2, isPinned: true }],
        under: [],
      }),
    ).toStrictEqual([
      "RuntimeError: src/p.ts has 3 mutants Stryker could not score, over its pin of 2. Make the test that catches each fail inside a test, with an error that prints.",
    ]);
  });
});

function runOn(report: unknown) {
  const directory = mkdtempSync(path.join(tmpdir(), "static-budget-"));
  try {
    const file = path.join(directory, "stryker-incremental.json");
    writeFileSync(file, JSON.stringify(report));
    return spawnSync(
      path.resolve("node_modules/.bin/tsx"),
      ["scripts/mutation-shards.ts", "--static-budget", file, "new (ts)"],
      { encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("the CLI the workflow runs after a shard", () => {
  it("passes a shard within the repository's budget and prints its count", () => {
    const run = runOn(reportOf({ "src/new.ts": statics(1) }));

    expect(run.status).toBe(0);
    expect(run.stdout).toBe("new (ts): 1 static mutants, 1 worker-minutes.\n");
  });

  it("fails a shard with a file over the repository's default", () => {
    const run = runOn(reportOf({ "src/new.ts": statics(500) }));

    expect(run.status).toBe(1);
    expect(run.stdout).toContain("Over budget: src/new.ts has 500");
  });

  it("fails a shard with a RuntimeError mutant in a file with no pin, saying why", () => {
    const run = runOn(reportOf({ "src/new.ts": [...statics(1), crashed(4)] }));

    expect(run.status).toBe(1);
    expect(run.stdout).toBe(
      [
        "new (ts): 1 static mutants, 1 worker-minutes.",
        "RuntimeError: src/new.ts has 1 mutants Stryker could not score, over the default of 0. Make the test that catches each fail inside a test, with an error that prints.",
        "  src/new.ts:4:7 (ConditionalExpression): TypeError: boom",
        "",
      ].join("\n"),
    );
  });

  it("refuses a file that is not a report", () => {
    const run = runOn({ files: [] });

    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("is not a report");
  });
});
