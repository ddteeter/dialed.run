/**
 * A test file calls no production code while it is collected (#1844).
 *
 * Vitest collects a file by running its module scope, its `describe`
 * bodies and its `it.each` tables. A production function called there
 * runs before any test, so Stryker cannot tell which test covers its
 * mutants: they are static, and each one re-runs every related test
 * (design 363). One that hangs costs a shard about 34 worker-minutes
 * (#1702), and one that throws breaks collection, so the mutant is
 * recorded RuntimeError and never scored (#1703).
 *
 * The scan reads `test/` through the TypeScript compiler, because only
 * the type checker knows where a name was declared. It fails a call or a
 * `new` whose callee is declared in a `src/` file a Mutation shard
 * mutates (`scripts/mutation-shards/select.ts`, so the two cannot
 * disagree), and that runs at collection:
 *
 * - at a file's top level, or inside a function that runs at once: a
 *   `describe` body, `vi.hoisted` and `vi.mock` factories, an iterator's
 *   callback (`rows.map(…)`), an IIFE;
 * - inside a function the test file (or a helper under `test/`) declares,
 *   when that function is itself called at collection. A declared
 *   function is otherwise exempt: it runs when a test calls it.
 *
 * Bodies of `it`, `test`, `before*`, `after*` and acceptance `spec`s run
 * later and are exempt, and so is every callback the scan cannot place
 * (`vi.fn(() => …)`, `waitFor`). A callee no shard mutates (`src/env`'s
 * handles, a `functions.ts`) holds no mutants, so it is not counted.
 * `acceptance/` is not read: Stryker does not run it.
 *
 * The fix is the one design 363 used for schemas: build it on call. Move
 * the call into the `it` (or a `beforeAll`), or behind a function the
 * tests call, and give an `it.each` table the inputs rather than the
 * outputs.
 *
 * In the `node` project because it builds a TypeScript program from disk.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { isInScope, shardsOf } from "../../scripts/mutation-shards/select";
import strykerConfig from "../../stryker.conf.json";

const CONFIG = ts.getParsedCommandLineOfConfigFile(
  "tsconfig.json",
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      );
    },
  },
);

const OPTIONS: ts.CompilerOptions = { ...CONFIG?.options, noEmit: true };
const ROOT = `${process.cwd()}/`;
const TEST_ROOT = `${ROOT}test/`;

const TESTS = (CONFIG?.fileNames ?? []).filter((name) =>
  name.startsWith(TEST_ROOT),
);

const SHARDS = shardsOf(strykerConfig.mutate);

/**
Registrations whose callback runs when the test does.
*/
const RUNS_LATER = new Set([
  "it",
  "test",
  "beforeEach",
  "afterEach",
  "beforeAll",
  "afterAll",
  "spec",
]);

/**
Registrations whose callback runs while the file is collected.
*/
const RUNS_NOW = new Set(["describe", "suite"]);
const RUNS_NOW_ON_VI = new Set(["hoisted", "mock", "doMock"]);

/**
Array methods that call their callback before they return.
*/
const ITERATORS = new Set([
  "every",
  "filter",
  "find",
  "findIndex",
  "flatMap",
  "forEach",
  "from",
  "map",
  "reduce",
  "some",
  "sort",
  "toSorted",
]);

/**
 * The name a call chain starts from: `it` for `it.each(rows)(…)`,
 * `describe` for `describe.skipIf(x)(…)`.
 */
function rootName(expression: ts.Expression): string | undefined {
  let at: ts.Expression = expression;
  while (ts.isPropertyAccessExpression(at) || ts.isCallExpression(at)) {
    at = at.expression;
  }
  return ts.isIdentifier(at) ? at.text : undefined;
}

function callOf(fn: ts.Node): ts.CallExpression | undefined {
  let parent = fn.parent;
  while (ts.isParenthesizedExpression(parent)) parent = parent.parent;
  return ts.isCallExpression(parent) ? parent : undefined;
}

