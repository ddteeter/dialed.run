/**
 * The decisions of `npm run review:codex` (docs/proposals/
 * 2026-11-28-second-model-review.md): whether a branch is risky, which
 * model reviews it, whether the seat's usage leaves room, and the prompt.
 * Pure, so `test/scripts/codex-review.test.ts` can pin each one;
 * `./codex.ts` is the glue that runs git and Codex, and `./antigravity.ts`
 * the glue for the tool that reviews when Codex is out of budget.
 */
import { z } from "zod";

import { READERS } from "./tool-policy";

/**
 * The model for an ordinary risky PR, and for one its coordinator flags
 * (owner, 2026-11-28).
 */
export const MODELS = {
  ordinary: "gpt-6.2-sol",
  flagged: "gpt-6.2-astra",
} as const;

/**
 * Production monitoring comes first on the seat: a review is skipped when
 * the week or the 5-hour window is already this far used, in percent.
 * The owner moves these once monitoring's usage is known.
 */
export const FLOORS = { weekly: 60, window: 70 } as const;

/**
 * The oldest CLI the server offers the 6.2 models to. 0.154 was refused
 * them with "not supported when using Codex with a ChatGPT account".
 */
export const MIN_CLI: readonly [number, number, number] = [0, 172, 0];

/**
 * The added lines that make a PR risky: a D1 write, a batch or guard, the
 * outbox or a limit, a trust boundary, or a server function.
 */
