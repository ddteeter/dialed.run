/**
 * The decisions of `npm run review:codex` (docs/proposals/
 * 2026-11-28-second-model-review.md): whether a branch is risky, which
 * model reviews it, whether the seat's usage leaves room, and the prompt.
 * Pure, so `test/scripts/codex-review.test.ts` can pin each one;
 * `./codex.ts` is the glue that runs git and Codex.
 */
import { z } from "zod";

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
}

/**
 * The command line: `--check` scans and runs nothing; `--astra` is a
 * coordinator-flagged PR, reviewed by the flagged model whatever the scan
 * says.
 */
export function parseArgs(argv: readonly string[]): Options {
  for (const arg of argv) {
    if (arg !== "--check" && arg !== "--astra") {
      throw new Error(`unknown argument: ${arg} (expected --check or --astra)`);
    }
  }
  return { check: argv.includes("--check"), flagged: argv.includes("--astra") };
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
  const parsed = threadStarted.safeParse(parseJson(line));
  return parsed.success ? parsed.data.thread_id : undefined;
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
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
    const parsed = usageEvent.safeParse(parseJson(line));
    if (parsed.success) {
      const { primary, secondary } = parsed.data.payload.rate_limits;
      return { window: primary.used_percent, weekly: secondary.used_percent };
    }
  }
  return undefined;
}

/**
 * The line a lane copies into its PR's "Second-model review" section when
 * the seat is past a floor, or `undefined` while the review may run.
 */
export function budgetSkip(usage: Usage): string | undefined {
  return usage.weekly >= FLOORS.weekly || usage.window >= FLOORS.window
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
