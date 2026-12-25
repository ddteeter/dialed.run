/**
 * Proof for the shard picker's helper rule (design 465), run by hand:
 *
 *   sh scripts/main-mutation-reports.sh <digest> <reports>
 *   tsx scripts/mutation-picker-proof.ts <reports>
 *
 * Main's cold run records which test killed each mutant. If a changed
 * file can alter that kill, the test loads the file, so the picker has to
 * keep the mutant's shard. This asks it of every recorded kill and every
 * file the killing test imports that no shard mutates, and fails when a
 * shard is missing.
 *
 * What a test imports is worked out here with TypeScript's own resolver,
 * not with the picker's graph, so an import missing from that graph shows.
 * It does not read what a test loads by glob, by a path in a literal or by
 * a computed import. Files under `src/` are left out, as the picker leaves
 * them out (design 465, "The gap in src/").
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";

import strykerConfig from "../stryker.conf.json";
import { reachBy } from "./lib/reach";
import {
  readCoverage,
  reportSchema,
  testFileOf,
} from "./mutation-shards/coverage";
import { readGraph, readPathLiterals } from "./mutation-shards/graph";
import { namedPaths } from "./mutation-shards/literals";
import {
  isInScope,
  keptShards,
  selectShards,
  shardsOf,
} from "./mutation-shards/select";

const root = process.cwd();
const { options } = ts.parseJsonConfigFileContent(
  ts.readConfigFile("tsconfig.json", (file) => readFileSync(file, "utf8"))
    .config,
  ts.sys,
  root,
);

/**
The files a file imports as it runs, as TypeScript resolves them, from the
root. Read from the compiled text, which has no type-only import left.
*/
function importsOf(file: string): string[] {
  if (!/\.(?:[cm]?[jt]s|[jt]sx)$/u.test(file)) return [];
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: options,
    fileName: file,
  });
  const { importedFiles } = ts.preProcessFile(outputText);
  return importedFiles
    .map(({ fileName }) =>
      ts.resolveModuleName(
        // `./motion.js?raw` reads the file's text: still that file.
        fileName.split("?", 1).join(""),
        path.resolve(file),
        options,
        ts.sys,
      ),
    )
    .map(({ resolvedModule }) => resolvedModule)
    .filter(
      (found): found is ts.ResolvedModuleFull =>
        found !== undefined && found.isExternalLibraryImport !== true,
    )
    .map((found) => path.relative(root, found.resolvedFileName));
}

/**
How many of a report's mutants each test file is recorded as killing.
*/
function killsIn(file: string): Map<string, number> {
  const report = reportSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  const fileOf = testFileOf(report.testFiles);
  const kills = new Map<string, number>();
  for (const { mutants } of Object.values(report.files)) {
    for (const { killedBy: ids = [] } of mutants) {
      const tests = new Set(ids.map((id) => fileOf.get(id)));
      for (const test of tests) {
        if (test !== undefined) kills.set(test, (kills.get(test) ?? 0) + 1);
      }
    }
  }
  return kills;
}

const reports = process.argv[2];
if (reports === undefined) {
  throw new Error("usage: tsx scripts/mutation-picker-proof.ts <reports>");
}
const shards = shardsOf(strykerConfig.mutate);
const coverage = readCoverage(reports, shards);
const graph = await readGraph();
const named = namedPaths(readPathLiterals(graph));
const imports = new Map<string, readonly string[]>();
const keptFor = new Map<string, ReadonlySet<string>>();

/**
The files a test loads, through any chain, that no shard mutates.
*/
function helpersOf(test: string): string[] {
  const loaded = reachBy([test], (file) => {
    const found = imports.get(file) ?? importsOf(file);
    imports.set(file, found);
    return found;
  });
  return [...loaded].filter(
    (file) =>
      file !== test &&
      !file.startsWith("src/") &&
      shards.every((shard) => !isInScope(shard, file)),
  );
}

/**
The shards the picker keeps when only this file changed.
*/
function shardsKept(helper: string): ReadonlySet<string> {
  const known = keptFor.get(helper);
  if (known !== undefined) return known;
  const change = { path: helper, deleted: false };
  const selection = selectShards(shards, [change], graph, coverage, named);
  const kept = new Set(keptShards(shards, selection).map(({ name }) => name));
  keptFor.set(helper, kept);
  return kept;
}

let pairs = 0;
// Test files the report knows and this checkout does not: what they loaded
// cannot be read, so they are counted and named, not checked.
const gone = new Set<string>();
const missed: string[] = [];
const reported = shards.filter((shard) => coverage.has(shard.name));
for (const { name, slug } of reported) {
  const report = path.join(reports, slug, "stryker-incremental.json");
  for (const [test, kills] of killsIn(report)) {
    if (!existsSync(test)) {
      gone.add(test);
      continue;
    }
    for (const helper of helpersOf(test)) {
      pairs += kills;
      if (shardsKept(helper).has(name)) continue;
      missed.push(`${helper}: ${name}, ${String(kills)} killed by ${test}`);
    }
  }
}
console.log(
  `${String(keptFor.size)} files in ${String(coverage.size)} shards: ${String(pairs)} pairs of a file and a kill by a test that loads it, ${String(missed.length)} outside the shards the picker keeps.`,
);
if (gone.size > 0)
  console.log(`Not checked, gone since: ${[...gone].join(", ")}.`);
for (const line of missed) console.error(line);
if (missed.length > 0) process.exitCode = 1;
