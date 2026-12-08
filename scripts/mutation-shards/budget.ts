/**
 * The static-mutant budget (design 363, #1341). A static mutant runs at
 * module load, so Stryker cannot tell which test covers it and re-runs
 * every test related to its file instead. A shard's cold time is mostly
 * those: on main's run 47865530250, 267 of `lib/contracts/garments`' 268
 * worker-minutes and 242 of `lib/place-name`'s 243. A shard that grows
 * them used to show up as a 4-hour cancellation on main.
 *
 * This reads Stryker's own `static` flag from a shard's report, after its
 * run. An AST count of module-scope code was tried first and missed 3,113
 * of 5,113 statics: a mutant is static whenever any module, or any test
 * file's top level, runs its code at load. The count is the budget, because
 * it is the same from run to run. The minutes swung up to 4.5x between
 * two main runs, so they are reported and never gated.
 *
 * Pure: the report and the budget in, the findings out. The CLI is
 * `scripts/mutation-shards.ts --static-budget`.
 */
import { z } from "zod";

/**
A mutant as the budget reads it from a report. Anything else in it is
not read.
*/
const mutantSchema = z.object({
  static: z.boolean().optional(),
  status: z.string(),
  duration: z.number().optional(),
});

const sourceSchema = z.object({ mutants: z.array(mutantSchema) });
const reportSchema = z.object({ files: z.record(z.string(), sourceSchema) });

/**
The budget file, `scripts/mutation-shards/static-budget.json`: a default
for every file and every shard, and a pin for each one that was over its
default when the budget began. A pin only falls.
*/
export const budgetSchema = z.strictObject({
  "//": z.string(),
  defaults: z.strictObject({
    file: z.number().int().nonnegative(),
    shard: z.number().int().nonnegative(),
  }),
  files: z.record(z.string(), z.number().int().nonnegative()),
  shards: z.record(z.string(), z.number().int().nonnegative()),
});
export type Budget = z.infer<typeof budgetSchema>;

/**
Statuses whose mutant never ran: an ignored one costs nothing, and one
that did not compile was never tested.
*/
const NEVER_RAN = new Set(["Ignored", "CompileError"]);

export interface StaticCount {
  /**
  Each file's static mutants that ran, by file.
  */
  readonly files: ReadonlyMap<string, number>;
  readonly total: number;
  /**
  The static mutants' summed duration, in worker-minutes: reported, never
  gated.
  */
  readonly minutes: number;
}

/**
The static mutants a report holds, or undefined when it is not a report.
*/
export function countStatic(report: unknown): StaticCount | undefined {
  const parsed = reportSchema.safeParse(report);
  if (!parsed.success) return undefined;
  const files = new Map<string, number>();
  let total = 0;
  let milliseconds = 0;
  for (const [file, { mutants }] of Object.entries(parsed.data.files)) {
    const statics = mutants.filter(
      (mutant) => mutant.static === true && !NEVER_RAN.has(mutant.status),
    );
    if (statics.length === 0) continue;
    files.set(file, statics.length);
    total += statics.length;
    for (const { duration = 0 } of statics) milliseconds += duration;
  }
  return { files, total, minutes: milliseconds / 60_000 };
}

export interface Finding {
  /**
  A file's path, or the shard's name.
  */
  readonly subject: string;
  readonly count: number;
  readonly limit: number;
  /**
  Whether `limit` is a pin rather than the default.
  */
  readonly isPinned: boolean;
}

export interface Verdict {
  /**
  Over their limit: the shard fails.
  */
  readonly over: readonly Finding[];
  /**
  Under their pin: the pin can fall to the count.
  */
  readonly under: readonly Finding[];
}

function judge(
  subject: string,
  count: number,
  pin: number | undefined,
  fallback: number,
): { over?: Finding; under?: Finding } {
  const limit = pin ?? fallback;
  const finding = { subject, count, limit, isPinned: pin !== undefined };
  if (count > limit) return { over: finding };
  return pin !== undefined && count < pin ? { under: finding } : {};
}

/**
Each file in the shard against its pin or the file default, and the
shard's total against its pin or the shard default.
*/
export function checkBudget(
  shard: string,
  count: StaticCount,
  budget: Budget,
): Verdict {
  const judged = [
    ...[...count.files].map(([file, statics]) =>
      judge(file, statics, budget.files[file], budget.defaults.file),
    ),
    judge(shard, count.total, budget.shards[shard], budget.defaults.shard),
  ];
  return {
    over: judged.flatMap(({ over }) => (over ? [over] : [])),
    under: judged.flatMap(({ under }) => (under ? [under] : [])),
  };
}

/**
What the job prints: the shard's count and minutes, then each finding.
*/
export function describeVerdict(
  shard: string,
  count: StaticCount,
  verdict: Verdict,
): string[] {
  const limitOf = (finding: Finding): string =>
    `${finding.isPinned ? "its pin" : "the default"} of ${String(finding.limit)}`;
  return [
    `${shard}: ${String(count.total)} static mutants, ${count.minutes.toFixed(0)} worker-minutes.`,
    ...verdict.over.map(
      (finding) =>
        `Over budget: ${finding.subject} has ${String(finding.count)} static mutants, over ${limitOf(finding)}. Build module-scope code on call (design 283), never raise a pin.`,
    ),
    ...verdict.under.map(
      (finding) =>
        `Under its pin: ${finding.subject} has ${String(finding.count)} static mutants; its pin of ${String(finding.limit)} can fall to that.`,
    ),
  ];
}
