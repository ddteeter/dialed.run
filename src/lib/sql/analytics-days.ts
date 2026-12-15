/**
 * What every daily rollup out of Analytics Engine shares: the speed
 * rollup's (design 165) and the link opens' (design 364). Each firing
 * rolls up the last few UTC days, not just yesterday, so a day the SQL API
 * could not answer is filled in by the next firing; a day is the SQL
 * API's `Etc/UTC` day; and what a day could not do is one line in the
 * daily digest, which costs the other days nothing.
 *
 * Analytics Engine samples at volume, so a figure is weighted by
 * `_sample_interval`, and its SQL API answers JSON whose numbers may come
 * back as strings.
 */
import { z } from "zod";

import { listUpTo, textUpTo } from "../sized";

/**
 * Whether `day` is a UTC day, `YYYY-MM-DD`. The only thing ever put into
 * the SQL text, so it is checked before it is: a query is a string, not a
 * prepared statement. The pattern is built on call, not at module scope,
 * so its mutants are not static ones (design 363).
 */
function isDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export class BadDayError extends Error {
  constructor(day: string) {
    super(`not a UTC day: ${JSON.stringify(day)}`);
    this.name = "BadDayError";
  }
}

/**
 * The day after `day`, `YYYY-MM-DD`.
 */
export function nextDay(day: string): string {
  if (!isDay(day)) throw new BadDayError(day);
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/**
 * The UTC day `count` days before `day`.
 */
export function dayBefore(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - count);
  return date.toISOString().slice(0, 10);
}

/**
 * The `count` UTC days before `today`, newest first.
 */
export function daysBefore(today: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) =>
    dayBefore(today, index + 1),
  );
}

/**
 * The SQL lines that hold a query to one UTC day, its end excluded.
 */
export function dayWindow(day: string): readonly [string, string] {
  const end = nextDay(day);
  return [
    `WHERE timestamp >= toDateTime('${day} 00:00:00', 'Etc/UTC')`,
    `AND timestamp < toDateTime('${end} 00:00:00', 'Etc/UTC')`,
  ];
}

/**
 * The most a figure is read as: past any time in milliseconds, any count
 * and any unix second a rollup's query returns, and a whole number
 * JavaScript still holds exactly.
 */
export const FIGURE_MAX = 1_000_000_000_000_000;

/**
The longest a number is read as text: every digit a double prints, twice over.
*/
export const FIGURE_TEXT_MAX = 64;

/**
 * A number as the SQL API may send it. Its docs show values as strings
 * and do not say which types come back as numbers, so both are taken; a
 * string that is not a plain decimal is refused, and so is a figure past
 * `FIGURE_MAX`.
 */
export const analyticsNumber = z
  .union([
    z.number().lte(FIGURE_MAX),
    textUpTo(FIGURE_TEXT_MAX)
      .regex(/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/iu)
      .transform(Number),
  ])
  .pipe(z.number().lte(FIGURE_MAX));

/**
 * The SQL API's JSON answer, as far as the rows: `{ meta, data, rows }`.
 * Every query ends in a `LIMIT`, and `maxRows` is that limit, so an answer
 * with more rows is not one of its own.
 */
export function answerSchema<TRow extends z.ZodType>(
  row: TRow,
  maxRows: number,
) {
  return z.object({ data: listUpTo(row, maxRows) });
}

/**
 * Runs one query against the SQL API and returns its parsed JSON.
 */
export type AnalyticsQuery = (sql: string) => Promise<unknown>;

/**
 * What went wrong with a day, for the digest. An answer that did not parse
 * is named, not quoted: zod's message carries the values it refused.
 */
function whyFailed(error: unknown): string {
  if (error instanceof z.ZodError) return "the SQL API's answer did not parse";
  return error instanceof Error ? error.message : "an unknown error";
}

export type DailyRollup = Readonly<{
  /**
  The digest line's name for the rollup, e.g. "speed rollup".
  */
  label: string;
  /**
  Today, `YYYY-MM-DD` (UTC): the days rolled up are the ones before.
  */
  today: string;
  /**
  How many days back each firing rolls up, yesterday included.
  */
  days: number;
  /**
  The SQL API, or `undefined` when its account and token are not set.
  */
  query: AnalyticsQuery | undefined;
  /**
  Rebuilds one day whole, so a re-run of the day sets it (law 1).
  */
  rollDay: (day: string, query: AnalyticsQuery) => Promise<void>;
}>;

/**
 * Rolls up `rollup.days` days, newest first. What it could not do goes
 * into `anomalies`, one line per day, and the other days carry on.
 */
export async function rollupDays(
  rollup: DailyRollup,
  anomalies: string[],
): Promise<void> {
  const { label, query } = rollup;
  if (query === undefined) {
    anomalies.push(
      `${label}: CF_ACCOUNT_ID or ANALYTICS_SQL_TOKEN is not set, so no day was rolled up`,
    );
    return;
  }
  for (const day of daysBefore(rollup.today, rollup.days)) {
    try {
      await rollup.rollDay(day, query);
    } catch (error) {
      anomalies.push(`${label} for ${day} failed: ${whyFailed(error)}`);
    }
  }
}
