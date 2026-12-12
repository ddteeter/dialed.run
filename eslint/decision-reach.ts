/**
 * Which listed predicates (`./decision-predicates.ts`) a piece of code
 * reaches: named in it, or in whatever it names, followed by declaration
 * through the program. A `const` reads as what it was given, a function
 * as its body, and a listed predicate as itself, without looking inside.
 *
 * It over-reads on purpose. Anything named counts, called or not, so a
 * predicate handed on as a value is still reached. What it cannot follow
 * is a function that arrives as a parameter or through an interface.
 */
import ts from "typescript";

import { DECISION_PREDICATES } from "./decision-predicates.ts";
import { valueDeclarationOf } from "./typed.ts";

type Reach = ReadonlySet<string>;

const NONE: Reach = new Set();

/**
One memo per program, so a helper many files reach is read once.
*/
const memos = new WeakMap<ts.Program, Map<ts.Node, Reach>>();

function memoFor(program: ts.Program): Map<ts.Node, Reach> {
  const known = memos.get(program);
  if (known !== undefined) return known;
  const made = new Map<ts.Node, Reach>();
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

export function decisionReach(program: ts.Program): (node: ts.Node) => Reach {
  const checker = program.getTypeChecker();
  const memo = memoFor(program);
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
    const found = reachIn(body);
    open.delete(declaration);
    if (cuts === cutsBefore || open.size === 0) memo.set(declaration, found);
    return found;
  }

  function reachIn(node: ts.Node): Reach {
    const found = new Set<string>();
    const visit = (current: ts.Node): void => {
      if (ts.isIdentifier(current)) {
        const declaration = valueDeclarationOf(checker, current);
        // A name where it is declared reads as itself, and its own
        // initializer or body is walked below.
        const isOwnName =
          declaration !== undefined && nameOf(declaration) === current;
        if (declaration !== undefined && !isOwnName) {
          for (const name of reachOf(declaration)) found.add(name);
        }
      }
      ts.forEachChild(current, visit);
    };
    visit(node);
    return found;
  }

  return reachIn;
}
