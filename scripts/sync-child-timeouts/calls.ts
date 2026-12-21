/**
 * The synchronous child calls in a file (#2069): `spawnSync`,
 * `execFileSync` and `execSync`, and whether each gives its child a
 * `timeout` and a `killSignal`.
 *
 * A synchronous call blocks the event loop, so nothing in the same
 * process can stop it: not Vitest's test timeout, not a `setTimeout`. A
 * child that never exits holds the test, and the push gate's lock with
 * it, until someone kills it (a stub `gh`'s `jq` did, for over 40
 * minutes). Only the call's own `timeout` ends it, and then it fails
 * naming the command (`spawnSync jq ETIMEDOUT`).
 *
 * `scripts/sync-child-timeouts.ts` adds what is missing, and
 * `test/architecture/sync-child-timeouts.node.test.ts` pins the rule,
 * both from this reading.
 *
 * Pure: text in, calls out.
 */
import ts from "typescript";

import { parse, pickNodes } from "../diagrams/syntax";

const SYNC_CHILD_CALLS = new Set(["spawnSync", "execFileSync", "execSync"]);

/**
The options that bound a child: how long it may run, and how it is ended.
*/
export const BOUNDS = ["timeout", "killSignal"] as const;
type Bound = (typeof BOUNDS)[number];

/**
Where a call's options are, or would go.
*/
export type OptionsAt =
  /**
  An object literal the call passes.
  */
  | { readonly kind: "literal"; readonly node: ts.ObjectLiteralExpression }
  /**
  No options argument: one would go after the last argument.
  */
  | { readonly kind: "absent"; readonly after: number }
  /**
  An options argument that is not a literal, which only running it reads.
  */
  | { readonly kind: "opaque" };

export interface SyncChildCall {
  /**
  The 1-based line the call starts on.
  */
  readonly line: number;
  readonly callee: string;
  /**
  The first argument as written: the command.
  */
  readonly command: string;
  readonly options: OptionsAt;
  /**
  The `BOUNDS` its options do not set: all of them unless a literal sets some.
  */
  readonly missing: readonly Bound[];
}

function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

/**
`execSync(command, options?)`; the other two take `(file, args?,
options?)`, and `(file, options)` when the second is not an array.
*/
function optionsArgument(
  callee: string,
  call: ts.CallExpression,
): ts.Expression | undefined {
  const [, second, third] = call.arguments;
  if (callee === "execSync") return second;
  if (third !== undefined) return third;
  if (second === undefined) return undefined;
  return ts.isArrayLiteralExpression(second) ? undefined : second;
}

function optionsAt(callee: string, call: ts.CallExpression): OptionsAt {
  const argument = optionsArgument(callee, call);
  if (argument === undefined) {
    return { kind: "absent", after: call.arguments.at(-1)?.end ?? call.end };
  }
  return ts.isObjectLiteralExpression(argument)
    ? { kind: "literal", node: argument }
    : { kind: "opaque" };
}

function hasOption(literal: ts.ObjectLiteralExpression, name: string): boolean {
  return literal.properties.some(
    (property) =>
      (ts.isPropertyAssignment(property) ||
        ts.isShorthandPropertyAssignment(property)) &&
      ts.isIdentifier(property.name) &&
      property.name.text === name,
  );
}

function callAt(
  file: ts.SourceFile,
  node: ts.CallExpression,
): SyncChildCall | undefined {
  const callee = calleeName(node);
  if (callee === undefined || !SYNC_CHILD_CALLS.has(callee)) return undefined;
  const options = optionsAt(callee, node);
  return {
    line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
    callee,
    command: node.arguments[0]?.getText() ?? "",
    options,
    missing: BOUNDS.filter(
      (bound) => options.kind !== "literal" || !hasOption(options.node, bound),
    ),
  };
}

export function syncChildCalls(path: string, text: string): SyncChildCall[] {
  const file = parse(path, text);
  return pickNodes(file, (node) =>
    ts.isCallExpression(node) ? callAt(file, node) : undefined,
  );
}
