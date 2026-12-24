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
Runs the review and returns the findings.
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
    const hook = [
      path.join(review.root, "node_modules/.bin/tsx"),
      path.join(review.root, "scripts/review/agy-hook.ts"),
      tree,
    ].map((word) => `'${word}'`);
    writeFileSync(
      path.join(tree, ".agents/hooks.json"),
      JSON.stringify({
        "read-only": {
          PreToolUse: [{ matcher: "*", hooks: [{ command: hook.join(" ") }] }],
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
        "--disable-slash-commands",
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
    run("git", ["-C", review.root, "worktree", "remove", "--force", tree]);
    rmSync(parent, { recursive: true, force: true });
  }
}
