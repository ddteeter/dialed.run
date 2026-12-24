/**
 * The second-model review on Antigravity's CLI, for when Codex is out of
 * budget (design 427). Every decision is in `./plan.ts` and
 * `./tool-policy.ts`; this runs git and agy.
 *
 * agy works in a throwaway worktree of the commit under review, which is
 * removed afterwards.
 */
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

import {
  answerOf,
  budgetSkip,
  DIFF_FILE,
  FALLBACK_FLOORS,
  fallbackPrompt,
  fallbackSettings,
  fallbackUsage,
} from "./plan";
import { run } from "./run";

/**
The Antigravity CLI: where `agy update` installs it, or `AGY_BIN`.
*/
const AGY = process.env.AGY_BIN ?? path.join(homedir(), ".local/bin/agy");
const LIMIT_MINUTES = 40;
const ESCAPED_QUOTE = String.raw`'\''`;

/**
Why Antigravity can't review now, or `undefined` while it may.
*/
export function antigravitySkip(): string | undefined {
  const result = spawnSync(AGY, ["usage", "--json"], {
    encoding: "utf8",
    timeout: 60_000,
  });
  if (result.error !== undefined) return "not installed, or not answering";
  const usage = fallbackUsage(result.stdout);
  // An unknown allowance is never spent.
  return usage === undefined
    ? "gave no usage reading"
    : budgetSkip(usage, FALLBACK_FLOORS);
}

export interface FallbackReview {
  readonly root: string;
  readonly model: string;
  readonly diff: string;
  readonly instructions: string;
}

/**
 * The hook's shell command, run by the Node and tsx that run this script:
 * a worktree need not have its own `node_modules`.
 */
function hookCommand(tree: string): string {
  return [
    process.execPath,
    createRequire(import.meta.url).resolve("tsx/cli"),
    path.join(import.meta.dirname, "agy-hook.ts"),
    tree,
  ]
    .map((word) => `'${word.replaceAll("'", () => ESCAPED_QUOTE)}'`)
    .join(" ");
}

/**
 * Stops the review unless the hook refuses a write: agy lets every call
 * through when its hook doesn't run.
 */
function checkHook(command: string): void {
  const probe = spawnSync("/bin/sh", ["-c", command], {
    encoding: "utf8",
    timeout: 30_000,
    input: JSON.stringify({
      toolCall: { name: "run_command", args: { CommandLine: "touch x" } },
    }),
  });
  if (!probe.stdout.includes('"decision":"deny"')) {
    throw new Error(`the read-only hook does not work: ${probe.stderr}`);
  }
}

/**
 * Removes the worktree without failing the review: a finished answer or the
 * first error matters more, and the folder goes either way.
 */
function removeTree(root: string, tree: string): void {
  try {
    run("git", ["-C", root, "worktree", "remove", "--force", tree]);
  } catch (error) {
    console.error(`could not remove the review's worktree: ${String(error)}`);
  }
}

/**
 * Runs the review and returns the findings.
 */
export function reviewWithAntigravity(review: FallbackReview): string {
  const made = mkdtempSync(path.join(tmpdir(), "agy-review-"));
  // The hook compares paths as agy resolves them.
  const parent = realpathSync(made);
  const tree = path.join(parent, "tree");
  try {
    run("git", [
      "-C",
      review.root,
      "worktree",
      "add",
      "--detach",
      tree,
      "HEAD",
    ]);
    writeFileSync(path.join(tree, DIFF_FILE), review.diff);
    // The branch's own `.agents` could hold hooks: only this one runs.
    rmSync(path.join(tree, ".agents"), { recursive: true, force: true });
    mkdirSync(path.join(tree, ".agents"));
    const hook = hookCommand(tree);
    checkHook(hook);
    writeFileSync(
      path.join(tree, ".agents/hooks.json"),
      JSON.stringify({
        "read-only": {
          PreToolUse: [{ matcher: "*", hooks: [{ command: hook }] }],
        },
      }),
    );
    const result = spawnSync(
      AGY,
      [
        "--model",
        review.model,
        "--mode",
        "plan",
        "--sandbox",
        "--settings",
        fallbackSettings(tree),
        "--print-timeout",
        `${String(LIMIT_MINUTES)}m`,
        "--output-format",
        "json",
        "-p",
        fallbackPrompt(review.instructions),
      ],
      {
        cwd: tree,
        encoding: "utf8",
        maxBuffer: 1 << 28,
        stdio: ["ignore", "pipe", "inherit"],
        timeout: (LIMIT_MINUTES + 1) * 60_000,
      },
    );
    const answer = answerOf(result.stdout);
    if ("failure" in answer) {
      throw new Error(`Antigravity gave no review: ${answer.failure}`);
    }
    return answer.findings;
  } finally {
    removeTree(review.root, tree);
    rmSync(parent, { recursive: true, force: true });
  }
}
