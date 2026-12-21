/**
 * `npm run build-on-call -- <shard> [<shard> …]`: the codemod of design
 * 373. Each module-scope value in the named Mutation shards' files
 * becomes a function that builds it, and every use calls it, so no
 * mutant in those files runs while a module loads.
 *
 * A shard is named as its job is, after "Mutation score: "
 * (`modules/call (ts)`), and `--all` names every one. With `--write` the
 * changed files are written and formatted; without it only the report
 * is printed: what would change, and each site left for a hand edit,
 * with the reason. A flow's story that cites a renamed constant
 * (`docs/diagrams/`) is given the new name with them.
 *
 * Only the reading and the writing are here. What converts is decided in
 * `scripts/build-on-call/`.
 */
import { globSync, readFileSync, writeFileSync } from "node:fs";
import nodePath from "node:path";

import { format, resolveConfig } from "prettier";
import ts from "typescript";

import strykerConfig from "../stryker.conf.json";
import { renameCites, renamesOf } from "./build-on-call/cites";
import { convert } from "./build-on-call/convert";
import type { Files } from "./build-on-call/plan";
import { HOLDERS } from "./build-on-call/scope";
import { isInScope, shardsOf, type Shard } from "./mutation-shards/select";

const ROOT = `${process.cwd()}/`;
const TEST_ROOTS = ["test/", "acceptance/", "e2e/"];

function readConfig(): ts.ParsedCommandLine {
  const config = ts.getParsedCommandLineOfConfigFile(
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
  if (config === undefined) throw new Error("tsconfig.json could not be read");
  return config;
}

function chosenShards(
  names: readonly string[],
  all: readonly Shard[],
): Shard[] {
  if (names.includes("--all")) return [...all];
  return names.map((name) => {
    const shard = all.find((candidate) => candidate.name === name);
    if (shard === undefined) throw new Error(`No Mutation shard named ${name}`);
    return shard;
  });
}

function pathOf(file: ts.SourceFile): string {
  return nodePath.relative(ROOT, file.fileName);
}

function filesFor(chosen: readonly Shard[], all: readonly Shard[]): Files {
  const isMutated = (path: string): boolean =>
    all.some((shard) => isInScope(shard, path));
  return {
    isTarget: (file) => chosen.some((shard) => isInScope(shard, pathOf(file))),
    doesFollow: (file) => {
      const path = pathOf(file);
      return (
        TEST_ROOTS.some((root) => path.startsWith(root)) && !isMutated(path)
      );
    },
    isFrozen: (file) => pathOf(file).endsWith(".gen.ts"),
    holdersOf: (file) => HOLDERS[pathOf(file)] ?? {},
  };
}

function placeOf(node: ts.Node): string {
  const source = node.getSourceFile();
  const { line } = source.getLineAndCharacterOfPosition(node.getStart());
  return `${pathOf(source)}:${String(line + 1)}`;
}

const names = process.argv
  .slice(2)
  .filter((argument) => argument !== "--write");
const shards = shardsOf(strykerConfig.mutate);
const config = readConfig();
const program = ts.createProgram(config.fileNames, {
  ...config.options,
  noEmit: true,
});
const { plan, texts, toReview } = convert(
  program,
  filesFor(chosenShards(names, shards), shards),
  ROOT,
);

for (const line of toReview) console.log(`to review: ${line}`);

for (const { node, name, why } of plan.refused) {
  console.log(`left for a hand edit: ${placeOf(node)} ${name}: ${why}`);
}
console.log(
  `${String(plan.changes.length)} constants become functions in ${String(texts.size)} files; ${String(plan.refused.length)} left for a hand edit`,
);

const renames = renamesOf(plan.changes, pathOf);
const stories = globSync("docs/diagrams/**/*.c4")
  .map((file) => {
    const text = readFileSync(file, "utf8");
    return { file, text, cited: renameCites(text, renames) };
  })
  .filter(({ text, cited }) => cited !== text);
console.log(
  `${String(stories.length)} stories cite a constant by its old name`,
);

if (process.argv.includes("--write")) {
  for (const [file, text] of texts) {
    const options = await resolveConfig(file);
    writeFileSync(file, await format(text, { ...options, filepath: file }));
  }
  for (const { file, cited } of stories) writeFileSync(file, cited);
  console.log(`wrote ${String(texts.size + stories.length)} files`);
}