const RISKY_LINE =
  /\.(?:insert|update|delete)\(|onConflict|db\.batch\(|\bguarded\(|runGuarded|oweOutbox|outboxInsert|countLimit|\bclaim[A-Z]|z\.object|\.parse\(|safeParse|createServerFn/u;

/**
 * How many risky lines a PR must add to need a review on its own (owner,
 * 2026-11-28). In the week to 2026-11-28, 4 of 110 merged PRs had 20 or
 * more, among them both pilot PRs with a bug found after merge. A smaller
 * PR is reviewed when its coordinator flags it.
 */
export const MIN_LINES = 20;

/**
 * Shipped code whose added lines are read: under `src/`, outside tests,
 * stories, styles and the routes, which are glue.
 */
export function isScannedFile(path: string): boolean {
  return (
    path.startsWith("src/") &&
    !path.startsWith("src/routes/") &&
    !/\.(?:test|stories)\.[jt]sx?$/u.test(path) &&
    !path.endsWith(".css")
  );
}

export interface RiskyLine {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

export interface RiskScan {
  readonly lines: readonly RiskyLine[];
}

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/u;
const NEW_FILE = /^\+\+\+ (?:b\/(.+)|\/dev\/null)$/u;

interface Cursor {
  file: string | undefined;
  next: number;
}

function scanLine(raw: string, cursor: Cursor, found: RiskyLine[]): void {
  if (raw.startsWith("diff --git ")) {
    cursor.file = undefined;
    return;
  }
  const target = NEW_FILE.exec(raw);
  if (target !== null) {
    cursor.file = target[1];
    return;
  }
  const hunk = HUNK.exec(raw);
  if (hunk !== null) {
    cursor.next = Number(hunk[1]);
    return;
  }
  if (cursor.file === undefined || raw.startsWith("-")) return;
  if (raw.startsWith("+")) {
    const text = raw.slice(1);
    if (isScannedFile(cursor.file) && RISKY_LINE.test(text)) {
      found.push({ file: cursor.file, line: cursor.next, text: text.trim() });
    }
  }
  cursor.next += 1;
}

/**
 * The risky lines a unified diff (`git diff -M`) adds. A rename with no
 * edits has no hunks, so a move adds nothing.
 */
export function scanDiff(diff: string): RiskScan {
  const lines: RiskyLine[] = [];
  const cursor: Cursor = { file: undefined, next: 0 };
  for (const raw of diff.split("\n")) scanLine(raw, cursor, lines);
  return { lines };
}

export function isRisky(scan: RiskScan): boolean {
  return scan.lines.length >= MIN_LINES;
}

/**
 * What `--check` prints: the verdict with the count, then each risky line.
 */
export function riskReport(scan: RiskScan): string {
  const count = `${String(scan.lines.length)} risky lines, threshold ${String(MIN_LINES)}`;
  return [
    isRisky(scan)
      ? `risky (${count}): a second-model review is required`
      : `not risky (${count}): no review unless the coordinator flags it`,
    ...scan.lines.map(
      ({ file, line, text }) => `  ${file}:${String(line)}  ${text}`,
    ),
  ].join("\n");
}

export interface Options {
  readonly check: boolean;
  readonly flagged: boolean;
  readonly mayFallBack: boolean;
}

/**
 * Whether Antigravity may review a flagged PR without `--allow-antigravity`.
 * A flagged PR can be a security fix that isn't deployed yet, and this
 * would send its diff to Google. The owner's call.
 */
export const CAN_FLAGGED_FALL_BACK = false;

const ARGUMENTS = ["--check", "--astra", "--allow-antigravity"];

/**
 * The command line: `--check` scans and runs nothing; `--astra` is a
 * coordinator-flagged PR, reviewed by the flagged model whatever the scan
 * says; `--allow-antigravity` lets Antigravity review a flagged PR.
 */
export function parseArgs(argv: readonly string[]): Options {
  for (const arg of argv) {
    if (!ARGUMENTS.includes(arg)) {
      throw new Error(
        `unknown argument: ${arg} (expected ${ARGUMENTS.join(", ")})`,
      );
    }
  }
  const isFlagged = argv.includes("--astra");
  return {
    check: argv.includes("--check"),
    flagged: isFlagged,
    mayFallBack:
      !isFlagged ||
      CAN_FLAGGED_FALL_BACK ||
      argv.includes("--allow-antigravity"),
  };
}

export function modelFor(options: Options): string {
  return options.flagged ? MODELS.flagged : MODELS.ordinary;
}

/**
 * Whether `codex --version`'s output names a CLI older than `MIN_CLI`.
 * Output it can't read counts as too old.
 */
export function isCliTooOld(versionText: string): boolean {
  const match = /\b(\d{1,6})\.(\d{1,6})\.(\d{1,6})\b/u.exec(versionText);
  if (match === null) return true;
  const have = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (const [index, need] of MIN_CLI.entries()) {
    const part = have[index] ?? 0;
    if (part !== need) return part < need;
  }
  return false;
}

const threadStarted = z.object({
  type: z.literal("thread.started"),
  thread_id: z.string().min(1),
});

/**
 * The thread id from a line of `codex exec --json`, when the line is the
 * thread's start. The session's rollout file is named for it.
 */
export function threadIdOf(line: string): string | undefined {
  return parseAs(threadStarted, line)?.thread_id;
}

/**
 * JSON text read through a schema, or `undefined` when it isn't JSON or
 * doesn't match.
 */
function parseAs<T>(schema: z.ZodType<T>, text: string): T | undefined {
  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

const usedPercent = z.object({ used_percent: z.number() });

const rateLimits = z.object({ primary: usedPercent, secondary: usedPercent });

const usageEvent = z.object({
  payload: z.object({ rate_limits: rateLimits }),
});

/**
 * The seat's usage, in percent: `window` is the 5-hour window, `weekly`
 * the week.
 */
export interface Usage {
  readonly window: number;
  readonly weekly: number;
}

/**
 * The first usage reading in a session's rollout file. Codex writes one
 * on the first turn, before any tool runs.
 */
export function firstUsage(rollout: string): Usage | undefined {
  for (const line of rollout.split("\n")) {
    const event = parseAs(usageEvent, line);
    if (event !== undefined) {
      const { primary, secondary } = event.payload.rate_limits;
      return { window: primary.used_percent, weekly: secondary.used_percent };
    }
  }
  return undefined;
}

const codexFailure = z.object({ type: z.enum(["error", "turn.failed"]) });

/**
 * Whether a line of `codex exec --json` says the seat has nothing left.
 * Codex can then end before it writes a usage reading.
 */
export function isOutOfUsage(line: string): boolean {
  return (
    line.includes("hit your usage limit") &&
    parseAs(codexFailure, line) !== undefined
  );
}

/**
 * The line a lane copies into its PR's "Second-model review" section when
 * the seat is past a floor, or `undefined` while the review may run.
 */
export function budgetSkip(
  usage: Usage,
  floors: Usage = FLOORS,
): string | undefined {
  return usage.weekly >= floors.weekly || usage.window >= floors.window
    ? `skipped: budget (week ${String(usage.weekly)}% / window ${String(usage.window)}%)`
    : undefined;
}

/**
 * The prompt: the range under review, then the committed instructions.
 */
export function reviewPrompt(base: string, instructions: string): string {
  return [
    `The change under review is \`git diff ${base}...HEAD\` in this repository. Run \`git diff --stat ${base}...HEAD\` first, then read the diff and the code around what it touches.`,
    "",
    instructions.trim(),
    "",
  ].join("\n");
}

/**
 * Antigravity's models, used when the Codex seat is past a floor (design
 * 427): Gemini 4 Neon, thinking harder on a flagged PR.
 */
export const FALLBACK_MODELS = {
  ordinary: "gemini-4-neon-high",
  flagged: "gemini-4-neon-xhigh",
} as const;

export function fallbackModelFor(options: Options): string {
  return options.flagged ? FALLBACK_MODELS.flagged : FALLBACK_MODELS.ordinary;
}

/**
 * Antigravity's own floors, in percent used, as Codex's are. Nothing else
 * runs on that plan. A 900-line diff used 5% of the week and 13% of the
 * window.
 */
export const FALLBACK_FLOORS = { weekly: 90, window: 80 } as const;

const quotaBucket = z.object({
  id: z.string(),
  remaining_fraction: z.number(),
});
const quotaGroup = z.object({ buckets: z.array(quotaBucket) });
const quotaData = z.object({ groups: z.array(quotaGroup) });
const quotaReport = z.object({ command: z.object({ data: quotaData }) });

/**
 * Antigravity's Gemini usage from `agy usage --json`, which reports what is
 * left, or `undefined` when either bucket is missing.
 */
export function fallbackUsage(text: string): Usage | undefined {
  const left = new Map(
    parseAs(quotaReport, text)
      ?.command.data.groups.flatMap((group) => group.buckets)
      .map((bucket) => [bucket.id, bucket.remaining_fraction]),
  );
  const weekly = left.get("gemini-weekly");
  const window = left.get("gemini-5h");
  return weekly === undefined || window === undefined
    ? undefined
    : { weekly: percentUsed(weekly), window: percentUsed(window) };
}

function percentUsed(remainingFraction: number): number {
  return 100 - Math.floor(remainingFraction * 100);
}

/**
The last line of a finished answer: agy reports an unfinished one as a success.
*/
export const DONE = "REVIEW COMPLETE";
/**
The same line as a model may dress it: in bold, in backticks, with a full stop.
*/
const CLOSING_LINE = new RegExp(String.raw`^[*\x60]*${DONE}[*\x60.]*$`);

/**
Where the diff is, in the reviewer's worktree.
*/
export const DIFF_FILE = "change-under-review.diff";

/**
The prompt for a reviewer that may only read and search files.
*/
export function fallbackPrompt(instructions: string): string {
  return [
    `The change under review is the diff in \`${DIFF_FILE}\`, and this working tree is the code with the change applied. Read the whole diff first, then the code around what it touches.`,
    "",
    `You can read files, and search with these commands only: ${READERS.join(", ")}. Give paths relative to this folder and put search patterns and globs in single quotes. Pipes work; changing folder, redirects, substitutions and every other command are refused. If a call is refused, find another way and go on.`,
    "",
    instructions.trim(),
    "",
    `This is a review, not a coding task: don't write a plan and don't ask questions. Give the findings as your answer, and end it with this line, by itself:`,
    "",
    DONE,
    "",
  ].join("\n");
}

/**
agy's own permission rules, under the hook: read this worktree, nothing else.
*/
export function fallbackSettings(root: string): string {
  return JSON.stringify({
    permissions: {
      allow: [
        `read_file(${root})`,
        ...READERS.map((reader) => `command(${reader})`),
      ],
      deny: ["write_file(*)", "mcp(*)", "read_url(*)", "execute_url(*)"],
    },
  });
}

const deniedAction = z.object({ action: z.string() });
const agyAnswer = z.object({
  status: z.string(),
  response: z.string(),
  denied_actions: z.array(deniedAction).default([]),
});

export type Answer =
  | { readonly findings: string }
  | { readonly failure: string; readonly unfinished?: string };

/**
The findings in agy's JSON answer, or why there are none to trust.
*/
export function answerOf(text: string): Answer {
  const parsed = parseAs(agyAnswer, text);
  if (parsed === undefined) return { failure: "its answer could not be read" };
  const { status, response, denied_actions: denied } = parsed;
  const answer = response.trim();
  const unfinished = answer === "" ? {} : { unfinished: `${answer}\n` };
  if (status !== "SUCCESS") {
    return { failure: `it ended with ${status}`, ...unfinished };
  }
  const lines = answer.split("\n");
  if (CLOSING_LINE.test((lines.at(-1) ?? "").trim())) {
    const findings = lines.slice(0, -1).join("\n").trim();
    return findings === ""
      ? { failure: "its answer was empty" }
      : { findings: `${findings}\n` };
  }
  return {
    failure:
      denied.length > 0
        ? `it stopped at a refused call (${denied.map(({ action }) => action).join(", ")})`
        : "it stopped before the end",
    ...unfinished,
  };
}
