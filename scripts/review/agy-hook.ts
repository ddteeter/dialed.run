/**
 * The Antigravity reviewer's PreToolUse hook (design 427): reads one tool
 * call on stdin and answers with `./tool-policy.ts`'s decision. Run with the
 * reviewer's worktree as its argument.
 */
import { readFileSync } from "node:fs";

import { decisionOn } from "./tool-policy";

const root = process.argv[2] ?? "";
let input = "";
try {
  input = readFileSync(0, "utf8");
} catch {
  // No input is refused, and agy lets a call through when its hook fails.
}
const decision = decisionOn(root, input);
console.log(JSON.stringify(decision));
