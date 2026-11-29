/**
 * `dialed/batch-primary-reads`: what a function reads before a batch that
 * writes, it reads from the primary (design 277 §1b).
 *
 * Inside a request `coreDb()` may read a replica (D-123), and a batch
 * cannot branch on its own results, so whatever a read before it decided
 * is written either way. A stale read then writes a stale decision. The
 * primary handle has a type of its own, `PrimaryCoreDb`, which only
 * `primaryCoreDb()` hands out, and this rule asks for it in two places
 * before a batch that writes:
 *
 * - a drizzle read that is awaited (`await db.select()…`, or a batch of
 *   selects);
 * - an async call that is passed a handle, alone or in an object, since
 *   what it reads with it cannot be seen from here.
 *
 * The fix is to type the function's handle `PrimaryCoreDb`. The compiler
 * then asks the same of every caller, up to the one that makes the handle,
 * which is how the rule reaches a read in another file. Outside a request
 * every handle is the primary already, so there only the type changes.
 *
 * Not held: a batch of selects only, a select built but not awaited (a
 * subquery inside the batch), and anything after the batch.
 *
 * What it cannot see: a decision read by the caller and passed in as a
 * value, and a race on the primary itself. Only a condition in the SQL
 * stops those (`guarded()`, `.claude/rules/server.md`).
 */
import type { Rule } from "eslint";
import ts from "typescript";

import {
  enclosingFunction,
  isNamedHelper,
  typedListener,
  unwrap,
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
 * The code that runs before a batch: its function, and, while that is a
 * callback written in place, the function the callback is written in.
 */
function scopeOf(batch: ts.CallExpression): ts.Node {
  let fn = enclosingFunction(batch);
  for (;;) {
    if (fn === undefined) return batch.getSourceFile();
    if (isNamedHelper(fn)) return fn;
    const outer = enclosingFunction(fn);
    if (outer === undefined) return fn;
    fn = outer;
  }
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
  function isReplicaHandOff(call: ts.CallExpression): boolean {
    const result = checker.getTypeAtLocation(call);
    if (result.getSymbol()?.getName() !== "Promise") return false;
    return call.arguments.some((argument) => {
      const type = checker.getTypeAtLocation(argument);
      return isReplicaHandle(type) || isCarryingReplica(type);
    });
  }

  return { isWriteBatch, isReplicaRead, isReplicaHandOff };
}

type Checks = ReturnType<typeof createChecks>;

/**
Reports every replica read and hand-off that comes before `batch`.
*/
function checkBefore(
  checks: Checks,
  batch: ts.CallExpression,
  seen: Set<ts.Node>,
  report: Report,
): void {
  const end = batch.getStart();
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
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(scopeOf(batch));
}

const meta: Rule.RuleMetaData = {
  type: "problem",
  docs: {
    description:
      "What a function reads before a batch that writes, it reads from the primary (design 277).",
  },
  schema: [],
  messages: {
    noTypes:
      "dialed/batch-primary-reads needs type information: run it with typed linting.",
    read: "This read comes before a batch that writes, on a handle that may read a replica, so the batch can write what a stale read decided. Type the handle `PrimaryCoreDb` (from `primaryCoreDb()`), and the compiler will ask the same of every caller.",
    handOff:
      "This call comes before a batch that writes, and is given a handle that may read a replica, so the batch can write what a stale read decided. Type the handle `PrimaryCoreDb` (from `primaryCoreDb()`), and the compiler will ask the same of every caller.",
  },
};

export const batchPrimaryReads: Rule.RuleModule = {
  meta,
  create: (context) =>
    typedListener(context, (program, sourceFile, report) => {
      const checks = createChecks(program.getTypeChecker());
      const seen = new Set<ts.Node>();
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && checks.isWriteBatch(node)) {
          checkBefore(checks, node, seen, report);
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }),
};
