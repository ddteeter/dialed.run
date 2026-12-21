/**
 * Which module-scope constants the codemod converts, and which it leaves
 * for a hand edit with the reason (design 373).
 *
 * The work list is the rule's own (`scope.ts`): every site in a target
 * file. A constant that reads a converted one while its module loads
 * converts with it, to a fixed point, in the target files and in the
 * test files that follow them. A constant is refused when a function
 * that builds it afresh would not behave as the one value did (it is
 * changed in place, compared by identity, used as a JSX tag), or when
 * its new name already means something where it is used.
 */
import ts from "typescript";

import { unwrap, unwrapUp } from "../../eslint/typed";

import { isBoundAt } from "./bindings";
import { moduleScopeSites } from "./scope";
import {
  isModuleConst,
  roleOf,
  usesOfConstants,
  type Use,
  type Uses,
} from "./uses";

export interface Change {
  readonly declaration: ts.VariableDeclaration;
  /**
  The constant's name.
  */
  readonly name: string;
  /**
  The function's name: camelCase, or the same name.
  */
  readonly builder: string;
  /**
   * `value`: a function that returns the value, and every use calls it.
   * `function`: an arrow written as a declaration; its uses do not change.
   */
  readonly shape: "value" | "function";
  readonly uses: readonly Use[];
}

export interface Refusal {
  readonly node: ts.Node;
  readonly name: string;
  readonly why: string;
}

export interface Plan {
  readonly changes: readonly Change[];
  readonly refused: readonly Refusal[];
}

/**
Which files the codemod works on, asked by file.
*/
export interface Files {
  /**
  A file whose module-scope sites convert.
  */
  isTarget: (file: ts.SourceFile) => boolean;
  /**
  A test file: its constants convert when they read a converted one.
  */
  doesFollow: (file: ts.SourceFile) => boolean;
  /**
  A file never edited: generated, or an archive.
  */
  isFrozen: (file: ts.SourceFile) => boolean;
  /**
  The file's `let`s that hold a shared instance (`HOLDERS`).
  */
  holdersOf: (file: ts.SourceFile) => Readonly<Record<string, string>>;
}

const CONSTANT_CASE = /^[A-Z][A-Z0-9_]*$/u;
const STARTS_LOWER = /^[a-z_$]/u;

/**
`THEME_KEY` is `themeKey`; `DAY_S` is `dayS`.
*/
function camelCase(name: string): string {
  const [first = "", ...rest] = name.toLowerCase().split("_").filter(Boolean);
  return (
    first +
    rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("")
  );
}

/**
 * The name a constant's function takes, or `undefined` for a name that is
 * neither constant-case nor camelCase: a component or a context.
 */
export function builderName(name: string): string | undefined {
  if (CONSTANT_CASE.test(name)) return camelCase(name);
  return STARTS_LOWER.test(name) ? name : undefined;
}

function isReserved(name: string): boolean {
  return (
    ts.identifierToKeywordKind(ts.factory.createIdentifier(name)) !== undefined
  );
}

function isFunctionValue(expression: ts.Expression): boolean {
  const at = unwrap(expression);
  return ts.isArrowFunction(at) || ts.isFunctionExpression(at);
}

/**
Methods that change the collection they are called on.
*/
const CHANGES_IN_PLACE = new Set([
  "add",
  "clear",
  "copyWithin",
  "delete",
  "fill",
  "pop",
  "push",
  "reverse",
  "set",
  "shift",
  "sort",
  "splice",
  "unshift",
]);

/**
Methods that look their argument up by identity.
*/
const FINDS_BY_IDENTITY = new Set([
  "delete",
  "get",
  "has",
  "includes",
  "indexOf",
  "lastIndexOf",
  "set",
  "toBe",
]);

/**
Methods of a regex that move its `lastIndex` under `g` or `y`.
*/
const KEEPS_ITS_PLACE = new Set(["exec", "test"]);

const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

/**
 * The expression a use stands for: `ns.X` for the name in it, and through
 * any wrapper that changes only its type.
 */
function expressionOf(use: ts.Identifier): ts.Expression {
  const parent = use.parent;
  const isMember = ts.isPropertyAccessExpression(parent) && parent.name === use;
  const at = unwrapUp(isMember ? parent : use);
  return ts.isExpression(at) ? at : use;
}

/**
The method called on `expression`, when it is the receiver of a call.
*/
function methodCalledOn(expression: ts.Node): string | undefined {
  const access = expression.parent;
  if (
    !ts.isPropertyAccessExpression(access) ||
    access.expression !== expression
  ) {
    return undefined;
  }
  const call = access.parent;
  return ts.isCallExpression(call) && call.expression === access
    ? access.name.text
    : undefined;
}

