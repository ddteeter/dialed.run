/**
 * What the Antigravity reviewer may do (design 427): read and search its own
 * throwaway worktree. `./agy-hook.ts` asks this before every tool call.
 *
 * `READERS` is also the allow-list of agy's own permission rules, a second
 * layer that a broken hook leaves standing. A call the rules don't list ends
 * agy's run, and a call this refuses lets the review go on.
 */
import path from "node:path";

import { z } from "zod";

/**
The file tools that only read.
*/
const READ_TOOLS: ReadonlySet<string> = new Set([
  "view_file",
  "read_file",
  "list_dir",
  "grep_search",
  "find_by_name",
]);

/**
 * The commands that only read, each with the options that would make it run
 * or write something.
 */
const READERS_REFUSING: Readonly<Record<string, RegExp | undefined>> = {
  cat: undefined,
  cut: undefined,
  find: /^-(?:exec|execdir|ok|okdir|delete|fprint|fprintf|fprint0|fls)$/u,
  grep: undefined,
  head: undefined,
  ls: undefined,
  rg: /^--(?:pre|hostname-bin|search-zip)|^-[^-]*z/u,
  tail: undefined,
  wc: undefined,
};

export const READERS: readonly string[] = Object.keys(READERS_REFUSING);

/**
 * The parts of a shell line: quotes that hold no substitution, a run of
 * characters the shell takes as they are, and what ends a command.
 */
const QUOTED = /'[^']*'|"(?:[^"$`\\]|\\[^\n])*"/u;
const BARE = /[^\s'"|;&<>$`\\(){}]+/u;
const SEPARATOR = /\|\||&&|[|;\n]/u;
/**
 * Errors thrown away or shown: the one redirect a reader needs.
 */
const QUIET = /[ \t]2>(?:\/dev\/null|&1)(?=\s|$)/u;
const TOKEN = new RegExp(
  String.raw`(?<text>${QUOTED.source}|${BARE.source})|(?<end>${SEPARATOR.source})|(?<space>${QUIET.source}|\s)|.`,
  "gsu",
);

/**
 * The commands of a shell line as words, or `undefined` when it holds
 * anything but plain words and quotes: a redirect, a substitution, an
 * escape or a background job.
 */
function commandsOf(line: string): string[][] | undefined {
  const commands: string[][] = [[]];
  let word: string | undefined;
  const endWord = () => {
    if (word !== undefined) commands.at(-1)?.push(word);
    word = undefined;
  };
  for (const { groups } of line.matchAll(TOKEN)) {
    if (groups?.text !== undefined) {
      word = (word ?? "") + groups.text.replaceAll(/^['"]|['"]$/gu, "");
    } else if (groups?.end !== undefined) {
      endWord();
      commands.push([]);
    } else if (groups?.space === undefined) {
      return undefined;
    } else {
      endWord();
    }
  }
  endWord();
  return commands.filter((command) => command.length > 0);
}

/**
 * Whether a word could name a path outside `root`. A search for a pattern
 * that starts with a slash is refused too: nothing tells it from a path.
 */
function doesLeave(root: string, word: string): boolean {
  // The value of `--file=/x` and of `-f/x`.
  const value = word.replace(/^--[\w-]+=|^-\w+(?=[/~])/u, "");
  const isInside = value === root || value.startsWith(`${root}/`);
  return (
    value.startsWith("~") ||
    value.split("/").includes("..") ||
    (path.isAbsolute(value) && !isInside)
  );
}

function isReader(root: string, command: readonly string[]): boolean {
  const [name = "", ...words] = command;
  if (!Object.hasOwn(READERS_REFUSING, name)) return false;
  const refused = READERS_REFUSING[name];
  return words.every(
    (word) => refused?.test(word) !== true && !doesLeave(root, word),
  );
}

const toolCall = z.object({
  name: z.string(),
  args: z.record(z.string(), z.unknown()).default({}),
});
const hookInput = z.object({ toolCall });

type ToolCall = z.infer<typeof toolCall>;

/**
Whether the reviewer may make this call, from a worktree at `root`.
*/
function isAllowed(root: string, call: ToolCall): boolean {
  if (READ_TOOLS.has(call.name)) {
    return Object.values(call.args).every(
      (value) => typeof value !== "string" || !doesLeave(root, value),
    );
  }
  const line = call.args.CommandLine;
  if (typeof line !== "string" || call.name !== "run_command") return false;
  const commands = commandsOf(line);
  return (
    commands !== undefined &&
    commands.length > 0 &&
    commands.every((command) => isReader(root, command))
  );
}

export type Decision =
  | { readonly decision: "allow" }
  | { readonly decision: "deny"; readonly reason: string };

/**
 * The answer to the hook's input. agy lets a call through when its hook
 * fails, so input that can't be read is refused here.
 */
export function decisionOn(root: string, input: string): Decision {
  let call: ToolCall | undefined;
  try {
    call = hookInput.parse(JSON.parse(input)).toolCall;
  } catch {
    // Refused below.
  }
  return call !== undefined && root !== "" && isAllowed(root, call)
    ? { decision: "allow" }
    : {
        decision: "deny",
        reason: `Refused. This review may only read and search files inside this folder, with: ${READERS.join(", ")}. Go on without this call.`,
      };
}
