/**
 * Rule 04 · one `<h1>`, checked from every component (#1364), not only
 * from the routes `one-h1-per-route.test.ts` follows. Two components that
 * each write an h1 pass that test until a route mounts both, so a screen
 * still being built, or one a route has yet to render, can carry two.
 *
 * **Per component, and per render.** A file often holds several components
 * that never render together (`SystemState.tsx` has three screens, one h1
 * each), and a component often draws one of two screens (an early return
 * for the root crash, the router's band otherwise). A count per file, or
 * one that adds both arms of a branch, calls either of those two. So this
 * reads each file with the TypeScript compiler:
 *
 * - A component is a top-level function, or a `const` arrow or function,
 *   with a capital name.
 * - Its headings are its own `<h1>` and `<Page title>`, plus those of
 *   every component it renders, found in its own file, through a relative
 *   import, or through a barrel's re-export.
 * - Where it can draw one thing or another (a ternary, an `if`, two
 *   `return`s, an object of screens to pick from), it holds the largest,
 *   not all of them.
 * - `<Page>` is counted at the call site and not followed, for the reason
 *   the route test gives: it writes its h1 only when given a title.
 *
 * In the `node` project because it reads `src/` from disk.
 */
import { readFileSync } from "node:fs";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  HEADED_BY_ITS_SHEET,
  isNotFollowed,
  STANDS_IN_FOR_THE_SCREEN,
} from "./headings";

/**
 * Where a name a file uses comes from: a relative module and the name it
 * exports there.
 */
type Imported = Readonly<{ from: string; name: string }>;

/**
 * A component's function: one with a body.
 */
type Fn = ts.FunctionLikeDeclaration;

type Parsed = Readonly<{
  components: ReadonlyMap<string, Fn>;
  imports: ReadonlyMap<string, Imported>;
  reexports: ReadonlyMap<string, Imported>;
  starFrom: readonly string[];
}>;

/**
 * What a tag names: the headings that component's tree holds.
 */
type Follow = (tag: string) => string[];

const CAPITAL = /^[A-Z]/u;

function tagName(node: ts.JsxOpeningLikeElement): string {
  return ts.isIdentifier(node.tagName) ? node.tagName.text : "";
}

function hasTitle(node: ts.JsxOpeningLikeElement): boolean {
  return node.attributes.properties.some(
    (property) =>
      ts.isJsxAttribute(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === "title",
  );
}

/**
 * The longest of `lists`: what one of several alternatives can draw.
 */
function largest(lists: readonly string[][]): string[] {
  let most: string[] = [];
  for (const list of lists) if (list.length > most.length) most = list;
  return most;
}

/**
 * A function with a body: a declaration, an arrow, a function expression
 * or a method.
 */
function isFn(node: ts.Node): node is Fn {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isMethodDeclaration(node)
  );
}

/**
 * The `return`s of `fn` itself, not of a function inside it.
 */
function returnsOf(fn: Fn): ts.ReturnStatement[] {
  const found: ts.ReturnStatement[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isReturnStatement(node)) found.push(node);
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn, visit);
  return found;
}

type Weigh = (node: ts.Node) => string[];

function sumOfChildren(node: ts.Node, weigh: Weigh): string[] {
  const found: string[] = [];
  ts.forEachChild(node, (child) => {
    found.push(...weigh(child));
  });
  return found;
}

type Branching = Readonly<{
  condition: ts.Node | undefined;
  branches: readonly ts.Node[];
}>;

/**
 * Where a node draws one thing or another: a ternary, an `if`, or a table
 * of screens (`pages[section]`) it picks one from. `undefined` for any
 * other node.
 */
function branching(node: ts.Node): Branching | undefined {
  if (ts.isConditionalExpression(node)) {
    return {
      condition: node.condition,
      branches: [node.whenTrue, node.whenFalse],
    };
  }
  if (ts.isIfStatement(node)) {
    const otherwise = node.elseStatement;
    return {
      condition: node.expression,
      branches:
        otherwise === undefined
          ? [node.thenStatement]
          : [node.thenStatement, otherwise],
    };
  }
  return ts.isObjectLiteralExpression(node)
    ? { condition: undefined, branches: node.properties }
    : undefined;
}

