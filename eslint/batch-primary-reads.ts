/**
 * `dialed/batch-primary-reads`: what a function reads before a write, it
 * reads from the primary (design 277 §1b, #1362).
 *
 * Inside a request `coreDb()` may read a replica (D-123), and a batch
 * cannot branch on its own results, so whatever a read before it decided
 * is written either way. A stale read then writes a stale decision. The
 * same holds before a single awaited `insert`, `update` or `delete`: the
 * read decided whether to send it (#1324's confirmed check before a
 * shared product row). The primary handle has a type of its own,
 * `PrimaryCoreDb`, which only `primaryCoreDb()` hands out, and this rule
 * asks for it in three places before a batch that writes or a single
 * awaited write:
 *
 * - a drizzle read that is awaited (`await db.select()…`, or a batch of
 *   selects);
 * - an async call that is passed a handle, alone or in an object, since
 *   what it reads with it cannot be seen from here;
 * - an async call to a function in the same file that reads through a
 *   handle it was not passed (the module's own `db()`, #1324's ownership
 *   check), or calls one that does.
 *
 * The fix is to type the function's handle `PrimaryCoreDb`. The compiler
 * then asks the same of every caller, up to the one that makes the handle,
 * which is how the rule reaches a read in another file. Outside a request
 * every handle is the primary already, so there only the type changes.
 *
 * Not held: a batch of selects only, a select built but not awaited (a
 * subquery inside the batch), and anything after the write.
 *
 * What it cannot see: a decision read by the caller and passed in as a
 * value, a function in another file that reads through a handle of its
 * own (only one given the handle is followed, by its type), and a race on
 * the primary itself. Only a condition in the SQL
 * stops those (`guarded()`, `.claude/rules/server.md`).
 *
 * **A write is held to the read that decided it** (`unheld`). The primary
 * closes the replica's gap, not the one between the read and the write. So
 * where an awaited read before the write asks one of the listed predicates
 * (`./decision-predicates.ts`: who may see whom and what), the write asks
 * it too: in its own WHERE, in the WHERE of its `insert … select`, or in a
 * condition of any statement of its batch. Both sides are followed by
 * declaration (`./decision-reach.ts`), so a predicate inside a helper or a
 * `const` counts on either. An earlier write is not a read. A write that
 * is right whatever the answer is by then says why, on the line before it:
 *
 *     // write-unheld -- <reason, MIN_REASON characters or more>
 *
 * and an opt-out on a write that needed none is reported.
 *
 * That half cannot see a decision that reaches the write as a plain
 * boolean, a predicate not on the list, or a write made by an async
 * function the function calls: it holds the batches and single writes
 * written in the function itself.
 */
import ts from "typescript";

import { d1Writes, type D1Writes } from "./d1-writes.ts";
import { decisionReach } from "./decision-reach.ts";
import { optOutRule } from "./opt-out.ts";
import {
  declarationOf,
  enclosingFunction,
  isNamedHelper,
  unwrap,
  type FunctionLike,
  type Report,
} from "./typed.ts";

const MARKER = "write-unheld";

/**
 * The property `primaryDb` (`src/lib/sql/d1-session.ts`) puts on the
 * handle it returns, and so on `PrimaryCoreDb`. The rule's tests lint a
 * read on `primaryCoreDb()`, so a rename there fails here.
 */
const BRAND = "readsPrimary";

/**
The methods of a handle that read rows when awaited.
*/
const READS: ReadonlySet<string> = new Set([
  "select",
  "selectDistinct",
  "get",
  "all",
  "values",
  "query",
  "$count",
]);

/**
How many properties of an argument are searched for a handle.
*/
const WIDEST_BAG = 16;

/**
 * The code that runs before a write: its function, and, while that is a
 * callback written in place, the function the callback is written in.
 */
function scopeOf(write: ts.Node): ts.Node {
  let fn = enclosingFunction(write);
  for (;;) {
    if (fn === undefined) return write.getSourceFile();
    if (isNamedHelper(fn)) return fn;
    const outer = enclosingFunction(fn);
    if (outer === undefined) return fn;
    fn = outer;
  }
}

/**
 * Whether `isMatch` holds for any node in `fn`'s body, kept in `memo` so a
 * function called from many places is read once. `false` is written
 * first, so a function that reaches itself ends the search.
 */
function isAnywhereIn(
  fn: FunctionLike,
  memo: Map<FunctionLike, boolean>,
  isMatch: (node: ts.Node) => boolean,
): boolean {
  const known = memo.get(fn);
  if (known !== undefined) return known;
  memo.set(fn, false);
  let isFound = false;
  const visit = (node: ts.Node): void => {
    if (isFound) return;
    isFound = isMatch(node);
    if (!isFound) ts.forEachChild(node, visit);
  };
  if (fn.body !== undefined) visit(fn.body);
  memo.set(fn, isFound);
  return isFound;
}