function isImmediateCallee(call: ts.CallExpression, fn: ts.Node): boolean {
  let callee: ts.Expression = call.expression;
  while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
  return callee === fn;
}

/**
Whether `fn`, a function inside a collected scope, runs with it.
*/
function doesRunWithItsScope(fn: ts.Node): boolean {
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
  const call = callOf(fn);
  if (call === undefined) return false;
  if (isImmediateCallee(call, fn)) return true;
  const callee = call.expression;
  const root = rootName(callee);
  if (root !== undefined && RUNS_LATER.has(root)) return false;
  if (root !== undefined && RUNS_NOW.has(root)) return true;
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const method = callee.name.text;
  return root === "vi" ? RUNS_NOW_ON_VI.has(method) : ITERATORS.has(method);
}

/**
 * Whether `node` runs when `scope` does: every function between them
 * runs with its own scope.
 */
function doesRunWith(node: ts.Node, scope: ts.Node): boolean {
  for (let at = node.parent; at !== scope; at = at.parent) {
    if (ts.isFunctionLike(at) && !doesRunWithItsScope(at)) return false;
    if (ts.isClassLike(at)) return false;
  }
  return true;
}

function declarationOf(
  checker: ts.TypeChecker,
  callee: ts.Expression,
): ts.Declaration | undefined {
  let symbol = checker.getSymbolAtLocation(
    ts.isPropertyAccessExpression(callee) ? callee.name : callee,
  );
  if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) {
    symbol = checker.getAliasedSymbol(symbol);
  }
  return symbol?.declarations?.[0];
}

function isMutated(file: string): boolean {
  const path = file.slice(ROOT.length);
  return (
    file.startsWith(`${ROOT}src/`) &&
    SHARDS.some((shard) => isInScope(shard, path))
  );
}

/**
 * The body a test helper runs when called: a function declaration, a
 * method, or a variable holding an arrow or a function expression.
 */
function helperBody(declaration: ts.Declaration): ts.Node | undefined {
  if (!declaration.getSourceFile().fileName.startsWith(TEST_ROOT)) {
    return undefined;
  }
  const fn =
    ts.isVariableDeclaration(declaration) ||
    ts.isPropertyAssignment(declaration)
      ? declaration.initializer
      : declaration;
  return fn !== undefined &&
    (ts.isFunctionDeclaration(fn) ||
      ts.isMethodDeclaration(fn) ||
      ts.isArrowFunction(fn) ||
      ts.isFunctionExpression(fn))
    ? fn
    : undefined;
}

function site(node: ts.Node): string {
  const source = node.getSourceFile();
  const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  return `${source.fileName.slice(ROOT.length)}:${String(line)}`;
}

/**
 * Every production call `program` makes while `files` are collected, as
 * `file:line callee`.
 */