function isAssignment(node: ts.Node, target: ts.Node): boolean {
  if (!ts.isBinaryExpression(node) || node.left !== target) return false;
  const operator: number = node.operatorToken.kind;
  const first: number = ts.SyntaxKind.FirstAssignment;
  const last: number = ts.SyntaxKind.LastAssignment;
  return operator >= first && operator <= last;
}

const STEPS = new Set([
  ts.SyntaxKind.PlusPlusToken,
  ts.SyntaxKind.MinusMinusToken,
]);

/**
Whether `node` is `target++`, `--target` and the like.
*/
function isStep(node: ts.Node, target: ts.Node): boolean {
  return (
    (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
    node.operand === target &&
    STEPS.has(node.operator)
  );
}

/**
The member read from `expression`: `X.a` or `X[0]` for `X`.
*/
function memberOf(expression: ts.Node): ts.Node | undefined {
  const access = expression.parent;
  const isMember =
    (ts.isPropertyAccessExpression(access) ||
      ts.isElementAccessExpression(access)) &&
    access.expression === expression;
  return isMember ? access : undefined;
}

function isAssignedThrough(expression: ts.Node): boolean {
  const access = memberOf(expression);
  if (access === undefined) return false;
  const outer = access.parent;
  return (
    ts.isDeleteExpression(outer) ||
    isAssignment(outer, access) ||
    isStep(outer, access)
  );
}

/**
 * Whether a use changes the value it reads, or something the value
 * holds: `X.push(…)`, `X.rows.push(…)`, `X.a = 1`, `X.a.b = 1`, `X.n++`.
 */
function isChangedInPlace(use: ts.Identifier): boolean {
  let at: ts.Node | undefined = expressionOf(use);
  while (at !== undefined) {
    const method = methodCalledOn(at);
    if (method !== undefined && CHANGES_IN_PLACE.has(method)) return true;
    if (isAssignedThrough(at)) return true;
    at = memberOf(at);
  }
  return false;
}

function isComparedByIdentity(use: ts.Identifier): boolean {
  const expression = expressionOf(use);
  const parent = expression.parent;
  if (ts.isBinaryExpression(parent)) {
    return EQUALITY.has(parent.operatorToken.kind);
  }
  if (ts.isCaseClause(parent)) return true;
  if (!ts.isCallExpression(parent)) return false;
  const callee = parent.expression;
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const at = parent.arguments.indexOf(expression);
  return (
    (at === 0 && FINDS_BY_IDENTITY.has(callee.name.text)) ||
    (at !== -1 && callee.getText() === "Object.is")
  );
}

const PRIMITIVE =
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Null;

function isPrimitive(type: ts.Type): boolean {
  const parts = type.isUnion() ? type.types : [type];
  return parts.every((part) => (part.flags & PRIMITIVE) !== 0);
}

/**
 * The flags of a regex written as a literal or built with `RegExp`, as
 * far as they can be read: flags that are not a string literal may hold
 * anything, so they count as `g`.
 */
function regexFlags(initializer: ts.Expression): string | undefined {
  const at = unwrap(initializer);
  if (ts.isRegularExpressionLiteral(at)) {
    return at.text.slice(at.text.lastIndexOf("/") + 1);
  }
  const isBuilt =
    (ts.isNewExpression(at) || ts.isCallExpression(at)) &&
    at.expression.getText() === "RegExp";
  if (!isBuilt) return undefined;
  const flags = at.arguments?.[1];
  if (flags === undefined) return "";
  return ts.isStringLiteralLike(flags) ? flags.text : "g";
}

function isStatefulRegex(initializer: ts.Expression): boolean {
  const flags = regexFlags(initializer);
  return flags !== undefined && (flags.includes("g") || flags.includes("y"));
}

/**
Calls that answer differently each time, so a value read from one at
load is one value for the life of the module.
*/
const ANSWERS_ONCE = new Set([
  "Date.now",
  "Math.random",
  "Symbol",
  "crypto.getRandomValues",
  "crypto.randomUUID",
  "performance.now",
]);

/**
 * Whether a value is read from the clock, from chance, or is a new
 * symbol, outside any function it holds: built on call, it would differ
 * from one call to the next.
 */
function isReadOnce(node: ts.Node): boolean {
  if (ts.isFunctionLike(node)) return false;
  if (
    ts.isCallExpression(node) &&
    ANSWERS_ONCE.has(node.expression.getText())
  ) {
    return true;
  }
  const isNow =
    ts.isNewExpression(node) &&
    node.expression.getText() === "Date" &&
    (node.arguments ?? []).length === 0;
  return (
    isNow || (ts.forEachChild(node, (child) => isReadOnce(child)) ?? false)
  );
}

function doesReadItsPlace(use: ts.Identifier): boolean {
  const expression = expressionOf(use);
  const method = methodCalledOn(expression);
  if (method !== undefined) return KEEPS_ITS_PLACE.has(method);
  const access = expression.parent;
  return (
    ts.isPropertyAccessExpression(access) && access.name.text === "lastIndex"
  );
}

/**
What a refusal check reads.
*/
interface Candidate {
  readonly declaration: ts.VariableDeclaration;
  readonly initializer: ts.Expression;
  readonly name: string;
  readonly uses: readonly Use[];
  readonly names: readonly ts.Identifier[];
  readonly type: ts.Type;
}

/**
One reason a constant is left for a hand edit, and when it holds.
*/
interface Check {
  readonly why: string;
  readonly isSo: (candidate: Candidate, files: Files) => boolean;
}

const CHECKS: readonly Check[] = [
  {
    why: "it shares its statement with another declaration",
    isSo: ({ declaration }) =>
      ts.isVariableDeclarationList(declaration.parent) &&
      declaration.parent.declarations.length > 1,
  },
  {
    why: "it is a function typed by its annotation: write it as a declaration",
    isSo: ({ declaration, initializer }) =>
      isFunctionValue(initializer) && declaration.type !== undefined,
  },
  {
    why: "its value is a function: write a declaration that forwards to it",
    isSo: ({ initializer, type }) =>
      !isFunctionValue(initializer) && type.getCallSignatures().length > 0,
  },
  {
    why: "it is used as a JSX tag, which needs one identity",
    isSo: ({ uses }) => uses.some((use) => roleOf(use) === "tag"),
  },
  {
    why: "it names a key in a type",
    isSo: ({ uses }) => uses.some((use) => roleOf(use) === "key"),
  },
  {
    why: "a file the codemod leaves alone uses it",
    isSo: ({ uses }, files) =>
      uses.some((use) => files.isFrozen(use.getSourceFile())),
  },
  {
    why: "it is changed in place, so it needs one instance",
    isSo: ({ names }) => names.some((use) => isChangedInPlace(use)),
  },
  {
    why: "it is compared or looked up by identity",
    isSo: ({ names, type }) =>
      !isPrimitive(type) && names.some((use) => isComparedByIdentity(use)),
  },
  {
    why: "it is read once as the module loads (the clock, chance or a new symbol)",
    isSo: ({ initializer }) => isReadOnce(initializer),
  },
  {
    why: "its regex keeps a place between calls (g or y with exec or test)",
    isSo: ({ initializer, names }) =>
      isStatefulRegex(initializer) &&
      names.some((use) => doesReadItsPlace(use)),
  },
];

function isIdentifierUse(use: Use): use is ts.Identifier {
  return ts.isIdentifier(use);
}

/**
The name a specifier binds in its file, when that is the constant's own.
*/
function doesBindOwnName(use: Use, name: string): boolean {
  return ts.isImportSpecifier(use) && use.name.text === name;
}

/**
 * The module-scope constant whose initializer runs `use` while its module
 * loads: no function stands between them.
 */
function loadTimeReaderOf(use: Use): ts.VariableDeclaration | undefined {
  for (let at: ts.Node = use; !ts.isSourceFile(at); at = at.parent) {
    if (ts.isFunctionLike(at) || ts.isClassLike(at)) return undefined;
    if (isModuleConst(at)) return at;
  }
  return undefined;
}

class Planner {
  /**
  The new top-level names each file will hold, and whose they are.
  */
  private readonly claimed = new Map<
    ts.SourceFile,
    Map<string, ts.VariableDeclaration>
  >();
  private readonly decided = new Set<ts.Node>();
  readonly changes: Change[] = [];
  readonly refused: Refusal[] = [];

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly uses: Uses,
    private readonly files: Files,
  ) {}

  /**
  Whether `builder` already means something where the constant is used.
  */
  private doesCollide(candidate: Candidate, builder: string): boolean {
    return (
      isBoundAt(candidate.declaration, builder) ||
      candidate.uses.some((use) => isBoundAt(use, builder))
    );
  }

  private claimsIn(file: ts.SourceFile): Map<string, ts.VariableDeclaration> {
    const known = this.claimed.get(file);
    if (known !== undefined) return known;
    const table = new Map<string, ts.VariableDeclaration>();
    this.claimed.set(file, table);
    return table;
  }

  /**
   * Takes `builder` in every file that will hold it at its top level.
   * False when another converted constant already took it in one.
   */
  private canClaim(candidate: Candidate, builder: string): boolean {
    const tables = [
      candidate.declaration.getSourceFile(),
      ...candidate.uses
        .filter((use) => doesBindOwnName(use, candidate.name))
        .map((use) => use.getSourceFile()),
    ].map((file) => this.claimsIn(file));
    const isFree = tables.every((table) => {
      const owner = table.get(builder);
      return owner === undefined || owner === candidate.declaration;
    });
    if (isFree) {
      for (const table of tables) table.set(builder, candidate.declaration);
    }
    return isFree;
  }

  /**
  Why the constant cannot take `builder` as its new name, if it cannot.
  */
  private whyNotNamed(
    candidate: Candidate,
    builder: string,
  ): string | undefined {
    if (isReserved(builder)) return `its new name, ${builder}, is a keyword`;
    if (this.doesCollide(candidate, builder)) {
      return `its new name, ${builder}, already means something where it is used`;
    }
    return this.canClaim(candidate, builder)
      ? undefined
      : `another constant in a file that uses it also becomes ${builder}`;
  }

  /**
  Why the constant is left for a hand edit, if it is.
  */
  private whyRefused(
    candidate: Candidate,
    builder: string,
  ): string | undefined {
    const symbol = this.checker.getSymbolAtLocation(candidate.declaration.name);
    if (symbol?.declarations?.length !== 1) {
      return "it shares its name with a type";
    }
    const why = CHECKS.find((check) => check.isSo(candidate, this.files))?.why;
    return why !== undefined || builder === candidate.name
      ? why
      : this.whyNotNamed(candidate, builder);
  }

  private candidateOf(
    declaration: ts.VariableDeclaration,
  ): Candidate | undefined {
    const { initializer, name } = declaration;
    if (initializer === undefined || !ts.isIdentifier(name)) return undefined;
    const uses = this.uses.get(declaration) ?? [];
    return {
      declaration,
      initializer,
      name: name.text,
      uses,
      names: uses.filter((use) => isIdentifierUse(use)),
      type: this.checker.getTypeAtLocation(name),
    };
  }

  refuse(node: ts.Node, name: string, why: string): void {
    this.decided.add(node);
    this.refused.push({ node, name, why });
  }

  isDecided(declaration: ts.VariableDeclaration): boolean {
    return this.decided.has(declaration);
  }

  /**
   * Decides one constant: a change, or a refusal. Returns the change so
   * the caller can follow what reads it.
   */
  consider(declaration: ts.VariableDeclaration): Change | undefined {
    const candidate = this.candidateOf(declaration);
    if (candidate === undefined) return undefined;
    const isFunction = isFunctionValue(candidate.initializer);
    // An arrow keeps its name: only its declaration changes.
    const builder = isFunction ? candidate.name : builderName(candidate.name);
    const why =
      builder === undefined
        ? "its name is a component's or a context's"
        : this.whyRefused(candidate, builder);
    if (builder === undefined || why !== undefined) {
      this.refuse(declaration, candidate.name, why ?? "");
      return undefined;
    }
    const change: Change = {
      declaration,
      name: candidate.name,
      builder,
      shape: isFunction ? "function" : "value",
      uses: candidate.uses,
    };
    this.decided.add(declaration);
    this.changes.push(change);
    return change;
  }

  /**
   * The constants that read `change` while their module loads, in the
   * files that convert: each must convert too, or it calls the new
   * function at load and its mutants stay static.
   */
  readersOf(change: Change): ts.VariableDeclaration[] {
    if (change.shape === "function") return [];
    return change.uses.flatMap((use) => {
      const reader = loadTimeReaderOf(use);
      if (reader === undefined || this.isDecided(reader)) return [];
      const file = reader.getSourceFile();
      return this.files.isTarget(file) || this.files.doesFollow(file)
        ? [reader]
        : [];
    });
  }
}

/**
The plan for the target files among `sources`, which is every file read.
*/
export function planChanges(
  checker: ts.TypeChecker,
  sources: readonly ts.SourceFile[],
  files: Files,
): Plan {
  const planner = new Planner(
    checker,
    usesOfConstants(checker, sources),
    files,
  );
  const queue: Change[] = [];
  const take = (declaration: ts.VariableDeclaration): void => {
    const change = planner.consider(declaration);
    if (change !== undefined) queue.push(change);
  };
  const targets = sources.filter((file) => files.isTarget(file));
  for (const source of targets) {
    const sites = moduleScopeSites(source, files.holdersOf(source));
    for (const site of sites) {
      // A destructuring is a module constant with no one name to call.
      if (isModuleConst(site.node) && ts.isIdentifier(site.node.name)) {
        take(site.node);
      } else {
        planner.refuse(site.node, site.name, `it is a ${site.what}`);
      }
    }
  }
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const reader of planner.readersOf(next)) {
      if (!planner.isDecided(reader)) take(reader);
    }
  }
  return { changes: planner.changes, refused: planner.refused };
}