function createChecks(checker: ts.TypeChecker) {
  const writes = d1Writes(checker);
  const { property, isHandleType, isSelectType, useOf, isWriteBatch } = writes;

  /**
  A handle whose type does not say it reads the primary.
  */
  function isReplicaHandle(type: ts.Type): boolean {
    return isHandleType(type) && property(type, BRAND) === undefined;
  }

  /**
  An awaited read on a handle that may be a replica.
  */
  function isReplicaRead(node: ts.AwaitExpression): boolean {
    const awaited = unwrap(node.expression);
    const use = useOf(awaited);
    if (
      use === undefined ||
      !isReplicaHandle(checker.getTypeAtLocation(use.handle))
    )
      return false;
    if (READS.has(use.method)) return true;
    const isBatchOfReads =
      use.method === "batch" &&
      ts.isCallExpression(awaited) &&
      !isWriteBatch(awaited);
    return isBatchOfReads;
  }

  /**
  An object that carries a replica handle in one of its properties.
  */
  function isCarryingReplica(type: ts.Type): boolean {
    const isBag =
      (type.flags & ts.TypeFlags.Object) !== 0 &&
      type.getCallSignatures().length === 0 &&
      !checker.isArrayLikeType(type);
    if (!isBag) return false;
    const properties = checker.getPropertiesOfType(type);
    return (
      properties.length <= WIDEST_BAG &&
      properties.some((member) =>
        isReplicaHandle(checker.getTypeOfSymbol(member)),
      )
    );
  }

  /**
  An async call given a handle that may be a replica.
  */
  function replicaArguments(call: ts.CallExpression): ts.Expression[] {
    const result = checker.getTypeAtLocation(call);
    if (result.getSymbol()?.getName() !== "Promise") return [];
    return call.arguments.filter((argument) => {
      const type = checker.getTypeAtLocation(argument);
      return isReplicaHandle(type) || isCarryingReplica(type);
    });
  }

  /**
  The named function in this file that a call runs, if it is one.
  */
  function helperHere(call: ts.CallExpression): FunctionLike | undefined {
    const fn = declarationOf(checker, call);
    const here = fn?.getSourceFile() === call.getSourceFile() ? fn : undefined;
    return here !== undefined && isNamedHelper(here) ? here : undefined;
  }

  /**
   * What each same-file function given a handle was found to do with it,
   * kept as `ownReads` is.
   */
  const handOffReads = new Map<FunctionLike, boolean>();

  /**
  A function that reads, through any handle, or hands one on to a call that may.
  */
  function doesReadAtAll(fn: FunctionLike): boolean {
    return isAnywhereIn(
      fn,
      handOffReads,
      (node) =>
        (ts.isAwaitExpression(node) &&
          (isReplicaRead(node) ||
            isSelectType(
              checker.getTypeAtLocation(unwrap(node.expression)),
            ))) ||
        (ts.isCallExpression(node) &&
          (isReplicaHandOff(node) || isOwnReplicaHelper(node))),
    );
  }

  /**
   * An async call given a replica handle that may read with it. One to a
   * function in this file is read: given the handle only to build a
   * statement it hands back (`emailLinkWrite`), it reads nothing.
   */
  function isReplicaHandOff(call: ts.CallExpression): boolean {
    if (replicaArguments(call).length === 0) return false;
    // A function in another file, or one passed in, cannot be read here.
    const fn = helperHere(call);
    return fn === undefined || doesReadAtAll(fn);
  }

  /**
   * Whether `handle` is reached from one of `fn`'s own parameters
   * (`db`, `deps.db`): a read on it is the caller's hand-off to answer
   * for, not the function's own.
   */
  function isFromParameter(handle: ts.Expression, fn: FunctionLike): boolean {
    let root = unwrap(handle);
    while (ts.isPropertyAccessExpression(root)) root = unwrap(root.expression);
    if (!ts.isIdentifier(root)) return false;
    const declaration = checker.getSymbolAtLocation(root)?.valueDeclaration;
    return (
      declaration !== undefined &&
      ts.isParameter(declaration) &&
      declaration.parent === fn
    );
  }

  /**
  What each same-file function was found to read on its own handle.
  */
  const ownReads = new Map<FunctionLike, boolean>();

  /**
  A function that reads a replica through a handle it was not passed.
  */
  function doesReadOwnReplica(fn: FunctionLike): boolean {
    return isAnywhereIn(fn, ownReads, (node) => {
      if (ts.isAwaitExpression(node) && isReplicaRead(node)) {
        const use = useOf(unwrap(node.expression));
        return use !== undefined && !isFromParameter(use.handle, fn);
      }
      // Its own handle handed on (`hasRowWhere(db(), …)`), or a call to
      // another function here that reads on its own.
      return (
        ts.isCallExpression(node) &&
        (replicaArguments(node).some(
          (argument) => !isFromParameter(argument, fn),
        ) ||
          isOwnReplicaHelper(node))
      );
    });
  }

  /**
   * An async call to a named function in the same file that reads a
   * replica through a handle it was not passed.
   */
  function isOwnReplicaHelper(call: ts.CallExpression): boolean {
    const result = checker.getTypeAtLocation(call);
    if (result.getSymbol()?.getName() !== "Promise") return false;
    const fn = helperHere(call);
    return fn !== undefined && doesReadOwnReplica(fn);
  }

  return {
    writes,
    isWriteAt: writes.isWriteAt,
    isReplicaRead,
    isReplicaHandOff,
    isOwnReplicaHelper,
  };
}

