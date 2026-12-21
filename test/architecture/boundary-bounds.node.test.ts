/**
 * **Every zod schema states its sizes where it is built** (#970).
 *
 * A schema is what a trust boundary parses with, and one that admits a
 * string, a number or a list of any size lets whoever sends it decide how
 * much the app reads, stores and sends on. So each `z.<builder>(…)` call
 * in `src` is held to a bound in its own chain:
 *
 * - text (`z.string()`, `z.email()`, `z.url()`, `z.iso.time()` and any
 *   builder this file does not know): `.max()` or `.length()`. A format
 *   or a pattern is not a bound: `z.email()` admits an address of any
 *   length. `z.iso.date()` has a size of its own, ten characters, and so
 *   does `z.iso.time({ precision })`, whose digits the precision counts.
 * - a number (`z.number()`, `z.int()`, `z.bigint()`, the coerced ones):
 *   `.max()`, `.lte()`, `.lt()`, `.negative()` or `.nonpositive()`.
 *   `.int()` is not a bound.
 * - a list (`z.array()`, `z.set()`): `.max()`, `.length()` or `.size()`.
 * - an open shape (`z.unknown()`, `z.any()`, `z.custom()`, a record whose
 *   keys are not an enum, an object that keeps unknown keys, a tuple with
 *   a rest) has no bound to state, so it is always reported. A record's
 *   keys are an enum when `z.enum(…)` is written in place, or named: a
 *   name is read by its spelling across `src`, so it counts only while
 *   everything declared under it is built by `z.enum(…)` or
 *   `z.literal(…)`.
 *
 * **Where it is built**, because that is what this file can read: a bound
 * added later (`name.max(80)` on a `name` built elsewhere) is not seen, and
 * the left side of a `.pipe()` is a leaf of its own, judged on what
 * arrives. A bound of `Infinity` or `Number.MAX_SAFE_INTEGER` is none.
 *
 * `lib/sized`'s builders (`textUpTo(max)`, `listUpTo(item, max)`,
 * `amountUpTo(max)`) carry the bound for a schema built at module scope,
 * where a `.max()` of its own would be one more static mutant. Their
 * maximum is held to a number or a named constant, so it can be read
 * here too.
 *
 * `ALLOWED` is for a leaf whose size something else already holds, for
 * one of two reasons and no other. A pass-through names the schema that
 * parses it next. A held file names the one file it parses, which the
 * repo or the build holds: the file exists, some file in `src`, `e2e` or
 * `scripts` imports it or reads it by its literal path, and the schema
 * the row names is not exported and is parsed at one site at most. This
 * file reads those. The rest is the row's to say: that the file is what
 * reaches that site, and that a schema parsed at none sits only inside
 * another held schema of its file. A held schema is reached through an
 * exported wrapper that takes an argument, so the row's claim covers
 * every caller of that wrapper, and its reason names the wrapper: whoever
 * adds a caller reads the row. A row covers every leaf at or under its
 * key, and a row that covers nothing fails, so a reason cannot outlive
 * its site.
 *
 * Every schema is in reach: a route and a `functions.ts` may hold no
 * `z.` (`server-functions-are-glue`), so whatever a validator or a
 * `validateSearch` names is built in a file read here. What it cannot
 * see is a validator written by hand over `FormData`.
 *
 * In the `node` project because it reads the source tree from disk.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { isInstrumented } from "./source-text";

/**
Builders whose every value has one size, or one of a written-out few.
*/
const SIZED_BY_NATURE = new Set([
  "boolean",
  "coerce.boolean",
  "coerce.date",
  "date",
  "enum",
  "iso.date",
  "literal",
  "nan",
  "never",
  "null",
  "stringbool",
  "symbol",
  "undefined",
  "void",
]);

/**
Builders that only hold other schemas, each of which is a leaf of its own.
*/
const HOLDS_OTHERS = new Set([
  "discriminatedUnion",
  "intersection",
  "lazy",
  "nullable",
  "nullish",
  "object",
  "optional",
  "pipe",
  "preprocess",
  "strictObject",
  "tuple",
  "union",
]);

/**
`z.` calls that build no schema.
*/
const NOT_A_SCHEMA = new Set([
  "config",
  "flattenError",
  "globalRegistry.get",
  "prettifyError",
  "registry",
  "toJSONSchema",
  "treeifyError",
]);

const NUMBERS = new Set([
  "bigint",
  "coerce.bigint",
  "coerce.number",
  "int",
  "number",
]);

const LISTS = new Set(["array", "set"]);

/**
Builders that admit anything, or any number of things.
*/
const OPEN = new Set([
  "any",
  "custom",
  "instanceof",
  "json",
  "looseObject",
  "looseRecord",
  "map",
  "unknown",
]);

const RECORDS = new Set(["partialRecord", "record"]);

/**
Methods that open a shape that was closed when it was built.
*/
const OPENS = new Set(["catchall", "loose", "passthrough", "rest"]);

const TEXT_BOUNDS = new Set(["length", "max"]);
const NUMBER_BOUNDS = new Set(["lt", "lte", "max"]);
const SIGN_BOUNDS = new Set(["negative", "nonpositive"]);
const LIST_BOUNDS = new Set(["length", "max", "size"]);

/**
What a bound may not be: each of these admits everything.
*/
const NO_BOUND = new Set([
  "Infinity",
  "Number.MAX_SAFE_INTEGER",
  "Number.MAX_VALUE",
  "Number.POSITIVE_INFINITY",
]);

