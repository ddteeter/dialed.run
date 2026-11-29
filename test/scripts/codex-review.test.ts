import { describe, expect, it } from "vitest";

import {
  budgetSkip,
  FLOORS,
  firstUsage,
  isCliTooOld,
  isRisky,
  isScannedFile,
  MIN_CLI,
  MIN_LINES,
  MODELS,
  modelFor,
  parseArgs,
  reviewPrompt,
  riskReport,
  scanDiff,
  threadIdOf,
} from "../../scripts/review/plan";

function diffOf(path: string, hunk: string, lines: readonly string[]): string {
  return [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    hunk,
    ...lines,
  ].join("\n");
}

describe("scanDiff", () => {
  it("reports an added D1 write with its new line number", () => {
    const diff = diffOf(
      "src/modules/account/data/x.ts",
      "@@ -10,3 +20,4 @@ fn",
      [
        " const a = 1;",
        "-const gone = db.delete(t);",
        "+  await db.insert(t).values(v);",
        " const b = 2;",
      ],
    );
    expect(scanDiff(diff).lines).toEqual([
      {
        file: "src/modules/account/data/x.ts",
        line: 21,
        text: "await db.insert(t).values(v);",
      },
    ]);
  });

  it("counts context lines but not removed ones toward the line number", () => {
    const diff = diffOf("src/lib/sql/y.ts", "@@ -1,4 +1,4 @@", [
      " one",
      "-two",
      "-three",
      " four",
      "+db.batch([a, b]);",
    ]);
    expect(scanDiff(diff).lines.map(({ line }) => line)).toEqual([3]);
  });

  it("starts each hunk at its own line", () => {
    const diff = diffOf("src/modules/ops/z.ts", "@@ -1 +1 @@", [
      "+guarded(db, w, 'x');",
      "@@ -40,2 +50,2 @@",
      " keep",
      "+runGuarded(db, []);",
    ]);
    expect(scanDiff(diff).lines.map(({ line }) => line)).toEqual([1, 51]);
  });

  it.each([
    ".update(",
    ".delete(",
    "onConflictDoNothing()",
    "oweOutbox(debt)",
    "outboxInsert(db, d)",
    "countLimit(db)",
    "claimFreshEmailLink(db)",
    "z.object({})",
    "schema.parse(x)",
    "schema.safeParse(x)",
    "createServerFn({ method: 'POST' })",
  ])("matches an added %s", (text) => {
    const diff = diffOf("src/modules/a.ts", "@@ -1 +1 @@", [`+${text}`]);
    expect(scanDiff(diff).lines).toHaveLength(1);
  });

  it.each([
    "const claims = [];",
    "reclaim(x)",
    "notguarded(x)",
    "// the ui shows the count",
  ])("leaves an added %s alone", (text) => {
    const diff = diffOf("src/modules/a.ts", "@@ -1 +1 @@", [`+${text}`]);
    expect(scanDiff(diff).lines).toEqual([]);
  });

  it("ignores a removed risky line", () => {
    const diff = diffOf("src/modules/a.ts", "@@ -1 +1 @@", ["-db.batch([a]);"]);
    expect(scanDiff(diff).lines).toEqual([]);
  });

  it("ignores a file deleted outright", () => {
    const diff = [
      "diff --git a/src/modules/a.ts b/src/modules/a.ts",
      "deleted file mode 100644",
      "--- a/src/modules/a.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-db.batch([a]);",
    ].join("\n");
    expect(scanDiff(diff).lines).toEqual([]);
  });

  it("finds nothing in a pure rename", () => {
    const diff = [
      "diff --git a/src/modules/a.ts b/src/modules/b/a.ts",
      "similarity index 100%",
      "rename from src/modules/a.ts",
      "rename to src/modules/b/a.ts",
    ].join("\n");
    expect(scanDiff(diff).lines).toEqual([]);
  });

  it("does not carry one file's lines into the next file's header", () => {
    const diff = [
      diffOf("src/routes/x.tsx", "@@ -1 +1 @@", ["+db.batch([a]);"]),
      diffOf("src/modules/a.ts", "@@ -1 +1 @@", ["+const ok = 1;"]),
    ].join("\n");
    expect(scanDiff(diff).lines).toEqual([]);
  });
});

describe("isScannedFile", () => {
  it.each([
    ["src/modules/account/data/x.ts", true],
    ["src/lib/sql/batch-guard.ts", true],
    ["src/ui/Button.tsx", true],
    ["src/routes/account/x.tsx", false],
    ["src/modules/a.test.ts", false],
    ["src/ui/Button.stories.tsx", false],
    ["src/styles.css", false],
    ["test/scripts/x.ts", false],
    ["scripts/review/plan.ts", false],
  ])("%s → %s", (path, expected) => {
    expect(isScannedFile(path)).toBe(expected);
  });
});

function linesOf(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    file: "src/modules/a.ts",
    line: index + 1,
    text: "db.batch([a]);",
  }));
}

