/**
 * What the batch rules share: telling a drizzle handle, a batch that
 * writes and a single awaited write from their types, so a queue's
 * `.batch()` or an R2 `.delete()` is never taken for one.
 */
import ts from "typescript";

import {
  builtAs,
  enclosingFunction,
  unwrap,
  type FunctionLike,
} from "./typed.ts";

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
A use of a handle: the handle's own expression, and the method called.
*/
export interface Use {
  readonly handle: ts.Expression;
  readonly method: string;
}

function isAsync(fn: FunctionLike | undefined): boolean {
  const modifiers =
    fn !== undefined && ts.canHaveModifiers(fn) ? ts.getModifiers(fn) : [];
  return (modifiers ?? []).some(
    (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
  );
}

export function d1Writes(checker: ts.TypeChecker) {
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
   * The statement a node runs: what an `await` awaits, and what an async
   * function hands back, which is awaited for it. A drizzle builder is a
   * thenable, so `return db.insert(t)…` in an async function runs it,
   * as `async () => db.insert(t)…` does.
   */
  function ranAt(node: ts.Node): ts.Expression | undefined {
    if (ts.isAwaitExpression(node)) return node.expression;
    if (ts.isReturnStatement(node)) {
      return isAsync(enclosingFunction(node)) ? node.expression : undefined;
    }
    // The file is the one node with nothing above it.
    if (ts.isSourceFile(node)) return undefined;
    const { parent } = node;
    const isBody =
      ts.isArrowFunction(parent) && parent.body === node && isAsync(parent);
    return isBody && ts.isExpression(node) ? node : undefined;
  }

  /**
   * A single statement that writes, where it runs: `await db.insert(t)…`.
   * A builder held in a `const` reads as what the `const` was given, so
   * `const filing = db.insert(t)….returning(); await filing` is the write
   * it runs, whatever type `.returning()` left it.
   */
  function isSingleWrite(node: ts.Node): boolean {
    const ran = ranAt(node);
    if (ran === undefined) return false;
    const awaited = builtAs(checker, unwrap(ran));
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
  A write that runs at this node: a batch that writes, or a single statement.
  */
  function isWriteAt(node: ts.Node): boolean {
    return (
      (ts.isCallExpression(node) && isWriteBatch(node)) || isSingleWrite(node)
    );
  }

  return {
    property,
    isHandleType,
    isSelectType,
    useOf,
    isWriteBatch,
    isSingleWrite,
    isWriteAt,
  };
}

export type D1Writes = ReturnType<typeof d1Writes>;