/**
`lib/sized`'s builders that take a maximum, and which argument it is.
*/
const SIZED_BUILDERS: ReadonlyMap<string, number> = new Map([
  ["amountUpTo", 0],
  ["listUpTo", 1],
  ["textUpTo", 0],
]);

/**
One unbounded leaf: where it is, by a key that survives a moved line.
*/
interface Unbounded {
  readonly key: string;
  readonly line: number;
  readonly what: string;
}

/**
A method called on a leaf, with the text of its first argument.
*/
interface Step {
  readonly name: string;
  readonly argument: string | undefined;
}

/**
What a file imports from zod as values: each statement's named bindings.
*/
function zodBindings(source: ts.SourceFile): ts.NamedImportBindings[] {
  return source.statements.flatMap((statement) => {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !/^zod(?:\/|$)/u.test(statement.moduleSpecifier.text)
    ) {
      return [];
    }
    const clause = statement.importClause;
    return clause?.namedBindings === undefined ||
      clause.phaseModifier === ts.SyntaxKind.TypeKeyword
      ? []
      : [clause.namedBindings];
  });
}

/**
 * The names a file reaches zod's builders through: `z` from
 * `import { z } from "zod"`, or a namespace import. `stray` holds any
 * other value it imports from zod in lowercase, which would be a builder
 * reached past `z`.
 */
function zodNames(source: ts.SourceFile): {
  names: Set<string>;
  stray: string[];
} {
  const names = new Set<string>();
  const stray: string[] = [];
  for (const bindings of zodBindings(source)) {
    if (ts.isNamespaceImport(bindings)) {
      names.add(bindings.name.text);
      continue;
    }
    for (const element of bindings.elements) {
      if (element.isTypeOnly) continue;
      const imported = (element.propertyName ?? element.name).text;
      if (imported === "z") names.add(element.name.text);
      else if (/^[a-z]/u.test(imported)) stray.push(imported);
    }
  }
  return { names, stray };
}

/**
 * The builder a call names, as `string` or `iso.date`, when its callee is
 * a property chain on one of `names` with no call in between.
 */
function builderOf(
  call: ts.CallExpression,
  names: ReadonlySet<string>,
): string | undefined {
  const parts: string[] = [];
  let callee = call.expression;
  while (ts.isPropertyAccessExpression(callee)) {
    parts.unshift(callee.name.text);
    callee = callee.expression;
  }
  return ts.isIdentifier(callee) && names.has(callee.text) && parts.length > 0
    ? parts.join(".")
    : undefined;
}

/**
The methods called on a leaf, in the order they are written.
*/
function stepsAfter(leaf: ts.CallExpression): Step[] {
  const steps: Step[] = [];
  let node: ts.Node = leaf;
  for (;;) {
    const access = node.parent;
    if (!ts.isPropertyAccessExpression(access) || access.expression !== node) {
      return steps;
    }
    const call = access.parent;
    if (!ts.isCallExpression(call) || call.expression !== access) return steps;
    steps.push({
      name: access.name.text,
      argument: call.arguments[0]?.getText(),
    });
    node = call;
  }
}

/**
Is this call an argument of `.check(…)`: a check, not a schema?
*/
function isCheck(call: ts.CallExpression): boolean {
  const outer = call.parent;
  return (
    ts.isCallExpression(outer) &&
    outer.arguments.includes(call) &&
    ts.isPropertyAccessExpression(outer.expression) &&
    outer.expression.name.text === "check"
  );
}

/**
 * Does a `z.iso.time(…)` call state its precision as a number written
 * out? With one, zod takes a time of exactly that many digits.
 */
function hasStatedPrecision(call: ts.CallExpression): boolean {
  const options = call.arguments[0];
  return (
    options !== undefined &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        nameText(property.name) === "precision" &&
        /^-?\d+$/u.test(property.initializer.getText()),
    )
  );
}

function hasBound(
  steps: readonly Step[],
  bounds: ReadonlySet<string>,
): boolean {
  return steps.some(
    ({ name, argument }) =>
      bounds.has(name) && argument !== undefined && !NO_BOUND.has(argument),
  );
}

/**
Is this expression `z.enum(…)` or `z.literal(…)`, with nothing after it?
*/
function isClosedSet(
  node: ts.Node | undefined,
  names: ReadonlySet<string>,
): boolean {
  if (node === undefined || !ts.isCallExpression(node)) return false;
  const builder = builderOf(node, names);
  return builder === "enum" || builder === "literal";
}

/**
 * Every name a file declares, as a variable or a parameter, each with
 * whether what it is given is a closed set.
 */