/**
 * A tag's own heading, where `at` names the component writing it.
 */
function ownHeading(node: ts.JsxOpeningLikeElement, at: string): string[] {
  const tag = tagName(node);
  if (tag === "h1") return [`${at} <h1>`];
  return tag === "Page" && hasTitle(node) ? [`${at} <Page title>`] : [];
}

/**
 * The headings `fn` renders at most at once, where `at` names it.
 */
function weighFunction(fn: Fn, at: string, follow: Follow): string[] {
  const weigh: Weigh = (node) => {
    if (isFn(node)) return weighFunction(node, at, follow);
    // A function's returns are its alternatives, weighed below.
    if (ts.isReturnStatement(node) || ts.isFunctionLike(node)) return [];
    const split = branching(node);
    if (split !== undefined) {
      const condition =
        split.condition === undefined ? [] : weigh(split.condition);
      const each = split.branches.map((branch) => weigh(branch));
      return [...condition, ...largest(each)];
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = tagName(node);
      // `Page` is counted at the call site and never followed into.
      const child = tag === "Page" || !CAPITAL.test(tag) ? [] : follow(tag);
      return [...ownHeading(node, at), ...child, ...sumOfChildren(node, weigh)];
    }
    return sumOfChildren(node, weigh);
  };
  const body = fn.body;
  if (body === undefined) return [];
  if (!ts.isBlock(body)) return weigh(body);
  const returned = returnsOf(fn).map((statement) =>
    statement.expression === undefined ? [] : weigh(statement.expression),
  );
  return [...weigh(body), ...largest(returned)];
}

/**
 * A top-level declaration's components: `function Name`, and `const Name`
 * bound to an arrow or a function.
 */
function componentsOf(statement: ts.Statement): (readonly [string, Fn])[] {
  if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
    return [[statement.name.text, statement]];
  }
  if (!ts.isVariableStatement(statement)) return [];
  return statement.declarationList.declarations.flatMap((declaration) =>
    ts.isIdentifier(declaration.name) &&
    declaration.initializer !== undefined &&
    (ts.isArrowFunction(declaration.initializer) ||
      ts.isFunctionExpression(declaration.initializer))
      ? [[declaration.name.text, declaration.initializer] as const]
      : [],
  );
}

function specifierOf(node: ts.Expression | undefined): string {
  return node !== undefined && ts.isStringLiteral(node) ? node.text : "";
}

function readImports(
  statement: ts.ImportDeclaration,
  into: Map<string, Imported>,
): void {
  const from = specifierOf(statement.moduleSpecifier);
  const bindings = statement.importClause?.namedBindings;
  if (
    bindings === undefined ||
    !ts.isNamedImports(bindings) ||
    !from.startsWith(".")
  ) {
    return;
  }
  for (const element of bindings.elements) {
    const name = (element.propertyName ?? element.name).text;
    into.set(element.name.text, { from, name });
  }
}

function readExports(
  statement: ts.ExportDeclaration,
  reexports: Map<string, Imported>,
  starFrom: string[],
): void {
  const from = specifierOf(statement.moduleSpecifier);
  if (!from.startsWith(".")) return;
  const clause = statement.exportClause;
  if (clause === undefined) starFrom.push(from);
  else if (ts.isNamedExports(clause)) {
    for (const element of clause.elements) {
      const name = (element.propertyName ?? element.name).text;
      reexports.set(element.name.text, { from, name });
    }
  }
}

/**
 * One file's components, what it imports, and what it re-exports.
 */
function parse(path: string, source: string): Parsed {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  const components = new Map<string, Fn>();
  const imports = new Map<string, Imported>();
  const reexports = new Map<string, Imported>();
  const starFrom: string[] = [];
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) readImports(statement, imports);
    else if (ts.isExportDeclaration(statement)) {
      readExports(statement, reexports, starFrom);
    }
    for (const [name, fn] of componentsOf(statement)) {
      if (CAPITAL.test(name)) components.set(name, fn);
    }
  }
  return { components, imports, reexports, starFrom };
}

