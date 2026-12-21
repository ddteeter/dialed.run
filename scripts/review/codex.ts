/**
 * `npm run review:codex [-- --check | --astra]`: the second-model review
 * of the branch against `origin/main` (docs/proposals/
 * 2026-11-28-second-model-review.md). Every decision is in `./plan.ts`;
 * this runs git and Codex.
 *
 * It prints one last line for the PR's "Second-model review" section:
 * `review: <file>`, `skipped: budget (…)` or `not risky: …`. The findings
 * go to a file under the OS temp folder, never the repo: on a D-204 fix
 * they describe the gap.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

import {
  budgetSkip,
  firstUsage,
  isCliTooOld,
  isRisky,
  modelFor,
  parseArgs,
  reviewPrompt,
  riskReport,
  scanDiff,
  threadIdOf,
  type Usage,
} from "./plan";

const POLL_MS = 2000;

/**
 * The Codex CLI: where `codex update` installs it, or `CODEX_BIN`.
 */
const CODEX = process.env.CODEX_BIN ?? path.join(homedir(), ".local/bin/codex");

function run(command: string, args: readonly string[]): string {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
}

function sessionsDir(): string {
  return path.join(
    process.env.CODEX_HOME ?? path.join(homedir(), ".codex"),
    "sessions",
  );
}

/**
 * The usage Codex recorded on the thread's first turn, once its rollout
 * file has it.
 */
function usageOf(threadId: string): Usage | undefined {
  const suffix = `-${threadId}.jsonl`;
  const dir = sessionsDir();
  if (!existsSync(dir)) return undefined;
  const file = readdirSync(dir, { recursive: true, encoding: "utf8" }).find(
    (entry) => entry.endsWith(suffix),
  );
  return file === undefined
    ? undefined
    : firstUsage(readFileSync(path.join(dir, file), "utf8"));
}

interface Outcome {
  readonly code: number | null;
  readonly usage: Usage | undefined;
  readonly skip: string | undefined;
}

/**
 * Runs the review, stopping it at its first usage reading when the seat
 * is past a floor.
 */
function review(root: string, model: string, prompt: string, out: string) {
  const child = spawn(
    CODEX,
    [
      "exec",
      "-m",
      model,
      "-c",
      'model_reasoning_effort="high"',
      "--disable",
      "hooks",
      "-s",
      "read-only",
      "-C",
      root,
      "--color",
      "never",
      "--json",
      "-o",
      out,
      "-",
    ],
    { cwd: root, stdio: ["pipe", "pipe", "inherit"] },
  );
  child.stdin.end(prompt);
  let usage: Usage | undefined;
  let skip: string | undefined;
  let poll: NodeJS.Timeout | undefined;
  createInterface({ input: child.stdout }).on("line", (line) => {
    const threadId = threadIdOf(line);
    if (threadId === undefined || poll !== undefined) return;
    poll = setInterval(() => {
      usage = usageOf(threadId);
      if (usage === undefined) return;
      clearInterval(poll);
      skip = budgetSkip(usage);
      if (skip !== undefined) child.kill();
    }, POLL_MS);
  });
  return new Promise<Outcome>((resolve) => {
    child.on("close", (code) => {
      clearInterval(poll);
      resolve({ code, usage, skip });
    });
  });
}

function usageLine(usage: Usage | undefined): string {
  return usage === undefined
    ? "usage: no reading"
    : `usage at start: week ${String(usage.weekly)}% / window ${String(usage.window)}%`;
}

const options = parseArgs(process.argv.slice(2));
const root = run("git", ["rev-parse", "--show-toplevel"]);
const base = run("git", ["merge-base", "origin/main", "HEAD"]);
const scan = scanDiff(run("git", ["diff", "-M", `${base}...HEAD`]));

if (options.check) {
  console.log(riskReport(scan));
} else if (isRisky(scan) || options.flagged) {
  const version = run(CODEX, ["--version"]);
  if (isCliTooOld(version)) {
    throw new Error(
      `${version} is too old for the 6.2 models: run \`codex update\``,
    );
  }
  const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]).replaceAll(
    "/",
    "-",
  );
  const out = path.join(
    tmpdir(),
    `codex-review-${branch}-${String(Date.now())}.md`,
  );
  const instructions = readFileSync(
    path.join(root, "scripts/review/codex-prompt.md"),
    "utf8",
  );
  const model = modelFor(options);
  console.log(`reviewing ${base.slice(0, 9)}...HEAD with ${model}`);
  const outcome = await review(
    root,
    model,
    reviewPrompt(base, instructions),
    out,
  );
  console.log(usageLine(outcome.usage));
  if (outcome.skip !== undefined) {
    console.log(outcome.skip);
  } else if (outcome.code === 0) {
    console.log(`review: ${out}`);
  } else {
    throw new Error(`codex exited ${String(outcome.code)}`);
  }
} else {
  console.log(riskReport(scan));
}
