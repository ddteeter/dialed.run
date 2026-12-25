/**
 * The Mutation workflow's shard list (`.github/workflows/mutation.yml`,
 * the `scopes` job; design 259).
 *
 *   tsx scripts/mutation-shards.ts                      every shard (a push to main)
 *   tsx scripts/mutation-shards.ts <changes> <reports>  the shards a PR's own diff can affect
 *   tsx scripts/mutation-shards.ts --docs-only <changes> `true` when no shard runs
 *   tsx scripts/mutation-shards.ts --static-budget <report> <shard>
 *
 * `<changes>` holds `git diff -z --name-status --no-renames` output, and
 * `<reports>` is where `scripts/main-mutation-reports.sh` put main's shard
 * reports (a missing one keeps its shard). Prints the
 * matrix as one line of JSON, `[{ mutate, name, slug }]`, and says on stderr
 * why each shard was kept. The decisions are in `mutation-shards/select.ts`.
 *
 * `--docs-only` is asked of the PR's own diff first: `true` when it
 * changes only docs that nothing reads (`mutation-shards/docs.ts`, design
 * 360), and the workflow then runs no shard.
 *
 * `--static-budget` is asked after a shard runs, of the report it wrote:
 * it prints the shard's static mutants and minutes, and fails when a file
 * or the shard is over its budget (`mutation-shards/budget.ts`, design
 * 363), or a file has more RuntimeError mutants than its pin (#1850).
 */
import { readFileSync } from "node:fs";

import strykerConfig from "../stryker.conf.json";
import {
  budgetSchema,
  checkBudget,
  checkRuntimeErrors,
  countRuntimeErrors,
  countStatic,
  describeRuntimeErrors,
  describeVerdict,
} from "./mutation-shards/budget";
import staticBudget from "./mutation-shards/static-budget.json";
import { readCoverage } from "./mutation-shards/coverage";
import { isDocsOnly } from "./mutation-shards/docs";
import { readGraph, readPathLiterals } from "./mutation-shards/graph";
import { namedPaths } from "./mutation-shards/literals";
import {
  describeHelpers,
  keptShards,
  parseNameStatus,
  selectShards,
  shardsOf,
} from "./mutation-shards/select";

const shards = shardsOf(strykerConfig.mutate);
const argv = process.argv.slice(2);
const [changesFile, reportsDirectory] = argv;

if (changesFile === undefined) {
  console.log(JSON.stringify(shards));
} else if (argv[0] === "--static-budget") {
  const [, reportFile, shard] = argv;
  if (reportFile === undefined || shard === undefined) {
    throw new Error(
      "usage: tsx scripts/mutation-shards.ts --static-budget <report> <shard>",
    );
  }
  const report: unknown = JSON.parse(readFileSync(reportFile, "utf8"));
  const count = countStatic(report);
  const errors = countRuntimeErrors(report);
  if (count === undefined || errors === undefined) {
    throw new Error(`${reportFile} is not a report`);
  }
  const budget = budgetSchema.parse(staticBudget);
  const verdict = checkBudget(shard, count, budget);
  const crashed = checkRuntimeErrors(errors, budget);
  for (const line of [
    ...describeVerdict(shard, count, verdict),
    ...describeRuntimeErrors(errors, crashed),
  ]) {
    console.log(line);
  }
  if (verdict.over.length + crashed.over.length > 0) process.exitCode = 1;
} else if (argv[0] === "--docs-only") {
  const [, ownChanges] = argv;
  if (ownChanges === undefined) {
    throw new Error(
      "usage: tsx scripts/mutation-shards.ts --docs-only <changes>",
    );
  }
  const graph = await readGraph();
  const changes = parseNameStatus(readFileSync(ownChanges, "utf8"));
  const named = namedPaths(readPathLiterals(graph));
  console.log(String(isDocsOnly(changes, graph, named)));
} else if (reportsDirectory === undefined) {
  throw new Error("usage: tsx scripts/mutation-shards.ts <changes> <reports>");
} else {
  const changes = parseNameStatus(readFileSync(changesFile, "utf8"));
  const graph = await readGraph();
  const named = namedPaths(readPathLiterals(graph));
  const selection = selectShards(
    shards,
    changes,
    graph,
    readCoverage(reportsDirectory, shards),
    named,
  );
  if (selection.kind === "all") {
    console.error(`Every shard: ${selection.reason}.`);
  } else {
    for (const line of describeHelpers(shards, changes, graph, named)) {
      console.error(line);
    }
    for (const [name, why] of selection.kept) console.error(`${name}: ${why}`);
    console.error(
      `${String(selection.kept.size)} of ${String(shards.length)} shards.`,
    );
  }
  console.log(JSON.stringify(keptShards(shards, selection)));
}
