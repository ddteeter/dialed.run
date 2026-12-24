/**
 * What the Antigravity reviewer may do (design 427): read and search its own
 * throwaway worktree. `./agy-hook.ts` asks this before every tool call.
 *
 * A shell line is never judged and then run as it was written, because the
 * shell could read it differently. It is taken apart into words, each word
 * is checked, and the line that runs is put together again with every word
 * in quotes: no comment, glob or expansion is left for the shell to find.
 *
 * `READERS` is also the allow-list of agy's own permission rules, a second
 * layer that a broken hook leaves standing.
 */
import { z } from "zod";

const SHORT_FILE_OPTION = /^-[^-].*(?:\/|~|\.\.)/su;

/**
 * The commands that only read, each with the options that would make it run
 * or write something, or never end.
 */
const READERS_REFUSING: Readonly<Record<string, RegExp | undefined>> = {
  cat: undefined,
  cut: undefined,
  find: /^-(?:exec|execdir|ok|okdir|delete|fprint|fprintf|fprint0|fls)$/u,
  grep: undefined,
  head: undefined,
  ls: undefined,
  tail: /^[+-][^-]*[fF]|^--follow/u,
  wc: /^--libxo/u,
};

export const READERS: readonly string[] = Object.keys(READERS_REFUSING);

/**
 * The parts a line may have. Anything else, such as `#`, `*`, `$x`, `>` or
 * a non-breaking space outside quotes, refuses the whole line.
 */
const SINGLE = /'(?<single>[^']*)'/u;
const DOUBLE = /"(?<double>(?:[^"$`\\]|\\[^\n]|\$(?![\w({]))*)"/u;
const BARE = /(?<bare>[\w./:,@%+=-]+)/u;
const QUIET = /(?<quiet>2>(?:\/dev\/null|&1))(?![^ \t\n;|&])/u;
const SEPARATOR = /(?<separator>\|\||&&|[|;\n])/u;
const TOKEN = new RegExp(
  String.raw`${[SINGLE, DOUBLE, QUIET, BARE, SEPARATOR].map((part) => part.source).join("|")}|(?<space>[ \t]+)`,
  "uy",
);

interface Command {
  readonly words: string[];
  /**
   * What follows the words as it is: a redirect of errors, a separator.
   */
  tail: string;
}

function hasControlCharacter(line: string): boolean {
  return /[^\P{C}\t\n]/u.test(line);
}

type Part = Readonly<Record<string, string | undefined>>;

/**
 * A shell line cut into its parts, or `undefined` when a piece of it is not
 * one of them.
 */
function partsOf(line: string): Part[] | undefined {
  if (hasControlCharacter(line)) return undefined;
  const parts: Part[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < line.length) {
    const groups = TOKEN.exec(line)?.groups;
    if (groups === undefined) return undefined;
    parts.push(groups);
  }
  return parts;
}

function textOf({ single, double, bare }: Part): string | undefined {
  return single ?? double?.replaceAll(/\\(["$`\\])/gu, "$1") ?? bare;
}

function gathered(parts: readonly Part[]): Command[] {
  let command: Command = { words: [], tail: "" };
  const commands = [command];
  let isInWord = false;
  for (const part of parts) {
    const text = textOf(part);
    if (text !== undefined) {
      const last = isInWord ? (command.words.pop() ?? "") : "";
      command.words.push(last + text);
    } else if (part.quiet !== undefined) {
      command.tail = ` ${part.quiet}`;
    } else if (part.separator !== undefined) {
      command.tail += part.separator === "\n" ? " ;" : ` ${part.separator}`;
      command = { words: [], tail: "" };
      commands.push(command);
    }
    isInWord = text !== undefined;
  }
  return commands;
}

/**
 * Whether a word could name a path outside `root`.
 */
function doesLeave(root: string, word: string): boolean {
  const value = word.replace(/^--[\w-]+=/u, "");
  return (
    SHORT_FILE_OPTION.test(value) ||
    value.startsWith("~") ||
    value.split("/").includes("..") ||
    (value.startsWith("/") && value !== root && !value.startsWith(`${root}/`))
  );
}

function isReader(root: string, words: readonly string[]): boolean {
  const [name = "", ...rest] = words;
  if (!Object.hasOwn(READERS_REFUSING, name)) return false;
  const refused = READERS_REFUSING[name];
  return rest.every(
    (word) => refused?.test(word) !== true && !doesLeave(root, word),
  );
}

const quoted = (word: string) => `'${word.replaceAll("'", "'\"'\"'")}'`;

/**
 * A command that reads no pipe gets an empty input, or `cat` alone would
 * wait for one forever.
 */
function rebuilt({ words, tail }: Command, isPiped: boolean): string {
  const [name = "", ...rest] = words;
  const input = isPiped ? "" : " </dev/null";
  return [name, ...rest.map((word) => quoted(word))].join(" ") + input + tail;
}

/**
 * The line to run in place of `line`, or `undefined` to refuse it.
 */
function safeLine(root: string, line: string): string | undefined {
  const parts = partsOf(line.trim());
  const commands = parts && gathered(parts);
  return commands?.every(({ words }) => isReader(root, words)) === true
    ? commands
        .map((command, index) =>
          rebuilt(command, commands[index - 1]?.tail.endsWith(" |") === true),
        )
        .join(" ")
    : undefined;
}

/**
 * agy's two tools the review needs, with every argument they take. An
 * argument not listed here could change where or what a call runs.
 */
const readFile = z.strictObject({
  Path: z.string(),
  StartLine: z.int().optional(),
  EndLine: z.int().optional(),
  toolSummary: z.string().optional(),
});
const runCommand = z.strictObject({
  CommandLine: z.string(),
  WaitMsBeforeAsync: z.number().optional(),
  toolSummary: z.string().optional(),
});
const toolCall = z.discriminatedUnion("name", [
  z.object({ name: z.literal("read_file"), args: readFile }),
  z.object({ name: z.literal("run_command"), args: runCommand }),
]);
const hookInput = z.object({ toolCall });

export type Decision =
  | {
      readonly decision: "allow";
      readonly overwrite?: { readonly CommandLine: string };
    }
  | { readonly decision: "deny"; readonly reason: string };

function decide(root: string, input: string): Decision | undefined {
  const call = hookInput.parse(JSON.parse(input)).toolCall;
  if (call.name === "read_file") {
    const { Path } = call.args;
    return Path.startsWith(`${root}/`) &&
      !doesLeave(root, Path) &&
      !/[%\\\p{C}]/u.test(Path)
      ? { decision: "allow" }
      : undefined;
  }
  const CommandLine = safeLine(root, call.args.CommandLine);
  return CommandLine === undefined
    ? undefined
    : { decision: "allow", overwrite: { CommandLine } };
}

/**
 * The answer to the hook's input. agy lets a call through when its hook
 * fails, so input that can't be read is refused here.
 */
export function decisionOn(root: string, input: string): Decision {
  let decision: Decision | undefined;
  try {
    decision = root === "" ? undefined : decide(root, input);
  } catch {
    // Refused below.
  }
  return (
    decision ?? {
      decision: "deny",
      reason: `Refused. This review may only read and search inside this folder. In the shell: ${READERS.join(", ")}, with relative paths and with patterns and globs in quotes. A pattern that looks like a path outside is written '[/]like/this' or '[.]./this'. Go on without this call.`,
    }
  );
}
