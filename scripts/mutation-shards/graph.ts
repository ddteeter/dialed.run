/**
 * The import graph `select.ts` decides from (design 259): every file under
 * `src`, `test`, `e2e` and `scripts`, the local imports between them as
 * dependency-cruiser resolves them (the same resolver the commit gate's
 * boundary rules use, tsconfig aliases included), and the files whose
 * imports it cannot see in full.
 *
 * Type-only imports are left out: they run nothing, so they cannot change
 * whether a mutant is killed.
 *
 * It also reads the string literals of those files, for the paths they
 * read at runtime (design 360).
 */
import { readFileSync } from "node:fs";

import { cruise, type IModule } from "dependency-cruiser";
import extractTSConfig from "dependency-cruiser/config-utl/extract-ts-config";
import ts from "typescript";

import { fileSyntax, parse } from "../diagrams/syntax";
import type { Graph } from "./select";

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
// A relative path or a tsconfig alias (`#/…`, `@/…`): a file of ours. A
// package (`zod`, `cloudflare:workers`) that does not resolve is not.
const OURS = /^(?:\.{1,2}\/|[#@]\/)/u;

async function cruiseOurFiles(): Promise<readonly IModule[]> {
  const { output } = await cruise(
    ["src", "test", "e2e", "scripts"],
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
Whether a file calls `import.meta.glob` for modules, not for `?raw` text
or for data files. Its keys are files the resolver never sees, loaded and
run.
*/
export function hasModuleGlob(path: string, text: string): boolean {
  const file = parse(path, text);
  let isFound = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(file) === "import.meta.glob" &&
      !node.getText(file).includes('"?raw"') &&
      !isDataOnly(node)
    ) {
      isFound = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return isFound;
}

/**
Whether a file's own syntax hides imports from the resolver.
*/
function doesHideImports(path: string): boolean {
  if (!CODE.test(path)) return false;
  const text = readFileSync(path, "utf8");
  const isSuspect =
    text.includes("import(") || text.includes("import.meta.glob");
  return (
    isSuspect &&
    (fileSyntax(path, text).computedImports.length > 0 ||
      hasModuleGlob(path, text))
  );
}

/**
A file's string literals and the text pieces of its template literals:
where a path it reads at runtime is named (design 360).
*/
export function pathLiterals(path: string, text: string): string[] {
  const file = parse(path, text);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/**
The literals of every code file in the graph, by file.
*/
export function readPathLiterals(graph: Graph): Map<string, string[]> {
  const literals = new Map<string, string[]>();
  for (const path of graph.imports.keys()) {
    if (!CODE.test(path)) continue;
    literals.set(path, pathLiterals(path, readFileSync(path, "utf8")));
  }
  return literals;
}

export async function readGraph(): Promise<Graph> {
  const modules = await cruiseOurFiles();
  const imports = new Map<string, string[]>();
  const unseen = new Set<string>();
  for (const { source, dependencies } of modules) {
    if (source.startsWith("node_modules/")) continue;
    const local: string[] = [];
    for (const dependency of dependencies) {
      if (dependency.couldNotResolve) {
        if (OURS.test(dependency.module)) unseen.add(source);
      } else if (!dependency.resolved.startsWith("node_modules/")) {
        local.push(dependency.resolved);
      }
    }
    imports.set(source, local);
    if (doesHideImports(source)) unseen.add(source);
  }
  return { imports, unseen };
}
