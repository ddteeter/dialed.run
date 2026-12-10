import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import { withoutNulls } from "../../src/modules/enrichment/model/json-schema";
import { productCodeSchema } from "../../src/lib/contracts";
import {
  callOutcomeShape,
  type Meter,
  outcomes,
  type Usage,
  usageSchema,
} from "../arms/record";

/**
 * The design-364 eval's raw logs, under `eval/pages/364-runs/` (gitignored
 * with the page cache), in `eval/arms/record.ts`'s shape: one JSON line a
 * call, appended as it finishes, so a run that stops resumes where it
 * stopped and the report is re-cut without asking anyone again.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RUNS = path.join(HERE, "..", "pages", "364-runs");

/**
 * What production knows of a page after the ladder and the model rung:
 * `matchPage`'s facts (`products/matching/page.ts`), plus the page title.
 */
export const pageFactsSchema = z.object({
  // fallow-ignore-next-line code-duplication -- an eval record's zod fields; it rhymes with other zod objects only in shape, unrelated data
  name: z.string().optional(),
  brand: z.string().optional(),
  categoryHint: z.string().optional(),
  type: z.string().optional(),
  composition: z.string().optional(),
  codes: z.array(productCodeSchema),
});
export type PageFacts = z.infer<typeof pageFactsSchema>;

/**
One case's read: the fetch, the ladder and the model rung, once per case.
*/
export const factsRecordSchema = z.object({
  caseId: z.string(),
  url: z.string(),
  /**
  Whether the page came from Firecrawl on this run (a cache miss, billed).
  */
  // fallow-ignore-next-line code-duplication -- an eval record's zod fields; it rhymes with other zod objects only in shape, unrelated data
  fetched: z.boolean(),
  fetchError: z.string().optional(),
  ladderRung: z.string().optional(),
  /**
  The ladder's own name, before the model filled any blank.
  */
  ladderName: z.string().optional(),
  rung: z.string().optional(),
  modelOutcome: z.enum(outcomes).optional(),
  modelDetail: z.string().optional(),
  modelLatencyMs: z.number().optional(),
  usage: z.array(usageSchema),
  facts: pageFactsSchema,
});
export type FactsRecord = z.infer<typeof factsRecordSchema>;

/**
One model arm's answer to one case on one run.
*/
export const decisionRecordSchema = z.object({
  arm: z.string(),
  rep: z.number(),
  caseId: z.string(),
  ...callOutcomeShape,
  /**
  The candidate key picked, or `new`; absent on a failure.
  */
  choice: z.string().optional(),
  probability: z.number().optional(),
});
export type DecisionRecord = z.infer<typeof decisionRecordSchema>;

/**
A name-guide re-score call: `eval/arms/record.ts`'s record, under its own arm name.
*/
export function logFile(name: string): string {
  return path.join(RUNS, `${name.replaceAll(/[^a-z0-9.+-]+/giu, "_")}.jsonl`);
}

export function appendRecord(name: string, record: unknown): void {
  mkdirSync(RUNS, { recursive: true });
  appendFileSync(logFile(name), `${JSON.stringify(record)}\n`);
}

export function readLog<T>(name: string, schema: z.ZodType<T>): T[] {
  const file = logFile(name);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const parsed: unknown = JSON.parse(line);
      return schema.parse(withoutNulls(parsed));
    });
}

/**
One call's key in a log: its arm, its run and what it was asked about.
*/
export function callKey(arm: string, rep: number, subject: string): string {
  return `${arm}|${String(rep)}|${subject}`;
}

/**
 * The calls these arms' logs already hold, by `callKey`, so a run that
 * stopped resumes where it stopped.
 */
export function loggedKeys<T extends { arm: string; rep: number }>(
  arms: readonly string[],
  schema: z.ZodType<T>,
  subjectOf: (record: T) => string,
): Set<string> {
  return new Set(
    arms.flatMap((arm) =>
      readLog(arm, schema).map((record) =>
        callKey(record.arm, record.rep, subjectOf(record)),
      ),
    ),
  );
}

/**
 * Prices per million tokens, as `eval/results-318.md`'s table gives them
 * (`eval/arms/report.ts` keeps them unexported). Only the two meters this
 * eval spends on.
 */
const PRICES: Partial<
  Record<Meter, { input: number; cached: number; output: number }>
> = {
  "gpt-6-luna": { input: 0.1, cached: 0.01, output: 0.5 },
  decisions: { input: 0.1, cached: 0.01, output: 0 },
};

export function costOf(usage: readonly Usage[]): number {
  let dollars = 0;
  for (const meter of usage) {
    const price = PRICES[meter.meter];
    if (price === undefined) throw new Error(`no price for ${meter.meter}`);
    const uncached = meter.input - meter.cachedInput;
    dollars +=
      (uncached * price.input +
        meter.cachedInput * price.cached +
        meter.output * price.output) /
      1_000_000;
  }
  return dollars;
}

/**
 * A `prompt_cache_key` unique to one call, so no call is answered from
 * OpenAI's prompt cache (as `eval/arms` does). Hashed, because the
 * Decisions API refuses a key over 64 characters and a case id can be
 * long.
 */
export function cacheKeyFor(...parts: readonly string[]): string {
  const unique = [...parts, String(Date.now()), randomUUID()];
  const digest = createHash("sha256").update(unique.join("|")).digest("hex");
  return `e364-${digest.slice(0, 32)}`;
}