function collectionCalls(
  program: ts.Program,
  files: readonly string[],
): string[] {
  const checker = program.getTypeChecker();
  const hits: string[] = [];
  const expanded = new Set<ts.Node>();
  const walk = (scope: ts.Node): void => {
    const visit = (node: ts.Node): void => {
      if (
        (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
        doesRunWith(node, scope)
      ) {
        const declaration = declarationOf(checker, node.expression);
        const body =
          declaration === undefined ? undefined : helperBody(declaration);
        if (
          declaration !== undefined &&
          isMutated(declaration.getSourceFile().fileName)
        ) {
          hits.push(`${site(node)} ${node.expression.getText()}`);
        } else if (body !== undefined && !expanded.has(body)) {
          expanded.add(body);
          walk(body);
        }
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(scope, visit);
  };
  for (const name of files) {
    const source = program.getSourceFile(name);
    if (source !== undefined) walk(source);
  }
  return hits;
}

const PROBE = `${TEST_ROOT}probe/probe.test.ts`;
const PROBE_HELPER = `${TEST_ROOT}probe/helper.ts`;

/**
 * `code` as a test file beside `helper`, read from memory and typed
 * against the real `src/`, so the checker resolves its imports as it does
 * for the suite.
 */
function probe(code: string, helper = "export {};"): string[] {
  const host = ts.createCompilerHost(OPTIONS);
  const files = new Map([
    [PROBE, code],
    [PROBE_HELPER, helper],
  ]);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => files.get(name) ?? readFile(name);
  host.fileExists = (name) => files.has(name) || ts.sys.fileExists(name);
  host.directoryExists = (name) =>
    name === `${TEST_ROOT}probe` || ts.sys.directoryExists(name);
  const program = ts.createProgram([PROBE], OPTIONS, host);
  return collectionCalls(program, [PROBE]).map((hit) =>
    hit.replace(/^test\/probe\//u, ""),
  );
}

const IMPORTS = `
  import { describe, it, test, beforeAll, afterEach, vi } from "vitest";
  import { shortId } from "../../src/ui/short-id";
  import { coreDb } from "../../src/env";
  import type { counted } from "../../src/lib/counted";
`;

describe("#1844 · a test file calls no production code while it is collected", () => {
  it("reads the suite, so the cases below are not vacuous", () => {
    expect(TESTS.length).toBeGreaterThan(500);
  });

  // A TypeScript program over the whole suite: about 10 s on an idle
  // machine, and 22 s, past vitest's 20 s default, at a load average near
  // 20. It failed ship preflights that way on 2026-12-15 and 2026-12-18,
  // so it gets its own deadline, well over the worst measured.
  const WHOLE_SUITE_MS = 120_000;

  it(
    "finds no production call made while the suite is collected",
    () => {
      expect(
        collectionCalls(ts.createProgram(TESTS, OPTIONS), TESTS),
      ).toStrictEqual([]);
    },
    WHOLE_SUITE_MS,
  );

  it("fails a call at the top level, in a describe body and in an it.each table", () => {
    expect(
      probe(`${IMPORTS}
        const id = shortId("01J0000000000000000000000A");
        describe("a block", () => {
          const inner = shortId("01J0000000000000000000000B");
          it.each([[shortId("01J0000000000000000000000C")]])("row %s", () => {});
        });
      `),
    ).toStrictEqual([
      "probe.test.ts:7 shortId",
      "probe.test.ts:9 shortId",
      "probe.test.ts:10 shortId",
    ]);
  });

  it("fails one in a factory, an iterator, an IIFE, and a helper called at collection", () => {
    expect(
      probe(
        `${IMPORTS}
        import { rows } from "./helper";
        const hoisted = vi.hoisted(() => shortId("a"));
        const mapped = ["a"].map((id) => shortId(id));
        const once = (() => shortId("b"))();
        function local() { return shortId("c"); }
        const table = local();
        const fromHelper = rows();
      `,
        `import { shortId } from "../../src/ui/short-id";
        export const rows = () => [shortId("d")];`,
      ),
    ).toStrictEqual([
      "probe.test.ts:8 shortId",
      "probe.test.ts:9 shortId",
      "probe.test.ts:10 shortId",
      "probe.test.ts:11 shortId",
      "helper.ts:2 shortId",
    ]);
  });

  it("lets through what runs when a test does, and what holds no mutants", () => {
    expect(
      probe(`${IMPORTS}
        const db = coreDb();
        function later() { return shortId("a"); }
        const handler = vi.fn(() => shortId("b"));
        let label: ReturnType<typeof counted> | undefined;
        describe("a block", () => {
          beforeAll(() => { shortId("c"); });
          afterEach(() => { shortId("d"); });
          it("calls", () => { later(); shortId("e"); });
          test("calls", () => { [1].map(() => shortId("f")); });
          it.each([["x"]])("row %s", (id) => { shortId(id); });
        });
      `),
    ).toStrictEqual([]);
  });
});
