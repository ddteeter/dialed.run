/**
 * A count is said with `counted()` (#1348, owner 2026-11-30: the singular
 * for one), never with a plural written after it: `${String(n)} pieces`
 * reads "1 pieces" the day `n` is one, and nothing else notices.
 *
 * The scan reads `src/` through the TypeScript compiler, because only the
 * type checker knows that what comes before " pieces" is a number. It
 * fails a number in a template or in JSX that is followed by a lowercase
 * plural word. It lets through:
 *
 * - a tagged template (`sql`), which is not copy;
 * - an all-caps constant (`String(PHOTO_UPLOADS_PER_DAY)`), or a count
 *   whose type is number literals none of which is 1 (a parameter typed
 *   as the limits it takes), which are never one;
 * - the second number of "N of M" ("3 of 5 match");
 * - a word under three letters ("ms");
 * - a count the same function compares with 1 or 2 (`=== 1`, `< 2`),
 *   because that function says one in a sentence of its own ("The photo
 *   didn't upload"), or says nothing for it (a summary at two or more).
 *
 * In the `node` project because it builds a TypeScript program from disk.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";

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

/**
 * What the app ships: `src/`, less the generated route tree.
 */
const SOURCES = (CONFIG?.fileNames ?? []).filter(
  (name) => name.includes("/src/") && !name.endsWith(".gen.ts"),
);

const FOLLOWED_BY_A_PLURAL = /^ [a-z]{2,}s\b/u;
const SECOND_OF_TWO = /\bof $/u;
const CONSTANT = /^[A-Z][\dA-Z_]*$/u;

/**
 * `String(x)` is how a number enters a template here (the lint asks for
 * it), so the count is what is inside.
 */
function unwrapped(expression: ts.Expression): ts.Expression {
  return ts.isCallExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === "String" &&
    expression.arguments[0] !== undefined
    ? expression.arguments[0]
    : expression;
}

function isConstant(expression: ts.Expression): boolean {
  const name = ts.isPropertyAccessExpression(expression)
    ? expression.name
    : expression;
  return ts.isIdentifier(name) && CONSTANT.test(name.text);
}

function enclosingFunction(node: ts.Node): ts.Node {
  let at: ts.Node = node;
  while (!ts.isSourceFile(at) && !ts.isFunctionLike(at)) at = at.parent;
  return at;
}

/**
 * The function holding `count` compares it with 1 or 2 somewhere: a
 * ternary, an `if`, or an early return for one.
 */
function isComparedWithOne(count: ts.Expression): boolean {
  const said = count.getText().replaceAll(/[$()*+.?[\\\]^{|}]/gu, "\\$&");
  const comparison = new RegExp(
    String.raw`(?:${said}\s*[!<=>]=*\s*[12]\b|\b[12]\s*[!<=>]=*\s*${said}(?![\w.]))`,
    "u",
  );
  return comparison.test(enclosingFunction(count).getText());
}

/**
 * A number the compiler does not pin: `number`, rather than literals
 * (`120 | 2000`) of which none is 1.
 */
function isOpenNumber(type: ts.Type): boolean {
  const members = type.isUnion() ? type.types : [type];
  return (
    members.every((member) => (member.flags & ts.TypeFlags.NumberLike) !== 0) &&
    members.some((member) => !member.isNumberLiteral() || member.value === 1)
  );
}

function isCount(checker: ts.TypeChecker, count: ts.Expression): boolean {
  return (
    isOpenNumber(checker.getTypeAtLocation(count)) &&
    !isConstant(count) &&
    !isComparedWithOne(count)
  );
}

function where(source: ts.SourceFile, node: ts.Node, text: string): string {
  const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const file = source.fileName.replace(`${process.cwd()}/`, "");
  return `${file}:${String(line)} ${text}`;
}

function templateHits(
  checker: ts.TypeChecker,
  source: ts.SourceFile,
  template: ts.TemplateExpression,
): string[] {
  const hits: string[] = [];
  let before = template.head.text;
  for (const span of template.templateSpans) {
    const after = span.literal.text;
    const count = unwrapped(span.expression);
    if (
      FOLLOWED_BY_A_PLURAL.test(after) &&
      !SECOND_OF_TWO.test(before) &&
      isCount(checker, count)
    ) {
      hits.push(where(source, span, `\${${count.getText()}}${after}`));
    }
    before = after;
  }
  return hits;
}

