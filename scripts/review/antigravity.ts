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
/**
 * agy lets a call through when its hook is late, and this Mac can be busy.
 */
const HOOK_LIMIT_SECONDS = 120;
/**
 * Where agy looks for a project's own hooks, plugins and settings.
 */
const AGY_FOLDERS = [".agents", ".agent", "_agents", "_agent", ".gemini"];
const ESCAPED_QUOTE = String.raw`'\''`;

/**
Why Antigravity can't review now, or `undefined` while it may.
*/
export function antigravitySkip(): string | undefined {
  const result = spawnSync(AGY, ["usage", "--json"], {
    encoding: "utf8",
    timeout: 60_000,
    killSignal: "SIGKILL",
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
 * a worktree need not have its own `node_modules`. It leaves the reviewer's
 * worktree first, where agy starts it, or tsx would take the branch's
 * `tsconfig.json`, whose `paths` can replace the hook's imports.
 */
function hookCommand(tree: string): string {
  const words = [
    process.execPath,
    createRequire(import.meta.url).resolve("tsx/cli"),
    path.join(import.meta.dirname, "agy-hook.ts"),
    tree,
  ];
  const quoted = [import.meta.dirname, ...words].map(
    (word) => `'${word.replaceAll("'", () => ESCAPED_QUOTE)}'`,
  );
  return `cd ${quoted[0] ?? ""} && ${quoted.slice(1).join(" ")}`;
}

/**
 * Stops the review unless the hook refuses a write: agy lets every call
 * through when its hook doesn't run.
 */
function checkHook(command: string, cwd: string): void {
  const probe = spawnSync("/bin/sh", ["-c", command], {
    cwd,
    encoding: "utf8",
    timeout: HOOK_LIMIT_SECONDS * 1000,
    input: JSON.stringify({
      toolCall: { name: "run_command", args: { CommandLine: "touch x" } },
    }),
    killSignal: "SIGKILL",
  });
  if (!probe.stdout.includes('"decision":"deny"')) {
    throw new Error(`the read-only hook does not work: ${probe.stderr}`);
  }
}

/**
 * Everything git sees changed in the worktree, ignored files included.
 */
function changesIn(tree: string): string {
  return run("git", ["-C", tree, "status", "--porcelain", "--ignored"]);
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
 * Keeps what an unfinished review had found, outside the folder that is
 * removed, and says where.
 */
function kept(unfinished: string | undefined): string {
  if (unfinished === undefined) return "";
  const folder = mkdtempSync(path.join(tmpdir(), "agy-unfinished-"));
  const file = path.join(folder, "review.md");
  writeFileSync(file, unfinished);
  return `. What it wrote, which is not a whole review: ${file}`;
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
      // A link the branch commits becomes a plain file, so none leads out.
      "-c",
      "core.symlinks=false",
      "worktree",
      "add",
      "--detach",
      tree,
      "HEAD",
    ]);
    writeFileSync(path.join(tree, DIFF_FILE), review.diff);
    // The branch's own hooks could run anything: only this one runs.
    for (const folder of AGY_FOLDERS) {
      rmSync(path.join(tree, folder), { recursive: true, force: true });
    }
    const hooks = path.join(tree, ".agents");
    mkdirSync(hooks);
    const command = hookCommand(tree);
    checkHook(command, hooks);
    const handler = { command, timeout: HOOK_LIMIT_SECONDS };
    writeFileSync(
      path.join(hooks, "hooks.json"),
      JSON.stringify({
        "read-only": { PreToolUse: [{ matcher: "*", hooks: [handler] }] },
      }),
    );
    const before = changesIn(tree);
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
        killSignal: "SIGKILL",
      },
    );
    // agy ignores a hook that fails, so look at what it left behind too.
    const after = changesIn(tree);
    if (after !== before) {
      throw new Error(`Antigravity changed its worktree:\n${after}`);
    }
    const answer = answerOf(result.stdout);
    if ("failure" in answer) {
      throw new Error(
        `Antigravity gave no review: ${answer.failure}${kept(answer.unfinished)}`,
      );
    }
    return answer.findings;
  } finally {
    removeTree(review.root, tree);
    rmSync(parent, { recursive: true, force: true });
  }
}