describe("isRisky", () => {
  it("pins the threshold at 20 risky lines", () => {
    expect(MIN_LINES).toBe(20);
  });

  it("is not risky at 19 lines", () => {
    expect(isRisky({ lines: linesOf(19) })).toBe(false);
  });

  it("is risky at 20 lines", () => {
    expect(isRisky({ lines: linesOf(20) })).toBe(true);
  });
});

describe("riskReport", () => {
  it("says no review is needed below the threshold, and lists the lines", () => {
    expect(riskReport({ lines: linesOf(1) })).toBe(
      [
        "not risky (1 risky lines, threshold 20): no review unless the coordinator flags it",
        "  src/modules/a.ts:1  db.batch([a]);",
      ].join("\n"),
    );
  });

  it("says a review is required at the threshold", () => {
    expect(riskReport({ lines: linesOf(20) }).split("\n", 1)[0]).toBe(
      "risky (20 risky lines, threshold 20): a second-model review is required",
    );
  });
});

describe("parseArgs and modelFor", () => {
  it("defaults to a review by the ordinary model", () => {
    const options = parseArgs([]);
    expect(options).toEqual({ check: false, flagged: false });
    expect(modelFor(options)).toBe(MODELS.ordinary);
  });

  it("gives a flagged PR the flagged model", () => {
    expect(modelFor(parseArgs(["--astra"]))).toBe(MODELS.flagged);
  });

  it("reads --check", () => {
    expect(parseArgs(["--check"])).toEqual({ check: true, flagged: false });
  });

  it("refuses an argument it doesn't know", () => {
    expect(() => parseArgs(["--sol"])).toThrow("unknown argument: --sol");
  });

  it("pins the owner's two models", () => {
    expect(MODELS).toEqual({
      ordinary: "gpt-6.2-sol",
      flagged: "gpt-6.2-astra",
    });
  });
});

describe("isCliTooOld", () => {
  it("pins the minimum at 0.172.0", () => {
    expect(MIN_CLI).toEqual([0, 172, 0]);
  });

  it.each([
    ["codex-cli 0.172.0", false],
    ["codex-cli 0.172.1", false],
    ["codex-cli 0.173.0", false],
    ["codex-cli 1.0.0", false],
    ["codex-cli 0.171.9", true],
    ["codex-cli 0.154.0", true],
    ["codex-cli 0.9.400", true],
    ["no version here", true],
  ])("%s → too old: %s", (text, expected) => {
    expect(isCliTooOld(text)).toBe(expected);
  });
});

describe("threadIdOf", () => {
  it("reads the thread id from the thread's start", () => {
    expect(threadIdOf('{"type":"thread.started","thread_id":"01a2-b"}')).toBe(
      "01a2-b",
    );
  });

  it.each([
    '{"type":"turn.started"}',
    '{"type":"thread.started","thread_id":""}',
    '{"type":"thread.started"}',
    "not json",
  ])("finds none in %s", (line) => {
    expect(threadIdOf(line)).toBeUndefined();
  });
});

function reading(window: number, weekly: number): string {
  return JSON.stringify({
    type: "event_msg",
    payload: {
      type: "token_count",
      rate_limits: {
        primary: { used_percent: window, window_minutes: 300 },
        secondary: { used_percent: weekly, window_minutes: 10_080 },
      },
    },
  });
}

describe("firstUsage", () => {
  it("takes the first reading, not a later one", () => {
    const rollout = [
      '{"type":"session_meta","payload":{}}',
      "half a line {",
      reading(31, 7),
      reading(39, 8),
    ].join("\n");
    expect(firstUsage(rollout)).toEqual({ window: 31, weekly: 7 });
  });

  it("finds none before Codex has written one", () => {
    expect(
      firstUsage('{"type":"session_meta","payload":{}}\n'),
    ).toBeUndefined();
  });
});

describe("budgetSkip", () => {
  it("pins the floors at 60% of the week and 70% of the window", () => {
    expect(FLOORS).toEqual({ weekly: 60, window: 70 });
  });

  it("lets a review run below both floors", () => {
    expect(budgetSkip({ weekly: 59.9, window: 69.9 })).toBeUndefined();
  });

  it("skips at the weekly floor", () => {
    expect(budgetSkip({ weekly: 60, window: 10 })).toBe(
      "skipped: budget (week 60% / window 10%)",
    );
  });

  it("skips at the window floor", () => {
    expect(budgetSkip({ weekly: 15, window: 70 })).toBe(
      "skipped: budget (week 15% / window 70%)",
    );
  });
});

describe("reviewPrompt", () => {
  it("names the range, then the instructions", () => {
    expect(reviewPrompt("abc123", "\nReview it.\n\n")).toBe(
      [
        "The change under review is `git diff abc123...HEAD` in this repository. Run `git diff --stat abc123...HEAD` first, then read the diff and the code around what it touches.",
        "",
        "Review it.",
        "",
      ].join("\n"),
    );
  });
});