type Checks = ReturnType<typeof createChecks>;

/**
Reports every replica read, hand-off and helper that comes before `write`.
*/
function checkBefore(
  checks: Checks,
  write: ts.Node,
  seen: Set<ts.Node>,
  report: Report,
): void {
  const end = write.getStart();
  const flag = (node: ts.Node, messageId: string): void => {
    if (seen.has(node)) return;
    seen.add(node);
    report(node, messageId);
  };
  const visit = (node: ts.Node): void => {
    if (node.pos >= end) return;
    if (node.end <= end) {
      if (ts.isAwaitExpression(node) && checks.isReplicaRead(node)) {
        flag(node, "read");
      } else if (ts.isCallExpression(node) && checks.isReplicaHandOff(node)) {
        flag(node, "handOff");
      } else if (ts.isCallExpression(node) && checks.isOwnReplicaHelper(node)) {
        flag(node, "helper");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(scopeOf(write));
}

/**
An awaited statement that writes: a single write, or a batch that does.
*/
function isAwaitedWrite(writes: D1Writes, node: ts.AwaitExpression): boolean {
  const awaited = unwrap(node.expression);
  return (
    writes.isSingleWrite(node) ||
    (ts.isCallExpression(awaited) && writes.isWriteBatch(awaited))
  );
}

/**
 * The listed predicates the reads before `write` asked and `write` does
 * not, by name, in order. A read is anything awaited before the write
 * that is not a write itself.
 */
function unheldBy(
  writes: D1Writes,
  reach: ReturnType<typeof decisionReach>,
  write: ts.Node,
): readonly string[] {
  const end = write.getStart();
  const asked = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (node.pos >= end) return;
    const isRead =
      node.end <= end &&
      ts.isAwaitExpression(node) &&
      !isAwaitedWrite(writes, node);
    if (isRead) for (const name of reach.asked(node)) asked.add(name);
    ts.forEachChild(node, visit);
  };
  visit(scopeOf(write));
  if (asked.size === 0) return [];
  const held = reach.held(write);
  return [...asked]
    .filter((name) => !held.has(name))
    .toSorted((left, right) => left.localeCompare(right));
}

export const batchPrimaryReads = optOutRule({
  name: "batch-primary-reads",
  marker: MARKER,
  description:
    "What a function reads before a write, it reads from the primary, and the write asks what the read asked (design 277, #1362).",
  messages: {
    read: "This read comes before a write, on a handle that may read a replica, so the write can carry what a stale read decided. Type the handle `PrimaryCoreDb` (from `primaryCoreDb()`), and the compiler will ask the same of every caller.",
    handOff:
      "This call comes before a write, and is given a handle that may read a replica, so the write can carry what a stale read decided. Type the handle `PrimaryCoreDb` (from `primaryCoreDb()`), and the compiler will ask the same of every caller.",
    helper:
      "This call comes before a write, and the function it calls reads through a handle it was not passed, which may read a replica, so the write can carry what a stale read decided. Pass that function the handle, typed `PrimaryCoreDb` (from `primaryCoreDb()`).",
    unheld:
      "A read before this write asked {{asked}}, and the write does not ask it, so it lands whatever the answer is by then. Hold the write to the read that decided it: put the same predicate in its WHERE, in the WHERE of its `insert … select`, or in a condition of its batch. If the write is right whatever the answer is by then, say why on the line before it: `// write-unheld -- <reason>`.",
  },
  optOut: {
    says: "why the write is right whatever the read's answer is by then",
    nothing: "no write a read's predicate is missing from",
    site: "the write",
  },
  visitor(program) {
    const checks = createChecks(program.getTypeChecker());
    const reach = decisionReach(program);
    const seen = new Set<ts.Node>();
    return (node, report, optOuts) => {
      if (!checks.isWriteAt(node)) return;
      checkBefore(checks, node, seen, report);
      const asked = unheldBy(checks.writes, reach, node);
      if (asked.length === 0 || optOuts.covers(node)) return;
      const names = asked.map((name) => `\`${name}\``).join(" and ");
      report(node, "unheld", { asked: names });
    };
  },
});