function declarationsIn(code: string, file: string): [string, boolean][] {
  const source = sourceOf(code, file);
  const { names } = zodNames(source);
  const found: [string, boolean][] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isVariableDeclaration(node) || ts.isParameter(node)) &&
      ts.isIdentifier(node.name)
    ) {
      found.push([
        node.name.text,
        ts.isVariableDeclaration(node) && isClosedSet(node.initializer, names),
      ]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * The names that mean a closed set wherever they are written: declared as
 * one somewhere in `sources`, and as nothing else anywhere in them.
 */
function closedNames(
  sources: readonly (readonly [file: string, code: string])[],
): Set<string> {
  const declared = sources.flatMap(([file, code]) =>
    declarationsIn(code, file),
  );
  const open = new Set(
    declared.filter(([, isClosed]) => !isClosed).map(([name]) => name),
  );
  return new Set(
    declared
      .filter(([name, isClosed]) => isClosed && !open.has(name))
      .map(([name]) => name),
  );
}

/**
What a leaf is read against: the file's names for zod, and the names that mean a closed set.
*/
interface Reading {
  readonly names: ReadonlySet<string>;
  readonly closed: ReadonlySet<string>;
}

function hasClosedKeys(call: ts.CallExpression, reading: Reading): boolean {
  const keys = call.arguments[0];
  return keys !== undefined && ts.isIdentifier(keys)
    ? reading.closed.has(keys.text)
    : isClosedSet(keys, reading.names);
}

/**
What is unbounded about a builder's leaf, or `undefined` when nothing is.
*/
function unboundedKind(
  call: ts.CallExpression,
  builder: string,
  reading: Reading,
): string | undefined {
  const steps = stepsAfter(call);
  const opened = steps.find(({ name }) => OPENS.has(name));
  if (opened !== undefined) return `a shape opened by .${opened.name}()`;
  if (SIZED_BY_NATURE.has(builder) || HOLDS_OTHERS.has(builder)) {
    return undefined;
  }
  if (builder === "iso.time" && hasStatedPrecision(call)) return undefined;
  if (OPEN.has(builder)) return `z.${builder}(), which admits anything`;
  return sizedKind(call, builder, steps, reading);
}

type Steps = readonly Step[];

function recordProblem(
  call: ts.CallExpression,
  reading: Reading,
): string | undefined {
  return hasClosedKeys(call, reading)
    ? undefined
    : "a record whose keys are not an enum";
}

function numberProblem(steps: Steps): string | undefined {
  return hasBound(steps, NUMBER_BOUNDS) ||
    steps.some(({ name }) => SIGN_BOUNDS.has(name))
    ? undefined
    : "a number with no .max(), .lte() or .lt()";
}

function listProblem(steps: Steps): string | undefined {
  return hasBound(steps, LIST_BOUNDS)
    ? undefined
    : "a list with no .max() or .length()";
}

/**
What is unbounded about a record, number, list or text leaf, by its builder's family.
*/
function sizedKind(
  call: ts.CallExpression,
  builder: string,
  steps: Steps,
  reading: Reading,
): string | undefined {
  if (RECORDS.has(builder)) return recordProblem(call, reading);
  if (NUMBERS.has(builder)) return numberProblem(steps);
  if (LISTS.has(builder)) return listProblem(steps);
  return hasBound(steps, TEXT_BOUNDS)
    ? undefined
    : `z.${builder}() with no .max() or .length()`;
}

/**
What is unbounded about a call, or `undefined` when it is no leaf or is bounded.
*/
function problemAt(
  call: ts.CallExpression,
  reading: Reading,
): string | undefined {
  const builder = builderOf(call, reading.names);
  return builder === undefined || NOT_A_SCHEMA.has(builder) || isCheck(call)
    ? undefined
    : unboundedKind(call, builder, reading);
}

/**
 * What is wrong with a `lib/sized` builder's maximum, or `undefined`: it
 * is a number written out or a constant's name, and not one that admits
 * everything.
 */
function sizedBuilderProblem(call: ts.CallExpression): string | undefined {
  if (!ts.isIdentifier(call.expression)) return undefined;
  const index = SIZED_BUILDERS.get(call.expression.text);
  if (index === undefined) return undefined;
  const max = call.arguments[index];
  const isReadable =
    max !== undefined &&
    (ts.isNumericLiteral(max) ||
      ts.isIdentifier(max) ||
      ts.isPropertyAccessExpression(max)) &&
    !NO_BOUND.has(max.getText());
  return isReadable
    ? undefined
    : `${call.expression.text}() with no number or named constant for its maximum`;
}

function nameText(name: ts.PropertyName): string {
  return ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name)
    ? name.text
    : "[computed]";
}

/**
 * One segment of a leaf's key for an ancestor that has a name: a
 * declaration (`takedownInput()`, `webhookEventSchema`) or a property.
 */
function segmentOf(node: ts.Node): string | undefined {
  if (ts.isPropertyAssignment(node)) return nameText(node.name);
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
    return node.name.text;
  }
  if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
    return `${node.name.text}()`;
  }
  return undefined;
}

/**
 * A leaf's key: its file, then the names it sits under from the top-level
 * declaration inwards, as `src/x.ts takedownInput().notice`.
 */
function keyOf(file: string, leaf: ts.Node): string {
  const segments: string[] = [];
  for (let node = leaf.parent; !ts.isSourceFile(node); node = node.parent) {
    const segment = segmentOf(node);
    if (segment !== undefined) segments.unshift(segment);
  }
  return `${file} ${segments.join(".") || "(module)"}`;
}