function jsxHit(
  checker: ts.TypeChecker,
  source: ts.SourceFile,
  child: ts.JsxExpression,
): string[] {
  const parent = child.parent;
  if (!ts.isJsxElement(parent) && !ts.isJsxFragment(parent)) return [];
  const next = parent.children[parent.children.indexOf(child) + 1];
  const count = child.expression;
  return next !== undefined &&
    count !== undefined &&
    ts.isJsxText(next) &&
    FOLLOWED_BY_A_PLURAL.test(next.text) &&
    isCount(checker, count)
    ? [where(source, child, `{${count.getText()}}${next.text}`)]
    : [];
}

/**
 * Every count followed by a fixed plural in `program`'s files under
 * `root`.
 */
function pluralHits(program: ts.Program, root: string): string[] {
  const checker = program.getTypeChecker();
  const hits: string[] = [];
  for (const source of program.getSourceFiles()) {
    if (!source.fileName.includes(root)) continue;
    const visit = (node: ts.Node): void => {
      if (ts.isTemplateExpression(node)) {
        if (!ts.isTaggedTemplateExpression(node.parent)) {
          hits.push(...templateHits(checker, source, node));
        }
      } else if (ts.isJsxExpression(node)) {
        hits.push(...jsxHit(checker, source, node));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return hits;
}

const PROBE = "/probe/probe.tsx";

/**
 * A probe imports nothing, so it is read with the language's own types
 * and none of the app's ambient ones (the Workers runtime, Node, Vite),
 * which are most of what a program this small would load.
 */
const PROBE_OPTIONS: ts.CompilerOptions = {
  ...OPTIONS,
  lib: ["lib.es2024.d.ts"],
  types: [],
};

/**
 * The scan type-checks the whole app: about 11 s of processor time, and
 * 29 s measured with the machine at a load of 38 (2026-12-21), past the
 * suite's 20 s. A timeout here says the machine is busy, not that a count
 * is wrong, so the limit is four times that.
 */
const SCAN_LIMIT_MS = 120_000;

/**
 * `code` as the one file of a program, read from memory, so the type
 * checker answers for it as it does for `src/`.
 */
function probe(code: string): string[] {
  const host = ts.createCompilerHost(PROBE_OPTIONS);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => (name === PROBE ? code : readFile(name));
  host.fileExists = (name) => name === PROBE || ts.sys.fileExists(name);
  const program = ts.createProgram([PROBE], PROBE_OPTIONS, host);
  return pluralHits(program, "/probe/").map((hit) =>
    hit.replace(/^\/probe\/probe\.tsx:\d+ /u, ""),
  );
}

describe("#1348 · a count says its noun through counted()", () => {
  it("reads the app's source, so the case below is not vacuous", () => {
    expect(SOURCES.length).toBeGreaterThan(500);
  });

  it(
    "finds no count followed by a fixed plural in src/",
    () => {
      expect(
        pluralHits(ts.createProgram(SOURCES, OPTIONS), "/src/"),
      ).toStrictEqual([]);
    },
    SCAN_LIMIT_MS,
  );

  it("would notice a count before a plural, in a template and in JSX", () => {
    expect(
      probe(`
        export const line = (n: number) => \`\${String(n)} pieces\`;
        export const Line = ({ n }: { n: number }) => <p>{Math.round(n)} pieces left</p>;
        export const maybeOne = (max: 1 | 120) => \`\${String(max)} characters\`;
      `),
    ).toStrictEqual([
      "${n} pieces",
      "{Math.round(n)} pieces left",
      "${max} characters",
    ]);
  });

  it("lets through what is never one, or not a count", () => {
    expect(
      probe(`
        declare const sql: (parts: TemplateStringsArray, ...values: unknown[]) => string;
        const MAX_PIECES = 30;
        export const tagged = (n: number) => sql\`\${n} rows\`;
        export const constant = \`Up to \${String(MAX_PIECES)} pieces\`;
        export const ofTotal = (a: number, b: number) => \`\${String(a)} of \${String(b)} verdicts\`;
        export const shortWord = (n: number) => \`\${String(n)} ms\`;
        export const limits = (max: 120 | 2000) => \`\${String(max)} characters\`;
        export const named = (who: string) => \`\${who} runs\`;
        export const Named = ({ who }: { who: string }) => <p>{who.trim()} runs</p>;
      `),
    ).toStrictEqual([]);
  });

  it("lets a function that says one in its own sentence through", () => {
    expect(
      probe(`
        export const ternary = (held: number) =>
          held > 1 ? \`\${String(held)} photos failed\` : "The photo failed";
        export function early(runs: number): string {
          if (runs === 1) return "Your run";
          return \`All \${String(runs)} runs\`;
        }
        export const summary = (rows: string[]) =>
          rows.length < 2 ? undefined : \`\${String(rows.length)} fields need a fix.\`;
      `),
    ).toStrictEqual([]);
  });
});
