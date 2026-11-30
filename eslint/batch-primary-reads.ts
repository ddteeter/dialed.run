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
 */
import type { Rule } from "eslint";
import ts from "typescript";

import {
  declarationOf,
  enclosingFunction,
  isNamedHelper,
  typedListener,
  unwrap,
  type FunctionLike,
  type Report,
} from "./typed.ts";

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
The methods of a handle that start a single statement that writes.
*/
const WRITES: ReadonlySet<string> = new Set(["insert", "update", "delete"]);

/**
 * drizzle's classes for a statement that writes, for one built elsewhere
 * and awaited here (`await notice(db)`).
 */
const WRITE_BUILDERS: ReadonlySet<string> = new Set([
  "SQLiteInsertBase",
  "SQLiteUpdateBase",
  "SQLiteDeleteBase",
]);

/**
How many properties of an argument are searched for a handle.
*/
const WIDEST_BAG = 16;

/**
A use of a handle: the handle's own expression, and the method called.
*/
interface Use {
  readonly handle: ts.Expression;
  readonly method: string;
}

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
  function partsOf(type: ts.Type): readonly ts.Type[] {
    return type.isUnion() ? type.types : [type];
  }

  function property(type: ts.Type, name: string): ts.Symbol | undefined {
    return checker.getPropertyOfType(checker.getApparentType(type), name);
  }

  /**
   * A drizzle database: something with drizzle's own `select` and an
   * `insert`. An insert builder has a `select` too (`insert … select`),
   * and no `insert`.
   */
  function isHandleType(type: ts.Type): boolean {
    return partsOf(type).some((part) => {
      const select = property(part, "select");
      const file = select?.valueDeclaration?.getSourceFile().fileName;
      const isDrizzle = file?.includes("/drizzle-orm/") ?? false;
      return isDrizzle && property(part, "insert") !== undefined;
    });
  }

  /**
  A handle whose type does not say it reads the primary.
  */
  function isReplicaHandle(type: ts.Type): boolean {
    return isHandleType(type) && property(type, BRAND) === undefined;
  }

  /**
  A select builder, by the `selectMode` drizzle keeps in its `_`.
  */
  function isSelectType(type: ts.Type): boolean {
    return partsOf(type).every((part) => {
      const underscore = property(part, "_");
      if (underscore === undefined) return false;
      const meta = checker.getTypeOfSymbol(underscore);
      return property(meta, "selectMode") !== undefined;
    });
  }

  /**
   * The handle a chain starts on and the first method called on it:
   * `db` and `select` for `db.select().from(t).where(w)`.
   */
  function useOf(expression: ts.Expression): Use | undefined {
    let current = unwrap(expression);
    for (;;) {
      if (ts.isCallExpression(current)) {
        current = unwrap(current.expression);
      } else if (ts.isPropertyAccessExpression(current)) {
        const handle = unwrap(current.expression);
        if (isHandleType(checker.getTypeAtLocation(handle))) {
          return { handle, method: current.name.text };
        }
        current = handle;
      } else {
        return undefined;
      }
    }
  }

  function itemsOf(call: ts.CallExpression): ts.Expression | undefined {
    const callee = call.expression;
    if (ts.isIdentifier(callee) && callee.text === "runGuarded") {
      return call.arguments[1];
    }
    const isBatch =
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "batch" &&
      isHandleType(checker.getTypeAtLocation(callee.expression));
    return isBatch ? call.arguments[0] : undefined;
  }

  function isSelectItem(item: ts.Expression): boolean {
    if (!ts.isSpreadElement(item)) {
      return isSelectType(checker.getTypeAtLocation(item));
    }
    const spread = checker.getTypeAtLocation(item.expression);
    const element = checker.getIndexTypeOfType(spread, ts.IndexKind.Number);
    return element !== undefined && isSelectType(element);
  }

  /**
  A batch that may write: any batch not made of selects alone.
  */
  function isWriteBatch(call: ts.CallExpression): boolean {
    const items = itemsOf(call);
    if (items === undefined) return false;
    if (!ts.isArrayLiteralExpression(items)) {
      const element = checker.getIndexTypeOfType(
        checker.getTypeAtLocation(items),
        ts.IndexKind.Number,
      );
      return element === undefined || !isSelectType(element);
    }
    return !items.elements.every((item) => isSelectItem(item));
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
  An awaited single statement that writes: `await db.insert(t)…`.
  */
  function isSingleWrite(node: ts.AwaitExpression): boolean {
    const awaited = unwrap(node.expression);
    const use = useOf(awaited);
    if (use !== undefined) return WRITES.has(use.method);
    return partsOf(checker.getTypeAtLocation(awaited)).some((part) => {
      const symbol = part.getSymbol();
      const file = symbol?.valueDeclaration?.getSourceFile().fileName;
      const isDrizzle = file?.includes("/drizzle-orm/") ?? false;
      return isDrizzle && WRITE_BUILDERS.has(symbol?.getName() ?? "");
    });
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
    isWriteBatch,
    isSingleWrite,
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

const meta: Rule.RuleMetaData = {
  type: "problem",
  docs: {
    description:
      "What a function reads before a write, it reads from the primary (design 277, #1362).",
  },
  schema: [],
  messages: {
    noTypes:
      "dialed/batch-primary-reads needs type information: run it with typed linting.",
    read: "This read comes before a write, on a handle that may read a replica, so the write can carry what a stale read decided. Type the handle `PrimaryCoreDb` (from `primaryCoreDb()`), and the compiler will ask the same of every caller.",
    handOff:
      "This call comes before a write, and is given a handle that may read a replica, so the write can carry what a stale read decided. Type the handle `PrimaryCoreDb` (from `primaryCoreDb()`), and the compiler will ask the same of every caller.",
    helper:
      "This call comes before a write, and the function it calls reads through a handle it was not passed, which may read a replica, so the write can carry what a stale read decided. Pass that function the handle, typed `PrimaryCoreDb` (from `primaryCoreDb()`).",
  },
};

export const batchPrimaryReads: Rule.RuleModule = {
  meta,
  create: (context) =>
    typedListener(context, (program, sourceFile, report) => {
      const checks = createChecks(program.getTypeChecker());
      const seen = new Set<ts.Node>();
      const visit = (node: ts.Node): void => {
        const isWrite =
          (ts.isCallExpression(node) && checks.isWriteBatch(node)) ||
          (ts.isAwaitExpression(node) && checks.isSingleWrite(node));
        if (isWrite) checkBefore(checks, node, seen, report);
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }),
};