function sourceOf(code: string, file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    code,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

/**
 * Every unbounded leaf in one file's source, read against `closed`: the
 * names that mean a closed set.
 */
function unboundedLeaves(
  code: string,
  file: string,
  closed: ReadonlySet<string>,
): Unbounded[] {
  const source = sourceOf(code, file);
  const { names, stray } = zodNames(source);
  const reading: Reading = { names, closed };
  const found: Unbounded[] = stray.map((name) => ({
    key: `${file} (module)`,
    line: 1,
    what: `\`${name}\` imported from zod: reach its builders through \`z\``,
  }));
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const what = problemAt(node, reading) ?? sizedBuilderProblem(node);
      if (what !== undefined) {
        found.push({
          key: keyOf(file, node),
          line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          what,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
What the checker says of a probe: each leaf's key and what is wrong.
*/
function said(code: string): string[] {
  const probe = `import { z } from "zod";\n${code}`;
  return unboundedLeaves(
    probe,
    "probe.ts",
    closedNames([["probe.ts", probe]]),
  ).map(({ key, what }) => `${key.replace("probe.ts ", "")}: ${what}`);
}

/**
Leaves of one file's code, closed over that file alone.
*/
function leavesIn(code: string, file = "probe.ts"): Unbounded[] {
  return unboundedLeaves(code, file, closedNames([[file, code]]));
}

/**
Does an `ALLOWED` row cover this key: the key itself, or a key under it?
*/
function doesCover(row: string, key: string): boolean {
  return key === row || key.startsWith(`${row}.`);
}

/**
The shortest reason a row may give, as `fallow-ignore`'s is.
*/
const MIN_REASON = 20;

/**
 * Why a leaf's size is held elsewhere (security-audit's rulings on #970):
 * the schema that parses it next, or the file the repo or the build holds,
 * with what writes it.
 */
type Allowance =
  | { readonly passThrough: string }
  | { readonly heldFile: string; readonly why: string };

function reasonOf(allowance: Allowance): string {
  return "passThrough" in allowance ? allowance.passThrough : allowance.why;
}

/**
The files a relative import in `file` names, past any `?raw`-style query.
*/
function importsOf(file: string, code: string): string[] {
  return Array.from(
    code.matchAll(/(?:from|import\()\s*"(\.[^"?]*)(?:\?[^"]*)?"/gu),
    ([, specifier = ""]) => path.join(path.dirname(file), specifier),
  );
}

/**
 * What keeps a held-file row from holding, or nothing. `readers` are the
 * files that may import or read it; `isPresent` is asked of the file alone.
 */
function heldFileProblems(
  row: string,
  heldFile: string,
  readers: readonly (readonly [string, string])[],
  isPresent: (file: string) => boolean,
): string[] {
  const [schemaFile = "", key = ""] = row.split(" ", 2);
  const [name = ""] = key.split(".", 1);
  const code = readers.find(([file]) => file === schemaFile)?.[1] ?? "";
  const problems: string[] = [];
  if (!isPresent(heldFile)) problems.push(`${heldFile} does not exist`);
  const isHeld = readers.some(
    ([file, text]) =>
      importsOf(file, text).includes(heldFile) ||
      text.includes(`"${heldFile}"`),
  );
  if (!isHeld) {
    problems.push(`nothing imports ${heldFile} or reads it by its path`);
  }
  const exported = new RegExp(
    String.raw`\bexport\s+(?:const|let|var|function)\s+${name}\b|\bexport\s*\{[^}]*\b${name}\b`,
    "u",
  );
  if (exported.test(code)) problems.push(`${name} is exported`);
  const parses = new RegExp(
    String.raw`\b${name}\s*\.\s*(?:safeP|p)arse(?:Async)?\s*\(`,
    "u",
  );
  // Split at each parse: more than two pieces is more than one site.
  if (code.split(parses).length > 2) {
    problems.push(`${name} is parsed at more than one site`);
  }
  return problems;
}

/**
A file that is there, for the checker's probes.
*/
function isAlwaysThere(): boolean {
  return true;
}

/**
 * Leaves whose size something else holds, by key, each with what holds
 * it. A row covers every leaf at or under its key.
 */
const ALLOWED: Readonly<Record<string, Allowance>> = {
  "src/lib/contracts/product-corrections.ts correctionEntrySchema.value": {
    passThrough:
      "`correctionValueSchemas` parses each field's value next, with that field's own limit and sentence",
  },
  "src/lib/query-report.ts queryBaselineSchema.routes": {
    heldFile: "e2e/query-baseline.json",
    why: "parsed only through `parseQueryBaseline`, which the e2e teardown calls with the file the repo commits (a whole-suite run with QUERY_RECORD=1 writes it)",
  },
  "src/lib/sql/outbox.ts emailFields.email": {
    passThrough:
      "its transform parses it with `emailPayloadSchema()`, built fresh on every row",
  },
  "src/modules/account/terms/open-source.ts listSchema": {
    heldFile: "src/modules/account/open-source-list.json",
    why: "parsed only through `openSourceList`, which `openSourcePage` calls with the list bundled as a string at build; `scripts/open-source-list.ts` writes it",
  },
  "src/modules/account/terms/open-source.ts pieceSchema": {
    heldFile: "src/modules/account/open-source-list.json",
    why: "sits only inside `listSchema`, parsed only through `openSourceList` over the bundled list `scripts/open-source-list.ts` writes",
  },
  "src/modules/email/inputs.ts linkSearchInput.search": {
    passThrough:
      "`verifiedUnsubscribe` parses it next with `unsubscribeSearchSchema`, before its signature is checked",
  },
  "src/modules/enrichment/rungs/shopify.ts analyticsMeta.product": {
    passThrough:
      "each field the rung keeps is read off it next with `textAt`, which states its size",
  },
  "src/modules/ops/public-web/og/card-assets.ts cardFacesSchema": {
    heldFile: "src/modules/ops/public-web/og/card-faces.json",
    why: "parsed only through `cardFaces`, which `render.ts` calls with the table it imports at build; `scripts/card-fonts.ts` writes it",
  },
  "src/modules/ops/public-web/og/card-assets.ts sliceSchema": {
    heldFile: "src/modules/ops/public-web/og/card-faces.json",
    why: "sits only inside `cardFacesSchema`, parsed only through `cardFaces` over the bundled table `scripts/card-fonts.ts` writes",
  },
};

const FILES = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter(
    (file) =>
      /\.tsx?$/u.test(file) &&
      !/\.test\.tsx?$/u.test(file) &&
      !file.endsWith(".d.ts"),
  )
  .map((file) => path.join("src", file));

const SOURCES = FILES.map((file) => [file, readFileSync(file, "utf8")] as const)
  // A file stryker is mutating holds both sides of every mutant, so its
  // `.max(` is also a `.min(`: it is read on every run that is not that.
  .filter(([, code]) => !isInstrumented(code));

const CLOSED = closedNames(SOURCES);

const LEAVES = SOURCES.flatMap(([file, code]) =>
  unboundedLeaves(code, file, CLOSED),
);

/**
The files that may hold a held file: every module in `src`, `e2e` and `scripts`.
*/
const READERS = ["src", "e2e", "scripts"].flatMap((root) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.(?:tsx?|mjs)$/u.test(entry.name) &&
        !entry.parentPath.includes("node_modules"),
    )
    .map((entry) => {
      const at = path.join(entry.parentPath, entry.name);
      return [at, readFileSync(at, "utf8")] as const;
    }),
);

describe("every zod schema states its sizes where it is built", () => {
  it("reads the schemas it checks, so nothing below is vacuous", () => {
    const builders = SOURCES.reduce(
      (count, [, code]) =>
        count + (code.match(/\bz\.[a-z]\w*\(/gu)?.length ?? 0),
      0,
    );
    expect(builders).toBeGreaterThan(400);
  });

  it("leaves no string, number, list or open shape unbounded in src", () => {
    const rows = Object.keys(ALLOWED);
    expect(
      LEAVES.filter((leaf) =>
        rows.every((row) => !doesCover(row, leaf.key)),
      ).map(({ key, line, what }) => `${key} (line ${String(line)}): ${what}`),
      "state the size in the leaf's own chain (.max(), .length(), .lte()); only a leaf whose size something else holds gets an ALLOWED row",
    ).toEqual([]);
  });

  it("takes a held file only where the repo or the build holds it, for a schema nothing else reads", () => {
    expect(
      Object.entries(ALLOWED).flatMap(([row, allowance]) =>
        "heldFile" in allowance
          ? heldFileProblems(row, allowance.heldFile, READERS, existsSync).map(
              (problem) => `${row}: ${problem}`,
            )
          : [],
      ),
    ).toEqual([]);
  });

  it("allows nothing without a reason, and no row that covers nothing", () => {
    const keys = new Set(LEAVES.map(({ key }) => key));
    expect(
      Object.entries(ALLOWED)
        .filter(
          ([row, allowance]) =>
            reasonOf(allowance).trim().length < MIN_REASON ||
            [...keys].every((key) => !doesCover(row, key)),
        )
        .map(([row]) => row),
    ).toEqual([]);
  });
});

describe("the checker", () => {
  it("asks text for a maximum, and takes no format or pattern for one", () => {
    expect(said("const a = z.string();")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
    expect(said("const a = z.email();")).toEqual([
      "a: z.email() with no .max() or .length()",
    ]);
    expect(said("const a = z.string().regex(/^[a-z]{1,5}$/u);")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
    expect(said("const a = z.iso.time().optional();")).toEqual([
      "a: z.iso.time() with no .max() or .length()",
    ]);
    expect(said("const a = z.string().trim().min(1).max(80);")).toEqual([]);
    expect(said("const a = z.email().max(254);")).toEqual([]);
    expect(said("const a = z.string().length(26);")).toEqual([]);
  });

  it("takes a calendar day as sized, which zod holds to ten characters", () => {
    expect(said("const a = z.iso.date().optional();")).toEqual([]);
    expect(z.iso.date().safeParse("2026-02-03").success).toBe(true);
    for (const padded of ["2026-02-030", "02026-02-03", "2026-02-03 "]) {
      expect(z.iso.date().safeParse(padded).success).toBe(false);
    }
  });

  it("takes a clock time as sized when its precision is written out", () => {
    expect(
      said('const a = z.iso.time({ precision: -1, error: "Pick a time." });'),
    ).toEqual([]);
    expect(said("const a = z.iso.time({ precision: 3 });")).toEqual([]);
    for (const open of [
      "z.iso.time()",
      'z.iso.time({ error: "Pick a time." })',
      "z.iso.time({ precision })",
      "z.iso.time(options)",
    ]) {
      expect(said(`const a = ${open};`), open).toHaveLength(1);
    }
    const minutes = z.iso.time({ precision: -1 });
    expect(minutes.safeParse("06:15").success).toBe(true);
    for (const longer of ["06:15:00", "06:15 ", "006:15"]) {
      expect(minutes.safeParse(longer).success, longer).toBe(false);
    }
    const millis = z.iso.time({ precision: 3 });
    expect(millis.safeParse("06:15:00.123").success).toBe(true);
    expect(millis.safeParse("06:15:00.1234").success).toBe(false);
    // With no precision the fraction is as long as the sender likes.
    expect(z.iso.time().safeParse(`06:15:00.${"1".repeat(500)}`).success).toBe(
      true,
    );
  });

  it("asks a number for a maximum, and takes no .int() for one", () => {
    expect(said("const a = z.number().int().min(0);")).toEqual([
      "a: a number with no .max(), .lte() or .lt()",
    ]);
    expect(said("const a = z.int();")).toEqual([
      "a: a number with no .max(), .lte() or .lt()",
    ]);
    expect(said("const a = z.coerce.number().positive();")).toEqual([
      "a: a number with no .max(), .lte() or .lt()",
    ]);
    expect(said("const a = z.bigint();")).toEqual([
      "a: a number with no .max(), .lte() or .lt()",
    ]);
    expect(said("const a = z.number().int().max(5);")).toEqual([]);
    expect(said("const a = z.number().lte(5);")).toEqual([]);
    expect(said("const a = z.number().lt(5);")).toEqual([]);
    expect(said("const a = z.number().negative();")).toEqual([]);
    expect(said("const a = z.number().nonpositive();")).toEqual([]);
  });

  it("asks a list for a maximum, and its items for theirs", () => {
    expect(said("const a = z.array(z.string().max(5));")).toEqual([
      "a: a list with no .max() or .length()",
    ]);
    expect(said("const a = z.array(z.string()).max(3);")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
    expect(said("const a = z.set(z.int().max(5)).min(1);")).toEqual([
      "a: a list with no .max() or .length()",
    ]);
    expect(said("const a = z.array(z.string().max(5)).length(2);")).toEqual([]);
    expect(said("const a = z.set(z.int().max(5)).size(2);")).toEqual([]);
  });

  it("takes no bound that admits everything, and none on another kind", () => {
    expect(said("const a = z.number().max(Number.MAX_SAFE_INTEGER);")).toEqual([
      "a: a number with no .max(), .lte() or .lt()",
    ]);
    expect(said("const a = z.string().max(Infinity);")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
    expect(
      said("const a = z.array(z.boolean()).max(Number.MAX_VALUE);"),
    ).toEqual(["a: a list with no .max() or .length()"]);
    expect(said("const a = z.number().lte(Number.POSITIVE_INFINITY);")).toEqual(
      ["a: a number with no .max(), .lte() or .lt()"],
    );
    expect(said("const a = z.string().max();")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
    // `.lte()` is a number's bound and `.size()` a set's.
    expect(said("const a = z.string().lte(5);")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
    expect(said("const a = z.number().length(5);")).toEqual([
      "a: a number with no .max(), .lte() or .lt()",
    ]);
    expect(said("const a = z.string().size(5);")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
  });

  it("reads a bound only where the leaf is built", () => {
    // The left side of a pipe is what arrives.
    expect(
      said("const a = z.string().transform(trim).pipe(z.email().max(254));"),
    ).toEqual(["a: z.string() with no .max() or .length()"]);
    expect(said("const base = z.string();\nconst a = base.max(80);")).toEqual([
      "base: z.string() with no .max() or .length()",
    ]);
    // A wrapper's method is not the leaf's.
    expect(said("const a = z.optional(z.string()).max(5);")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
    expect(said("const a = z.string().max(5).or(z.string());")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
  });

  it("reports an open shape whatever follows it", () => {
    expect(said("const a = z.unknown().optional();")).toEqual([
      "a: z.unknown(), which admits anything",
    ]);
    expect(said("const a = z.any();")).toEqual([
      "a: z.any(), which admits anything",
    ]);
    expect(said("const a = z.custom((v) => v !== 1);")).toEqual([
      "a: z.custom(), which admits anything",
    ]);
    expect(said("const a = z.instanceof(File);")).toEqual([
      "a: z.instanceof(), which admits anything",
    ]);
    expect(said("const a = z.json();")).toEqual([
      "a: z.json(), which admits anything",
    ]);
    expect(said("const a = z.looseObject({ b: z.boolean() });")).toEqual([
      "a: z.looseObject(), which admits anything",
    ]);
    expect(said("const a = z.looseRecord(z.enum(K), z.boolean());")).toEqual([
      "a: z.looseRecord(), which admits anything",
    ]);
    expect(said("const a = z.map(z.enum(K), z.boolean());")).toEqual([
      "a: z.map(), which admits anything",
    ]);
    expect(said("const a = z.object({}).passthrough();")).toEqual([
      "a: a shape opened by .passthrough()",
    ]);
    expect(said("const a = z.object({}).loose();")).toEqual([
      "a: a shape opened by .loose()",
    ]);
    expect(said("const a = z.object({}).catchall(z.boolean());")).toEqual([
      "a: a shape opened by .catchall()",
    ]);
    expect(said("const a = z.tuple([z.boolean()]).rest(z.boolean());")).toEqual(
      ["a: a shape opened by .rest()"],
    );
  });

  it("takes a record's keys by name only while the name means an enum everywhere", () => {
    const record = "const a = z.record(keys, z.boolean());";
    const open = ["a: a record whose keys are not an enum"];
    expect(said(`const keys = z.enum(K);\n${record}`)).toEqual([]);
    expect(
      said(
        'const keys = z.literal("b");\nconst a = z.partialRecord(keys, z.boolean());',
      ),
    ).toEqual([]);
    expect(said(`const keys = z.enum(K).optional();\n${record}`)).toEqual(open);
    expect(said(`const keys = z.string().max(5);\n${record}`)).toEqual(open);
    expect(said(`const keys = K;\n${record}`)).toEqual(open);
    // A parameter of the same name is something else under it.
    expect(
      said(
        `const keys = z.enum(K);\nfunction f(keys: z.ZodType) { return z.record(keys, z.boolean()); }`,
      ),
    ).toEqual(["f(): a record whose keys are not an enum"]);

    // Across files: the name is read by its spelling.
    const zod = 'import { z } from "zod";\n';
    const declares = ["a.ts", `${zod}export const keys = z.enum(K);`] as const;
    const uses = ["b.ts", `${zod}${record}`] as const;
    const reuses = ["c.ts", "const keys = [1, 2];"] as const;
    const leaves = (sources: readonly (readonly [string, string])[]) =>
      unboundedLeaves(uses[1], uses[0], closedNames(sources)).map(
        ({ what }) => what,
      );
    expect(leaves([declares, uses])).toEqual([]);
    expect(leaves([uses])).toEqual(["a record whose keys are not an enum"]);
    expect(leaves([declares, uses, reuses])).toEqual([
      "a record whose keys are not an enum",
    ]);
  });

  it("takes a record's size from its keys", () => {
    expect(said("const a = z.record(z.string().max(5), z.boolean());")).toEqual(
      ["a: a record whose keys are not an enum"],
    );
    expect(said("const a = z.record(keys, z.boolean());")).toEqual([
      "a: a record whose keys are not an enum",
    ]);
    expect(said("const a = z.partialRecord(keys, z.boolean());")).toEqual([
      "a: a record whose keys are not an enum",
    ]);
    expect(said("const a = z.record();")).toEqual([
      "a: a record whose keys are not an enum",
    ]);
    expect(said("const a = z.record(z.enum(K), z.number());")).toEqual([
      "a: a number with no .max(), .lte() or .lt()",
    ]);
    expect(said('const a = z.record(z.literal("b"), z.boolean());')).toEqual(
      [],
    );
    expect(said("const a = z.partialRecord(z.enum(K), z.boolean());")).toEqual(
      [],
    );
  });

  it("passes what has one size, what only holds others, and what builds no schema", () => {
    expect(
      said(
        [
          "const a = z.object({",
          '  b: z.enum(["x"]), c: z.literal(1), d: z.boolean(), e: z.date(),',
          "  f: z.null(), g: z.undefined(), h: z.nan(), i: z.never(),",
          "  j: z.void(), k: z.symbol(), l: z.stringbool(),",
          "  m: z.coerce.boolean(), n: z.coerce.date(),",
          "});",
          "const o = z.strictObject({ p: z.union([z.null(), z.boolean()]) });",
          'const q = z.discriminatedUnion("t", [z.object({ t: z.literal(1) })]);',
          "const r = z.tuple([z.boolean()]);",
          "const s = z.intersection(a, o);",
          "const t = z.lazy(() => a);",
          "const u = z.optional(z.nullable(z.nullish(z.boolean())));",
          "const v = z.pipe(a, o);",
          "const w = z.preprocess(String, z.boolean());",
          "const x = z.toJSONSchema(a);",
          "z.config({ jitless: true });",
          "const names = z.registry<{ id: string }>();",
          "const words = z.globalRegistry.get(a);",
          "const y = [z.prettifyError(e), z.treeifyError(e), z.flattenError(e)];",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("holds a sized builder's maximum to a number or a constant's name", () => {
    expect(said("const a = textUpTo(80);")).toEqual([]);
    expect(said("const a = textUpTo(NAME_MAX, COPY.long).min(1);")).toEqual([]);
    expect(said("const a = listUpTo(item, LIMITS.items);")).toEqual([]);
    expect(said("const a = amountUpTo(LONGEST_MS, COPY.long);")).toEqual([]);
    expect(said("const a = amountUpTo(Infinity);")).toEqual([
      "a: amountUpTo() with no number or named constant for its maximum",
    ]);
    expect(said("const a = textUpTo(Infinity);")).toEqual([
      "a: textUpTo() with no number or named constant for its maximum",
    ]);
    expect(said("const a = textUpTo(Number.MAX_SAFE_INTEGER);")).toEqual([
      "a: textUpTo() with no number or named constant for its maximum",
    ]);
    expect(said("const a = textUpTo(NAME_MAX * 2);")).toEqual([
      "a: textUpTo() with no number or named constant for its maximum",
    ]);
    expect(said("const a = textUpTo();")).toEqual([
      "a: textUpTo() with no number or named constant for its maximum",
    ]);
    // A list's maximum is its second argument.
    expect(said("const a = listUpTo(80);")).toEqual([
      "a: listUpTo() with no number or named constant for its maximum",
    ]);
    expect(said("const a = listUpTo(item, Infinity);")).toEqual([
      "a: listUpTo() with no number or named constant for its maximum",
    ]);
    // Only a call of the builder itself.
    expect(said("const a = other.textUpTo(Infinity);")).toEqual([]);
    expect(said("const a = upTo(Infinity);")).toEqual([]);
  });

  it("fails closed on a builder it does not know", () => {
    expect(said("const a = z.templateLiteral([z.literal(1)]);")).toEqual([
      "a: z.templateLiteral() with no .max() or .length()",
    ]);
    expect(said("const a = z.file().max(1024);")).toEqual([]);
  });

  it("does not take a check for a schema", () => {
    expect(said("const a = z.string().check(z.regex(/x/u)).max(5);")).toEqual(
      [],
    );
    expect(said("const a = z.string().check(z.regex(/x/u));")).toEqual([
      "a: z.string() with no .max() or .length()",
    ]);
    // Only an argument of `.check()` is one.
    expect(said("const a = z.string().max(5).refine(z.regex(/x/u));")).toEqual([
      "a: z.regex() with no .max() or .length()",
    ]);
    expect(said("const a = check(z.regex(/x/u));")).toEqual([
      "a: z.regex() with no .max() or .length()",
    ]);
  });

  it("keys a leaf by the names it sits under", () => {
    expect(
      said(
        [
          "export function press() {",
          "  const inner = z.object({",
          '    "quoted-key": z.string(),',
          "    7: z.array(z.int().max(1)),",
          "    [computed]: z.string(),",
          "  });",
          "  return inner;",
          "}",
          "export default z.string();",
          "const [first] = [z.string()];",
        ].join("\n"),
      ),
    ).toEqual([
      "press().inner.quoted-key: z.string() with no .max() or .length()",
      "press().inner.7: a list with no .max() or .length()",
      "press().inner.[computed]: z.string() with no .max() or .length()",
      "(module): z.string() with no .max() or .length()",
      "(module): z.string() with no .max() or .length()",
    ]);
    expect(leavesIn('import { z } from "zod";\n\nz.string();')).toEqual([
      {
        key: "probe.ts (module)",
        line: 3,
        what: "z.string() with no .max() or .length()",
      },
    ]);
  });

  it("finds zod's builders however a file imports them", () => {
    const leaf = "const a = zod.string();";
    expect(leavesIn(`import { z as zod } from "zod";\n${leaf}`)).toHaveLength(
      1,
    );
    expect(leavesIn(`import * as zod from "zod";\n${leaf}`)).toHaveLength(1);
    expect(
      leavesIn(`import { z as zod } from "zod/v4";\n${leaf}`),
    ).toHaveLength(1);
    // Not zod's: another package, a type, a default import, no import.
    expect(leavesIn(`import { z as zod } from "zodiac";\n${leaf}`)).toEqual([]);
    expect(leavesIn(`import type { z as zod } from "zod";\n${leaf}`)).toEqual(
      [],
    );
    expect(leavesIn(`import { type z as zod } from "zod";\n${leaf}`)).toEqual(
      [],
    );
    expect(leavesIn(`import zod from "zod";\n${leaf}`)).toEqual([]);
    expect(leavesIn(`import "zod";\n${leaf}`)).toEqual([]);
    expect(leavesIn(leaf)).toEqual([]);
    // A call on something else, or on the name itself.
    expect(
      said("const a = y.string(); const b = z(); const c = f().string();"),
    ).toEqual([]);
  });

  it("refuses a builder imported past `z`", () => {
    expect(leavesIn('import { string, ZodError, z } from "zod";')).toEqual([
      {
        key: "probe.ts (module)",
        line: 1,
        what: "`string` imported from zod: reach its builders through `z`",
      },
    ]);
  });

  it("reads JSX in a .tsx file", () => {
    expect(
      leavesIn(
        'import { z } from "zod";\nconst a = <p>{z.string().parse(b)}</p>;',
        "src/x.tsx",
      ),
    ).toEqual([
      {
        key: "src/x.tsx a",
        line: 2,
        what: "z.string() with no .max() or .length()",
      },
    ]);
  });

  it("takes a schema a helper returns as bounded where the helper builds it", () => {
    expect(
      said(`
        function requiredNote() {
          return z.string().trim().min(1).max(500);
        }
        const a = z.object({ note: requiredNote() });
      `),
    ).toEqual([]);
    expect(
      said(`
        function looseNote() {
          return z.string().trim().min(1);
        }
        const a = z.object({ note: looseNote() });
      `),
    ).toEqual(["looseNote(): z.string() with no .max() or .length()"]);
  });

  describe("a held file", () => {
    const schema = [
      "src/a/list.ts",
      'import raw from "../list.json?raw";\nconst listSchema = z.array(z.string());\nexport function list() { return listSchema.parse(JSON.parse(raw)); }',
    ] as const;
    const row = "src/a/list.ts listSchema";

    it("holds for a private schema parsed once, over a file an import bundles", () => {
      expect(
        heldFileProblems(row, "src/list.json", [schema], isAlwaysThere),
      ).toEqual([]);
    });

    it("holds for a file read by its literal path", () => {
      const reader = [
        "e2e/teardown.ts",
        'readFileSync("e2e/baseline.json", "utf8")',
      ] as const;
      expect(
        heldFileProblems(
          row,
          "e2e/baseline.json",
          [schema, reader],
          isAlwaysThere,
        ),
      ).toEqual([]);
    });

    it("refuses a file nothing imports or reads, and one that is not there", () => {
      expect(
        heldFileProblems(row, "src/other.json", [schema], () => false),
      ).toEqual([
        "src/other.json does not exist",
        "nothing imports src/other.json or reads it by its path",
      ]);
    });

    it("refuses a schema another file could parse, or this one parses twice", () => {
      const exported = [
        schema[0],
        schema[1].replace("const listSchema", "export const listSchema"),
      ] as const;
      const named = [
        schema[0],
        `${schema[1]}\nexport { listSchema };`,
      ] as const;
      const twice = [
        schema[0],
        `${schema[1]}\nconst again = listSchema.safeParse([]);`,
      ] as const;
      expect(
        [exported, named, twice].map((file) =>
          heldFileProblems(row, "src/list.json", [file], isAlwaysThere),
        ),
      ).toEqual([
        ["listSchema is exported"],
        ["listSchema is exported"],
        ["listSchema is parsed at more than one site"],
      ]);
    });
  });

  it("covers a key and what is under it, and nothing beside it", () => {
    expect(doesCover("src/a.ts body", "src/a.ts body")).toBe(true);
    expect(doesCover("src/a.ts body", "src/a.ts body.name")).toBe(true);
    expect(doesCover("src/a.ts body", "src/a.ts bodyOther")).toBe(false);
    expect(doesCover("src/a.ts body.name", "src/a.ts body")).toBe(false);
  });
});
