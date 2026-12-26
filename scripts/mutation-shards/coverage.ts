/**
 * What main's report for each shard says about its tests (designs 259
 * and 360): the reports `scripts/main-mutation-reports.sh` leaves at
 * `<dir>/<slug>/stryker-incremental.json`, the same ones a PR shard's
 * seed reads. A test file covers the shard when any mutant lists one of
 * its tests in `coveredBy` or `killedBy`. The report also says whether
 * the shard has a static mutant (Stryker's own `static` flag), and which
 * test files it knows.
 *
 * A report is an artifact a run uploaded, so it is `unknown` until parsed.
 * One that is missing or does not parse leaves its shard out of the
 * coverage, and `select.ts` keeps a shard it knows nothing about.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

import type { Coverage, Shard, ShardCoverage } from "./select";

const testIds = z.array(z.string()).optional();
const mutantSchema = z.object({
  coveredBy: testIds,
  killedBy: testIds,
  static: z.boolean().optional(),
});
const sourceSchema = z.object({ mutants: z.array(mutantSchema) });
const testSchema = z.object({ id: z.string() });
const testFileSchema = z.object({ tests: z.array(testSchema) });

export const reportSchema = z.object({
  files: z.record(z.string(), sourceSchema),
  testFiles: z.record(z.string(), testFileSchema),
});

/**
The test file each test id in a report belongs to.
*/
export function testFileOf(
  testFiles: Record<string, { tests: { id: string }[] }>,
): Map<string, string> {
  const fileOf = new Map<string, string>();
  for (const [file, { tests }] of Object.entries(testFiles)) {
    for (const { id } of tests) fileOf.set(id, file);
  }
  return fileOf;
}

/**
What a report says about a shard's tests, or undefined when it is not a
report.
*/
export function shardCoverage(report: unknown): ShardCoverage | undefined {
  const parsed = reportSchema.safeParse(report);
  if (!parsed.success) return undefined;
  const fileOf = testFileOf(parsed.data.testFiles);
  const tests = new Set<string>();
  let hasStatic = false;
  for (const { mutants } of Object.values(parsed.data.files)) {
    for (const { coveredBy = [], killedBy = [], static: isStatic } of mutants) {
      hasStatic ||= isStatic === true;
      for (const id of [...coveredBy, ...killedBy]) {
        const file = fileOf.get(id);
        if (file !== undefined) tests.add(file);
      }
    }
  }
  return { tests, known: new Set(fileOf.values()), hasStatic };
}

function readReport(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

export function readCoverage(
  directory: string,
  shards: readonly Shard[],
): Coverage {
  const coverage = new Map<string, ShardCoverage>();
  for (const shard of shards) {
    const file = path.join(directory, shard.slug, "stryker-incremental.json");
    const found = shardCoverage(readReport(file));
    if (found !== undefined) coverage.set(shard.name, found);
  }
  return coverage;
}
