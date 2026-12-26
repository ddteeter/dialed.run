/**
 * The import graph `select.ts` decides from (design 259): every file under
 * `src`, `test`, `e2e`, `scripts` and `acceptance`, with vitest's config,
 * the local imports between them as dependency-cruiser resolves them (the
 * same resolver the commit gate's boundary rules use, tsconfig aliases
 * included), and the files whose imports it cannot see in full.
 *
 * `acceptance` is there because tests load its specs with a glob, and the
 * config because it names the setup files: both load test helpers (design
 * 465). `design`'s scripts are there because the iOS design generator
 * loads them: what one of them imported would show.
 *
 * Type-only imports are left out: they run nothing, so they cannot change
 * whether a mutant is killed.
 *
 * It also reads the string literals of those files, for the paths they
 * read at runtime (design 360).
 */
import { readFileSync } from "node:fs";
import nodePath from "node:path";

import { cruise, type IModule } from "dependency-cruiser";
import extractTSConfig from "dependency-cruiser/config-utl/extract-ts-config";
import ts from "typescript";

import { parse, pickNodes } from "../diagrams/syntax";
import { doesGlobMatch } from "./literals";
import type { Graph } from "./select";

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
// A relative path or a tsconfig alias (`#/…`, `@/…`): a file of ours. A
// package (`zod`, `cloudflare:workers`) that does not resolve is not.
const OURS = /^(?:\.{1,2}\/|[#@]\/)/u;

/**
The file ESLint loads by itself from the folder it runs in, with the rules it
imports: no import of ours names it.
*/
const ESLINT_CONFIG = "eslint.config.js";

const FOLDERS = ["src", "test", "e2e", "scripts", "acceptance"] as const;

async function cruiseOurFiles(): Promise<readonly IModule[]> {
  const { output } = await cruise(
    [...FOLDERS, "design/*.js", "vitest.config.ts", ESLINT_CONFIG],
    {
      doNotFollow: { path: "node_modules" },
      tsConfig: { fileName: "tsconfig.json" },
      tsPreCompilationDeps: false,
    },
    undefined,
    { tsConfig: extractTSConfig("tsconfig.json") },
  );
  if (typeof output === "string") {
    throw new TypeError("expected the cruise as modules, got text");
  }
  return output.modules;
}

/**
A glob that ends in an extension code does not have, such as
`**\/*.txt`: it matches data, never a module that runs (design 360).
*/
const DATA_GLOB = /\.[A-Za-z0-9]+$/u;

/**
The patterns an `import.meta.glob` call is given, when they are written
as string literals, one or an array of them.
*/
function globPatterns(call: ts.CallExpression): string[] | undefined {
  const [first] = call.arguments;
  if (first === undefined) return undefined;
  if (ts.isStringLiteralLike(first)) return [first.text];
  if (!ts.isArrayLiteralExpression(first)) return undefined;
  const patterns = first.elements.filter((element) =>
    ts.isStringLiteralLike(element),
  );
  return patterns.length === first.elements.length
    ? patterns.map((element) => element.text)
    : undefined;
}

/**
Whether every pattern of the call matches only data files.
*/
function isDataOnly(call: ts.CallExpression): boolean {
  const patterns = globPatterns(call);
  return (
    patterns
      ?.filter((pattern) => !pattern.startsWith("!"))
      .every((pattern) => DATA_GLOB.test(pattern) && !CODE.test(pattern)) ===
    true
  );
}

/**
The `import.meta.glob` calls that load modules, not `?raw` text or data
files. Their keys are files the resolver never sees, loaded and run.
*/
function moduleGlobs(path: string, text: string): ts.CallExpression[] {
  const file = parse(path, text);
  return pickNodes(file, (node) =>
    ts.isCallExpression(node) &&
    node.expression.getText(file) === "import.meta.glob" &&
    !node.getText(file).includes('"?raw"') &&
    !isDataOnly(node)
      ? node
      : undefined,
  );
}

export function hasModuleGlob(path: string, text: string): boolean {
  return moduleGlobs(path, text).length > 0;
}

/**
A glob as a path from the repository's root, or undefined when it is not
one: an alias, a `.` or a `..` past its opening, or a pattern that can match outside the folders the graph holds.
*/
function globFromRoot(path: string, pattern: string): string | undefined {
  const isRelative = /^\.{1,2}\//u.test(pattern);
  if (!isRelative && !pattern.startsWith("/")) return undefined;
  // Past its opening, a `..` cannot be joined: it may undo a `**` or sit in
  // a brace.
  const rest = pattern.replace(/^(?:\.{1,2}\/)+/u, "");
  if (rest.includes("..") || rest.includes("./")) return undefined;
  const rooted = isRelative
    ? nodePath.join(nodePath.dirname(path), pattern)
    : nodePath.normalize(pattern.slice(1));
  return FOLDERS.some((folder) => rooted.startsWith(`${folder}/`))
    ? rooted
    : undefined;
}

/**
Vitest's own loaders: they take a path the resolver does not follow.
*/
const VITEST_LOADERS = new Set([
  "vi.importActual",
  "vi.importMock",
  "importOriginal",
]);

/**
Whether a call loads a module in a way the graph does not read: one of
vitest's loaders, a `require` of a computed path, a glob with a `base`.
*/
function isUnreadLoader(node: ts.Node, file: ts.SourceFile): boolean {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  const name = callee.getText(file);
  const [first, options] = node.arguments;
  if (name === "import.meta.glob") {
    return options !== undefined && /\bbase\b/u.test(options.getText(file));
  }
  const isRequire =
    name === "require" ||
    (ts.isCallExpression(callee) &&
      callee.expression.getText(file) === "createRequire");
  return isRequire
    ? first === undefined || !ts.isStringLiteralLike(first)
    : VITEST_LOADERS.has(name);
}

/**
Whether the end of a template is a path written out to a code file's name,
as `/design/tokens.js` is. It has to open with a `/`, so that the first name
in it is whole, and to go down only.
*/
function isWrittenOut(tail: string): boolean {
  const [opening, ...names] = tail.split("/");
  const last = names.at(-1) ?? "";
  return (
    opening === "" &&
    names.every((name) => /^[\w.-]+$/u.test(name) && !/^\.+$/u.test(name)) &&
    CODE.test(last) &&
    !last.startsWith(".")
  );
}

/**
How the glob for such a path opens. No glob a file writes opens so:
`globFromRoot` places each one under a folder.
*/
const ANYWHERE = "**/";

/**
A written end as a glob. A `.js` is the TypeScript file of that name too,
which is what Vite loads when there is no such `.js`.
*/
function globOfTail(tail: string): string {
  const withSources = tail
    .slice(1)
    .replace(/\.js$/u, ".{js,ts,tsx}")
    .replace(/\.jsx$/u, ".{jsx,tsx}")
    .replace(/\.([cm])js$/u, ".{$1js,$1ts}");
  return `${ANYWHERE}${withSources}`;
}

/**
What an `import(…)` of a computed path can load: every file whose path ends
as the path does, as a glob, when that end is written out in a template
(`${at}/design/tokens.js`). `readGraph` holds it to match a file it knows.
Undefined when it is not, since nothing says what
the path names; `[]` for a path the resolver reads.
*/
function importedByPath(node: ts.Node): string[] | undefined {
  if (
    !ts.isCallExpression(node) ||
    node.expression.kind !== ts.SyntaxKind.ImportKeyword
  ) {
    return [];
  }
  const [target] = node.arguments;
  if (target !== undefined && ts.isStringLiteralLike(target)) return [];
  const tail =
    target !== undefined && ts.isTemplateExpression(target)
      ? target.templateSpans.at(-1)?.literal.text
      : undefined;
  return tail !== undefined && isWrittenOut(tail)
    ? [globOfTail(tail)]
    : undefined;
}

/**
The globs of the modules a file loads, from the repository's root, or
undefined when its text cannot say what it loads: an `import(…)` of a
computed path with no end written out (`importedByPath`), a glob that is not
written out, one `globFromRoot` cannot place, a loader the graph does not read (`isUnreadLoader`). A `!` pattern
only takes files away, so it is left out.
*/
export function modulesLoaded(
  path: string,
  text: string,
): string[] | undefined {
  const file = parse(path, text);
  const globs: string[] = [];
  const computed = pickNodes(file, (node) => ({ globs: importedByPath(node) }));
  for (const tails of computed) {
    if (tails.globs === undefined) return undefined;
    globs.push(...tails.globs);
  }
  if (pickNodes(file, (node) => isUnreadLoader(node, file) || undefined)[0]) {
    return undefined;
  }
  for (const call of moduleGlobs(path, text)) {
    const patterns = globPatterns(call);
    if (patterns === undefined) return undefined;
    for (const pattern of patterns) {
      if (pattern.startsWith("!")) continue;
      const rooted = globFromRoot(path, pattern);
      if (rooted === undefined) return undefined;
      globs.push(rooted);
    }
  }
  return globs;
}

/**
A word every load the resolver cannot see has: read before the file is
parsed, since most files have none.
*/
const SUSPECT =
  /\b(?:import|require)\s*\(|import\.meta\.glob|createRequire|importActual|importMock|importOriginal/u;

/**
What a file's own syntax hides from the resolver: `[]` when nothing, the
globs of the modules it loads, or undefined when that cannot be read.
*/
function hiddenImports(path: string): string[] | undefined {
  if (!CODE.test(path)) return [];
  const text = readFileSync(path, "utf8");
  return SUSPECT.test(text) ? modulesLoaded(path, text) : [];
}

/**
The `name: value` a value is written in, when its name is this one.
*/
function propertyNamed(
  value: ts.Node,
  name: string,
): ts.PropertyAssignment | undefined {
  const { parent } = value;
  return ts.isPropertyAssignment(parent) &&
    ts.isIdentifier(parent.name) &&
    parent.name.text === name
    ? parent
    : undefined;
}

/**
Whether a literal is in Vite's `watch: { ignored: […] }` list: a path the
file says to leave alone, not one it reads. `vite.config.ts` lists `ios/`
there, so every change to the iOS app ran every shard (#2252).
*/
function isIgnoredByWatch(literal: ts.Node): boolean {
  if (!ts.isArrayLiteralExpression(literal.parent)) return false;
  const ignored = propertyNamed(literal.parent, "ignored");
  return (
    ignored !== undefined &&
    propertyNamed(ignored.parent, "watch") !== undefined
  );
}

/**
A file's string literals and the text pieces of its template literals:
where a path it reads at runtime is named (design 360).
*/
export function pathLiterals(path: string, text: string): string[] {
  return pickNodes(parse(path, text), (node) =>
    (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) &&
    !isIgnoredByWatch(node)
      ? node.text
      : undefined,
  );
}

/**
The literals of every code file in the graph, by file.
*/
export function readPathLiterals(graph: Graph): Map<string, string[]> {
  const literals = new Map<string, string[]>();
  for (const path of graph.imports.keys()) {
    // ESLint's patterns say which rules a file gets. They read no file.
    if (path === ESLINT_CONFIG || !CODE.test(path)) continue;
    literals.set(path, pathLiterals(path, readFileSync(path, "utf8")));
  }
  return literals;
}

/**
A module's local imports, as resolved, and whether each one did.
*/
export function localImports(module: Pick<IModule, "dependencies">): {
  readonly imports: string[];
  readonly isResolved: boolean;
} {
  const imports: string[] = [];
  let isResolved = true;
  for (const dependency of module.dependencies) {
    if (dependency.couldNotResolve) {
      if (OURS.test(dependency.module)) isResolved = false;
    } else if (!dependency.resolved.startsWith("node_modules/")) {
      imports.push(dependency.resolved);
    }
  }
  return { imports, isResolved };
}

/**
The files these globs match, or undefined when the written end of a computed
path matches none: it names a file the graph does not hold, and nothing says
what that one loads.
*/
export function filesLoaded(
  globs: readonly string[],
  files: readonly string[],
): string[] | undefined {
  const isUnknown = globs.some(
    (glob) =>
      glob.startsWith(ANYWHERE) &&
      files.every((file) => !doesGlobMatch(file, glob)),
  );
  return isUnknown
    ? undefined
    : files.filter((file) => globs.some((glob) => doesGlobMatch(file, glob)));
}

/**
Whether a file runs ESLint: it makes a `new ESLint(…)`.
*/
export function doesRunEslint(path: string, text: string): boolean {
  if (!text.includes("ESLint")) return false;
  const file = parse(path, text);
  const made = pickNodes(file, (node) =>
    ts.isNewExpression(node) && node.expression.getText(file) === "ESLint"
      ? node
      : undefined,
  );
  return made.length > 0;
}

/**
What a file loads with no import of its own to show for it.
*/
function implicitImports(path: string): string[] {
  return CODE.test(path) && doesRunEslint(path, readFileSync(path, "utf8"))
    ? [ESLINT_CONFIG]
    : [];
}

export async function readGraph(): Promise<Graph> {
  const modules = await cruiseOurFiles();
  const imports = new Map<string, string[]>();
  const unseen = new Set<string>();
  const globs = new Map<string, string[]>();
  const files: string[] = [];
  for (const module of modules) {
    const { source } = module;
    if (source.startsWith("node_modules/")) continue;
    const local = localImports(module);
    imports.set(source, [...local.imports, ...implicitImports(source)]);
    files.push(source);
    const hidden = hiddenImports(source);
    if (local.isResolved && hidden?.length === 0) continue;
    unseen.add(source);
    if (hidden !== undefined && local.isResolved) globs.set(source, hidden);
  }
  const globbed = new Map<string, string[]>();
  for (const [source, patterns] of globs) {
    const found = filesLoaded(patterns, files);
    if (found !== undefined) globbed.set(source, found);
  }
  return { imports, unseen, globbed };
}
