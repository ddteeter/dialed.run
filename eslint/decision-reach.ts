/**
 * Which listed predicates (`./decision-predicates.ts`) a piece of code
 * reaches: named in it, or in whatever it names, followed by declaration
 * through the program. A `const` reads as what it was given, a function
 * as its body, and a listed predicate as itself, without looking inside.
 *
 * It over-reads on purpose. Anything named counts, called or not, so a
 * predicate handed on as a value is still reached. What it cannot follow
 * is a function that arrives as a parameter or through an interface.
 *
 * There are two readings. What a read `asked` goes through an `await`:
 * a helper that awaits a query asked what the query asked. What a write
 * is `held` to stops at one: an awaited value is rows, an answer already
 * given, so a write that only uses the id of a row an earlier query
 * returned does not ask that query's predicate again.
 */
import ts from "typescript";

import { DECISION_PREDICATES } from "./decision-predicates.ts";
import { valueDeclarationOf } from "./typed.ts";

type Reach = ReadonlySet<string>;

const NONE: Reach = new Set();

/**
 * One memo per program and reading, so a helper many files reach is read
 * once.
 */
interface Memos {
  readonly asked: Map<ts.Node, Reach>;
  readonly held: Map<ts.Node, Reach>;
}

const memos = new WeakMap<ts.Program, Memos>();

function memosFor(program: ts.Program): Memos {
  const known = memos.get(program);
  if (known !== undefined) return known;
  const made: Memos = { asked: new Map(), held: new Map() };
  memos.set(program, made);
  return made;
}

function isConst(declaration: ts.VariableDeclaration): boolean {
  return (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;
}

/**
What a declaration reads as: a function's body, or what a name was given.
*/
function readAs(declaration: ts.Node): ts.Node | undefined {
  if (declaration.getSourceFile().isDeclarationFile) return undefined;
  if (
    ts.isFunctionDeclaration(declaration) ||
    ts.isMethodDeclaration(declaration)
  ) {
    return declaration.body;
  }
  if (ts.isVariableDeclaration(declaration)) {
    return isConst(declaration) ? declaration.initializer : undefined;
  }
  return ts.isPropertyAssignment(declaration)
    ? declaration.initializer
    : undefined;
}

/**
The name a declaration this module reads is declared under.
*/
function nameOf(declaration: ts.Node): ts.Node | undefined {
  return ts.isFunctionDeclaration(declaration) ||
    ts.isMethodDeclaration(declaration) ||
    ts.isVariableDeclaration(declaration) ||
    ts.isPropertyAssignment(declaration)
    ? declaration.name
    : undefined;
}

/**
The listed predicate a declaration is, by its name and its file.
*/
function listedAs(declaration: ts.Node): string | undefined {
  const name = nameOf(declaration);
  if (name === undefined || !ts.isIdentifier(name)) return undefined;
  const file = declaration.getSourceFile().fileName;
  const row = DECISION_PREDICATES.find(
    (predicate) =>
      predicate.name === name.text && file.endsWith(`/${predicate.file}`),
  );
  return row && (row.standsFor ?? row.name);
}

/**
 * One reading of the program: `doesReadAwaited` says whether what is
 * awaited is read (what a read asked) or left as the value it is (what a
 * write is held to).
 */
function reading(
  checker: ts.TypeChecker,
  memo: Map<ts.Node, Reach>,
  doesReadAwaited: boolean,
): (root: ts.Node) => Reach {
  /**
  The declarations being read now, and how often a read met one of them.
  */
  const open = new Set<ts.Node>();
  let cuts = 0;

  /**
   * A result is kept only when it is whole: a read that met a declaration
   * still being read (a cycle of calls) left that one's share out, so it
   * is read again next time, unless it is the read that started it all.
   */
  function reachOf(declaration: ts.Node): Reach {
    const listed = listedAs(declaration);
    if (listed !== undefined) return new Set([listed]);
    const known = memo.get(declaration);
    if (known !== undefined) return known;
    const body = readAs(declaration);
    if (body === undefined) return NONE;
    if (open.has(declaration)) {
      cuts += 1;
      return NONE;
    }
    open.add(declaration);
    const cutsBefore = cuts;
    const found = new Set<string>();
    collect(body, found);
    open.delete(declaration);
    if (cuts === cutsBefore || open.size === 0) memo.set(declaration, found);
    return found;
  }

  function collect(node: ts.Node, found: Set<string>): void {
    if (!doesReadAwaited && ts.isAwaitExpression(node)) return;
    if (ts.isIdentifier(node)) {
      const declaration = valueDeclarationOf(checker, node);
      // A name where it is declared reads as itself, and its own
      // initializer or body is walked below.
      const isOwnName =
        declaration !== undefined && nameOf(declaration) === node;
      if (declaration !== undefined && !isOwnName) {
        for (const name of reachOf(declaration)) found.add(name);
      }
    }
    ts.forEachChild(node, (child) => {
      collect(child, found);
    });
  }

  // The root is the statement itself, an `await` as often as not, so the
  // reading starts under it.
  return (root) => {
    const found = new Set<string>();
    ts.forEachChild(root, (child) => {
      collect(child, found);
    });
    return found;
  };
}

/**
What a read asked, and what a write is held to (the header says how they differ).
*/
export function decisionReach(program: ts.Program): {
  readonly asked: (read: ts.Node) => Reach;
  readonly held: (write: ts.Node) => Reach;
} {
  const checker = program.getTypeChecker();
  const { asked, held } = memosFor(program);
  return {
    asked: reading(checker, asked, true),
    held: reading(checker, held, false),
  };
}