function resolveFile(
  parsed: ReadonlyMap<string, Parsed>,
  importer: string,
  specifier: string,
): string {
  const segments = importer.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "..") segments.pop();
    else if (part !== ".") segments.push(part);
  }
  const base = segments.join("/");
  return (
    [`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find(
      (candidate) => parsed.has(candidate),
    ) ?? ""
  );
}

/**
 * Where `name`, as `path` exports it, is declared: through re-exports and
 * `export *`, to the file that holds the component, keyed `path#Name`.
 * Barrels are a few levels deep at most; ten is a cycle.
 */
function declared(
  parsed: ReadonlyMap<string, Parsed>,
  start: string,
  exported: string,
): string {
  let path = start;
  let name = exported;
  for (let depth = 0; depth <= 10; depth += 1) {
    const file = parsed.get(path);
    if (file === undefined) return "";
    if (file.components.has(name)) return `${path}#${name}`;
    const named = file.reexports.get(name);
    if (named === undefined) return throughStars(parsed, path, name);
    path = resolveFile(parsed, path, named.from);
    name = named.name;
  }
  return "";
}

/**
 * `name` found through one of `path`'s `export *` lines.
 */
function throughStars(
  parsed: ReadonlyMap<string, Parsed>,
  path: string,
  name: string,
): string {
  const stars = parsed.get(path)?.starFrom ?? [];
  for (const from of stars) {
    const found = declared(parsed, resolveFile(parsed, path, from), name);
    if (found !== "") return found;
  }
  return "";
}

/**
 * Every component in `files`, keyed `path#Name`, with the headings its
 * tree holds at most at once.
 */
function headingTrees(
  files: ReadonlyMap<string, string>,
): Map<string, string[]> {
  const parsed = new Map<string, Parsed>();
  for (const [path, source] of files) parsed.set(path, parse(path, source));

  const memo = new Map<string, string[]>();
  const inProgress = new Set<string>();

  const treeOf = (key: string): string[] => {
    const [path = "", name = ""] = key.split("#", 2);
    const fn = parsed.get(path)?.components.get(name);
    if (fn === undefined || isNotFollowed(path)) return [];
    const known = memo.get(key);
    if (known !== undefined) return known;
    // A component that renders itself, through any path, adds nothing.
    if (inProgress.has(key)) return [];
    inProgress.add(key);
    const file = parsed.get(path);
    const follow: Follow = (tag) => {
      if (file?.components.has(tag) === true) return treeOf(`${path}#${tag}`);
      const imported = file?.imports.get(tag);
      if (imported === undefined) return [];
      const from = resolveFile(parsed, path, imported.from);
      return treeOf(declared(parsed, from, imported.name));
    };
    const found = weighFunction(fn, `${path} ${name}`, follow);
    inProgress.delete(key);
    memo.set(key, found);
    return found;
  };

  const trees = new Map<string, string[]>();
  for (const [path, file] of parsed) {
    for (const name of file.components.keys()) {
      const key = `${path}#${name}`;
      trees.set(key, treeOf(key));
    }
  }
  return trees;
}

/**
 * Each component whose tree holds two or more, named, so a failure says
 * which component to open as well as where its headings are written.
 */
function twoOrMore(
  trees: ReadonlyMap<string, string[]>,
): (readonly [string, string[]])[] {
  return [...trees].filter(([, found]) => found.length > 1);
}

const SOURCES = new Map(
  ts.sys
    .readDirectory("src", [".ts", ".tsx"])
    .filter((path) => !path.endsWith(".gen.ts"))
    .map((path) => [path, readFileSync(path, "utf8")] as const),
);

const TREES = headingTrees(SOURCES);

/**
 * Two headings that never render together, for a reason the source does
 * not say where this scan can read it: a component given two slots (its
 * children and a prop) that draws one or the other. Each names why, and each must
 * still be two, so a stale entry fails rather than lingering.
 */
const EXCLUSIVE: ReadonlyMap<string, string> = new Map([
  [
    "src/routes/account/$section.tsx#AccountSectionRoute",
    "AccountUnlessBehindOnTerms draws its `behind` page for a runner behind on the terms, and its children otherwise, so one of the two PickedSubPages",
  ],
  [
    "src/routes/auth/signup.tsx#SignupPage",
    "SignUpClosedHere draws its own panel when the region is closed, and its children (the form's panel) only when it is open",
  ],
]);

describe("04 · one h1 per component tree (#1364)", () => {
  it("finds the components, so the case below is not vacuous", () => {
    expect(TREES.size).toBeGreaterThan(500);
    // And follows them, past an early return, into the screen it draws.
    expect(
      TREES.get("src/modules/auth/components/SystemState.tsx#RouteFailed"),
    ).toHaveLength(1);
  });

  it("finds no component whose tree holds two headings", () => {
    expect(
      twoOrMore(TREES).filter(([key]) => !EXCLUSIVE.has(key)),
    ).toStrictEqual([]);
  });

  it("keeps only exceptions that are still two", () => {
    for (const key of EXCLUSIVE.keys()) {
      expect(TREES.get(key)).toHaveLength(2);
    }
  });

  it("counts per component, so three screens in one file pass", () => {
    const trees = headingTrees(
      new Map([
        [
          "src/a.tsx",
          'export function One() { return <h1>a</h1>; }\nexport const Two = () => <Page title="b" />;',
        ],
      ]),
    );
    expect(twoOrMore(trees)).toStrictEqual([]);
    expect(trees.get("src/a.tsx#Two")).toStrictEqual([
      "src/a.tsx Two <Page title>",
    ]);
  });

  it("weighs one branch or the other, not both", () => {
    const trees = headingTrees(
      new Map([
        [
          "src/a.tsx",
          [
            "function A() { return <h1>a</h1>; }",
            "function B() { return <h1>b</h1>; }",
            "export function Early({ x }) { if (x) return <A />; return <B />; }",
            "export const Either = ({ x }) => (x ? <A /> : <B />);",
            "export function Table({ x }) { const pages = { a: <A />, b: <B /> }; return pages[x]; }",
            "export function Both() { return <main><A /><B /></main>; }",
          ].join("\n"),
        ],
      ]),
    );
    expect(trees.get("src/a.tsx#Early")).toHaveLength(1);
    expect(trees.get("src/a.tsx#Either")).toHaveLength(1);
    expect(trees.get("src/a.tsx#Table")).toHaveLength(1);
    expect(trees.get("src/a.tsx#Both")).toStrictEqual([
      "src/a.tsx A <h1>",
      "src/a.tsx B <h1>",
    ]);
  });

  it("would notice two headings across a file, an import and a barrel", () => {
    const trees = headingTrees(
      new Map([
        ["src/x/Head.tsx", "export function Head() { return <h1>x</h1>; }"],
        ["src/x/index.ts", 'export { Head as Heading } from "./Head";'],
        [
          "src/y/Screen.tsx",
          'import { Heading } from "../x";\nfunction Own() { return <Page title="y" />; }\nexport function Screen() { return <main><Own /><Heading /><Page /></main>; }',
        ],
      ]),
    );
    expect(trees.get("src/y/Screen.tsx#Screen")).toStrictEqual([
      "src/y/Screen.tsx Own <Page title>",
      "src/x/Head.tsx Head <h1>",
    ]);
  });

  it("does not follow into a pushed page", () => {
    const pushed = [...STANDS_IN_FOR_THE_SCREEN][0] ?? "";
    const trees = headingTrees(
      new Map([
        [pushed, "export function PushPage() { return <h1>pushed</h1>; }"],
        [
          "src/modules/feed/attach/components/Screen.tsx",
          'import { PushPage } from "./PushPage";\nexport function Screen() { return <><h1>s</h1><PushPage /></>; }',
        ],
      ]),
    );
    expect(
      trees.get("src/modules/feed/attach/components/Screen.tsx#Screen"),
    ).toHaveLength(1);
  });

  it("does not follow into F laid in a sheet (#1106)", () => {
    const inSheet = [...HEADED_BY_ITS_SHEET][0] ?? "";
    const trees = headingTrees(
      new Map([
        [inSheet, "export function AddPieceInSheet() { return <h1>F</h1>; }"],
        [
          "src/modules/closet/components/Screen.tsx",
          'import { AddPieceInSheet } from "./AddPieceSheet";\nexport function Screen() { return <><h1>s</h1><AddPieceInSheet /></>; }',
        ],
      ]),
    );
    expect(
      trees.get("src/modules/closet/components/Screen.tsx#Screen"),
    ).toHaveLength(1);
  });
});
