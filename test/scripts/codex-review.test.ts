import { describe, expect, it } from "vitest";

import {
  answerOf,
  budgetSkip,
  DIFF_FILE,
  DONE,
  FALLBACK_FLOORS,
  FALLBACK_MODELS,
  CAN_FLAGGED_FALL_BACK,
  FLOORS,
  fallbackModelFor,
  fallbackPrompt,
  fallbackSettings,
  fallbackUsage,
  firstUsage,
  isCliTooOld,
  isOutOfUsage,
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
import { decisionOn, READERS } from "../../scripts/review/tool-policy";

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
    expect(options).toEqual({
      check: false,
      flagged: false,
      mayFallBack: true,
    });
    expect(modelFor(options)).toBe(MODELS.ordinary);
  });

  it("gives a flagged PR the flagged model", () => {
    expect(modelFor(parseArgs(["--astra"]))).toBe(MODELS.flagged);
  });

  it("reads --check", () => {
    expect(parseArgs(["--check"]).check).toBe(true);
  });

  it("keeps a flagged PR from Antigravity unless told otherwise", () => {
    expect(CAN_FLAGGED_FALL_BACK).toBe(false);
    expect(parseArgs(["--astra"]).mayFallBack).toBe(false);
    expect(parseArgs(["--astra", "--allow-antigravity"])).toEqual({
      check: false,
      flagged: true,
      mayFallBack: true,
    });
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

describe("isOutOfUsage", () => {
  const limit = "You've hit your usage limit. Try again later.";

  it.each([
    { type: "error", message: limit },
    { type: "turn.failed", error: { message: limit } },
  ])("knows the limit in %o", (event) => {
    expect(isOutOfUsage(JSON.stringify(event))).toBe(true);
  });

  it.each([
    JSON.stringify({ type: "item.completed", item: { text: limit } }),
    JSON.stringify({ type: "error", message: "stream disconnected" }),
    limit,
  ])("is not fooled by %s", (line) => {
    expect(isOutOfUsage(line)).toBe(false);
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

describe("fallbackModelFor", () => {
  it("pins the owner's model, thinking harder on a flagged PR", () => {
    expect(FALLBACK_MODELS).toEqual({
      ordinary: "gemini-4-neon-high",
      flagged: "gemini-4-neon-xhigh",
    });
    expect(fallbackModelFor(parseArgs([]))).toBe(FALLBACK_MODELS.ordinary);
    expect(fallbackModelFor(parseArgs(["--astra"]))).toBe(
      FALLBACK_MODELS.flagged,
    );
  });
});

function quota(buckets: Readonly<Record<string, number>>): string {
  const rows = Object.entries(buckets).map(([id, remaining_fraction]) => ({
    id,
    remaining_fraction,
  }));
  return JSON.stringify({
    status: "SUCCESS",
    command: { name: "usage", data: { groups: [{ buckets: rows }] } },
  });
}

describe("fallbackUsage", () => {
  it("turns what is left of the Gemini buckets into percent used, rounded up", () => {
    const text = quota({
      "3p-weekly": 1,
      "3p-5h": 1,
      "gemini-weekly": 0.9623,
      "gemini-5h": 0.209,
    });
    expect(fallbackUsage(text)).toEqual({ weekly: 4, window: 80 });
  });

  it.each([
    quota({ "gemini-weekly": 1 }),
    quota({ "gemini-5h": 1 }),
    '{"status":"ERROR"}',
    "not json",
  ])("finds none in %s", (text) => {
    expect(fallbackUsage(text)).toBeUndefined();
  });

  it("is held to floors of its own: 90% of the week and 80% of the window", () => {
    expect(FALLBACK_FLOORS).toEqual({ weekly: 90, window: 80 });
    expect(
      budgetSkip({ weekly: 89, window: 79 }, FALLBACK_FLOORS),
    ).toBeUndefined();
    expect(budgetSkip({ weekly: 90, window: 0 }, FALLBACK_FLOORS)).toBe(
      "skipped: budget (week 90% / window 0%)",
    );
    expect(budgetSkip({ weekly: 0, window: 80 }, FALLBACK_FLOORS)).toBe(
      "skipped: budget (week 0% / window 80%)",
    );
  });
});

describe("fallbackPrompt", () => {
  it("points at the diff file, lists the commands and asks for the last line", () => {
    const prompt = fallbackPrompt("\nReview it.\n\n");
    expect(prompt).toContain(`the diff in \`${DIFF_FILE}\``);
    expect(prompt).toContain(READERS.join(", "));
    expect(prompt).toContain("\n\nReview it.\n\n");
    expect(prompt.trimEnd().endsWith(`by itself:\n\n${DONE}`)).toBe(true);
  });
});

describe("fallbackSettings", () => {
  it("allows reading the worktree and denies writing, MCP and the web", () => {
    expect(JSON.parse(fallbackSettings("/t/tree"))).toEqual({
      permissions: {
        allow: [
          "read_file(/t/tree)",
          ...READERS.map((reader) => `command(${reader})`),
        ],
        deny: ["write_file(*)", "mcp(*)", "read_url(*)", "execute_url(*)"],
      },
    });
  });
});

describe("answerOf", () => {
  const answer = (response: string, more: object = {}) =>
    JSON.stringify({ status: "SUCCESS", response, ...more });

  it("gives the findings without the closing line", () => {
    expect(answerOf(answer(`P1 a.ts:3 wrong\n\n${DONE}\n`))).toEqual({
      findings: "P1 a.ts:3 wrong\n",
    });
  });

  it.each([
    `${DONE}.`,
    `**${DONE}**`,
    `**${DONE}.**`,
    `\`${DONE}\``,
    `  ${DONE}`,
  ])("takes %s as the closing line too", (line) => {
    expect(answerOf(answer(`P1 a.ts:3 wrong\n\n${line}`))).toEqual({
      findings: "P1 a.ts:3 wrong\n",
    });
  });

  it.each([
    `I can't say ${DONE} yet, because`,
    `I can't say ${DONE}`,
    `${DONE} is what I would say`,
    `P1 a.ts:3 wrong\n${DONE}\nOne more file to read`,
  ])("keeps %s as unfinished", (text) => {
    expect(answerOf(answer(text))).toEqual({
      failure: "it stopped before the end",
      unfinished: `${text}\n`,
    });
  });

  it("keeps a finished review that had a call refused on the way", () => {
    const text = answer(`None.\n${DONE}`, {
      denied_actions: [{ action: "command" }],
    });
    expect(answerOf(text)).toEqual({ findings: "None.\n" });
  });

  it.each([
    ["not json", { failure: "its answer could not be read" }],
    [
      JSON.stringify({ status: "ERROR", response: DONE }),
      { failure: "it ended with ERROR", unfinished: `${DONE}\n` },
    ],
    [answer(DONE), { failure: "its answer was empty" }],
    [
      answer("I will start by reading"),
      {
        failure: "it stopped before the end",
        unfinished: "I will start by reading\n",
      },
    ],
    [
      answer("", { denied_actions: [{ action: "command" }] }),
      { failure: "it stopped at a refused call (command)" },
    ],
  ])("never passes off %s as a review", (text, failed) => {
    expect(answerOf(text)).toEqual(failed);
  });
});

describe("decisionOn", () => {
  const root = "/t/tree";
  const decide = (name: string, args: object) =>
    decisionOn(root, JSON.stringify({ toolCall: { name, args } }));
  const shell = (CommandLine: string) => decide("run_command", { CommandLine });

  it.each([
    ["grep -rn 'db.batch' src", "grep '-rn' 'db.batch' 'src' </dev/null"],
    [
      "grep -rnE 'a|b$' src | head -20",
      "grep '-rnE' 'a|b$' 'src' </dev/null | head '-20'",
    ],
    [
      String.raw`grep "db\.x(" src 2>/dev/null`,
      String.raw`grep 'db\.x(' 'src' </dev/null 2>/dev/null`,
    ],
    [String.raw`grep "a\"b\$c$" src`, `grep 'a"b$c$' 'src' </dev/null`],
    [`grep "don't" src`, `grep 'don'"'"'t' 'src' </dev/null`],
    [
      "grep -rn --include '*.ts' claim src && wc -l src/a.ts",
      "grep '-rn' '--include' '*.ts' 'claim' 'src' </dev/null && wc '-l' 'src/a.ts' </dev/null",
    ],
    ["ls -la; cat a.md", "ls '-la' </dev/null ; cat 'a.md' </dev/null"],
    [
      "ls 2>&1|head\nwc -l a",
      "ls </dev/null 2>&1 | head ; wc '-l' 'a' </dev/null",
    ],
    ["cat 2>/dev/null a", "cat 'a' </dev/null 2>/dev/null"],
    ["cat a'b'\"c\"d", "cat 'abcd' </dev/null"],
    ["cat 'a # b' '*'", "cat 'a # b' '*' </dev/null"],
    ["cat || cat", "cat </dev/null || cat </dev/null"],
    ["cat /t/tree/src/a.ts", "cat '/t/tree/src/a.ts' </dev/null"],
  ])("runs %s with every word in quotes", (line, CommandLine) => {
    expect(shell(line)).toEqual({
      decision: "allow",
      overwrite: { CommandLine },
    });
  });

  it.each([
    ["another program", "touch a"],
    ["git", "git log"],
    ["ripgrep, whose options run programs", "rg x src"],
    ["nothing", ""],
    ["a property every object has", "constructor"],
    ["a redirect", "grep x src > out.txt"],
    ["an appending redirect", "grep x src >> out.txt"],
    ["a pipe into a writer", "grep x src | tee out.txt"],
    ["a second command", "grep x src; rm -rf src"],
    ["a second command after &&", "grep x src && rm -rf src"],
    ["a second line", "grep x src\nrm -rf src"],
    ["a second line that starts with a redirect", "ls\n2>/dev/null sh -c 'x'"],
    ["the same with the other redirect", "ls\n2>&1 sh -c 'x'"],
    ["a background job", "grep x src & rm -rf src"],
    ["a trailing separator", "ls ;"],
    ["a substitution", "cat $(touch a)"],
    ["backticks", "cat `touch a`"],
    ["a substitution in quotes", 'cat "$(touch a)"'],
    ["a variable in quotes", 'cat "$HOME/x"'],
    ["a process substitution", "cat <(touch a)"],
    ["an escape", String.raw`cat \/etc/passwd`],
    ["a joined line", 'cat "\\\n/etc/passwd"'],
    ["an assignment", "FOO=1 grep x src"],
    ["a comment that hides a line break", "cat a # don't\ntouch b # don't"],
    ["a comment that hides one in double quotes", 'cat a #"\ntouch b\n#"'],
    ["a glob", "cat .?/outside.txt"],
    ["another glob", "grep hi */*"],
    ["a glob set", "cat .[.]/outside.txt"],
    ["braces", "cat {a,../b}"],
    ["a no-break space after a redirect", "ls 2>&1\u{A0}b"],
    ["a carriage return", "ls 2>&1\r\nls"],
    ["a NUL", "cat .\0./outside.txt"],
    ["find -exec", "find . -exec touch a"],
    ["find -delete", "find . '-delete'"],
    ["find -fprint", "find . -fprint a"],
    ["tail that never ends", "tail -5f a"],
    ["the same with a plus", "tail +5f a"],
    ["wc's output library", "wc --libxo=x a"],
    ["an absolute path", "cat /etc/passwd"],
    ["the root", "ls /"],
    ["the home folder", "cat ~/x"],
    ["the parent", "cat ../a"],
    ["a path through the parent", "cat src/../../a"],
    ["the parent of the worktree", "cat /t/tree/../a"],
    ["a folder beside the worktree", "cat /t/tree-2/a"],
    ["a path in joined quotes", "cat '/etc'/passwd"],
    ["a long option's path", "grep --file=/etc/passwd x"],
    ["a short option's path", "grep -f/etc/passwd x"],
    ["a short option's parent path", "grep -nf../a x"],
    ["a short option's path after =", "grep -f=/etc/passwd x"],
    ["a short option's path after a dot", "grep -.f/etc/passwd x"],
    ["find's parent path", "find -f.. -- -maxdepth 1"],
  ])("refuses %s", (_, line) => {
    expect(shell(line).decision).toBe("deny");
  });

  it("leaves nothing for zsh to expand in a word that starts with =", () => {
    expect(shell("cat =wc")).toEqual({
      decision: "allow",
      overwrite: { CommandLine: "cat '=wc' </dev/null" },
    });
  });

  it("refuses an argument it doesn't know, such as another folder", () => {
    for (const extra of [{ Cwd: "/t" }, { commandLine: "touch a" }]) {
      const args = { CommandLine: "ls", ...extra };
      expect(decide("run_command", args).decision).toBe("deny");
    }
  });

  it("lets the file tool read inside the worktree", () => {
    const args = { Path: "/t/tree/a.ts", StartLine: 1, EndLine: 9 };
    expect(decide("read_file", args)).toEqual({ decision: "allow" });
  });

  it.each([
    "/etc/passwd",
    "/t/tree-2/a",
    "/t/tree/../a",
    "file:///etc/passwd",
    " /etc/passwd",
    "~/x",
    "a.ts",
    "/t/tree/%2e%2e/a",
    String.raw`/t/tree/..\a`,
    "/t/tree/a\n",
  ])("refuses the file tool %j", (Path) => {
    expect(decide("read_file", { Path }).decision).toBe("deny");
  });

  it.each(["write_file", "search_web", "invoke_subagent", "run_workflow"])(
    "refuses the tool %s",
    (name) => {
      expect(decide(name, {}).decision).toBe("deny");
    },
  );

  it.each(["not json", "{}", ""])("refuses unreadable input %j", (input) => {
    expect(decisionOn(root, input).decision).toBe("deny");
  });

  it("refuses everything without a worktree", () => {
    const call = { name: "read_file", args: { Path: "/a" } };
    const input = JSON.stringify({ toolCall: call });
    expect(decisionOn("", input).decision).toBe("deny");
  });
});
