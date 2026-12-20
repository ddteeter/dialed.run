import { z } from "zod";

import { counted } from "./counted";
import { COUNT_MAX, textUpTo } from "./sized";

/**
 * D1 queries per request, from the e2e run (design 182, part 2).
 *
 * A dev server started with `VITE_D1_QUERY_TALLY=1` names each response's
 * D1 work in one header; an e2e fixture records it, and the teardown turns
 * the run's lines into a table per route, compared with
 * `e2e/query-baseline.json`. Everything here is pure, so `e2e/` holds only
 * file and environment glue. A rise past the noise fails a whole-suite
 * run (#565, design 334): `queryGateProblems`.
 */

/**
The response header a tallied request carries.
*/
export const QUERY_HEADER = "x-d1-queries";

/**
 * How design 165's request names mark a server function call:
 * `serverFn:<id>`. `modules/ops/speed/timing.ts` names requests with it.
 */
export const SERVER_FN_ROUTE = "serverFn:";

/**
 * The longest a request's name is read: the header that carries one is
 * held to this many characters whole.
 */
const ROUTE_MAX = 1024;

/**
 * A dev server's server function id: base64url of the function's file and
 * export. (A production build hashes them instead, and nothing there is
 * tallied.)
 */
const devServerFnIdSchema = z.object({
  file: textUpTo(ROUTE_MAX),
  export: textUpTo(ROUTE_MAX),
});

/**
A module's `functions.ts`, with or without the query string Start adds.
*/
const MODULE_FUNCTIONS =
  /^\/src\/modules\/(?<module>[^/]+)\/functions\.ts(?:\?.*)?$/u;
const HANDLER_SUFFIX = /_createServerFn_handler$/u;

/**
An id decoded, or `undefined` when it is not base64url JSON.
*/
function devServerFnId(id: string): unknown {
  let decoded: unknown;
  try {
    decoded = JSON.parse(atob(id.replaceAll("-", "+").replaceAll("_", "/")));
  } catch {
    // Not base64, or not JSON: no id, so the name is kept as it came.
  }
  return decoded;
}

/**
 * A route as the report names it: a dev server function's id decoded to
 * `serverFn:<module>/<export>` (its file, when not a module's
 * `functions.ts`), so a reader sees `serverFn:notifications/bellStateFn`
 * rather than base64. Any other name is kept as it came.
 */
export function readableRoute(route: string): string {
  if (!route.startsWith(SERVER_FN_ROUTE)) return route;
  const parsed = devServerFnIdSchema.safeParse(
    devServerFnId(route.slice(SERVER_FN_ROUTE.length)),
  );
  if (!parsed.success) return route;
  const { file, export: exported } = parsed.data;
  const where = MODULE_FUNCTIONS.exec(file)?.[1] ?? file;
  return `${SERVER_FN_ROUTE}${where}/${exported.replace(HANDLER_SUFFIX, "")}`;
}

/**
 * One request's D1 work: its route (a route id or `serverFn:<id>`, as
 * design 165 names it), statements run, round trips (a batch is one), and
 * rows read.
 */
const queryLineSchema = z.strictObject({
  route: textUpTo(ROUTE_MAX).min(1),
  statements: z.number().int().nonnegative().lte(COUNT_MAX),
  roundTrips: z.number().int().nonnegative().lte(COUNT_MAX),
  rowsRead: z.number().int().nonnegative().lte(COUNT_MAX),
});

export type QueryLine = z.infer<typeof queryLineSchema>;

/**
`<route>;<statements>;<roundTrips>;<rowsRead>`: the header's value.
*/
export function formatQueryHeader(line: QueryLine): string {
  const counts = [line.statements, line.roundTrips, line.rowsRead];
  return [line.route, ...counts.map(String)].join(";");
}

/**
 * A header's value: anything, then three counts. The route is everything
 * before the last three fields, so a `;` in a name cannot shift the counts.
 */
const headerSchema = z
  .string()
  .max(ROUTE_MAX)
  .regex(/^.+;\d+;\d+;\d+$/u)
  .transform((value) => {
    const fields = value.split(";");
    const rowsRead = Number(fields.pop());
    const roundTrips = Number(fields.pop());
    const statements = Number(fields.pop());
    return { route: fields.join(";"), statements, roundTrips, rowsRead };
  })
  .pipe(queryLineSchema);

/**
 * A header's value, parsed (trust boundary: it arrives over HTTP, from
 * whatever server the run reached). Anything else is no line at all.
 */
export function parseQueryHeader(value: unknown): QueryLine | undefined {
  return headerSchema.safeParse(value).data;
}

/**
 * The lines of a `requests.jsonl` the fixture wrote. A line that does not
 * parse is skipped: a report must not die on one torn write.
 */
export function parseQueryLines(text: string): QueryLine[] {
  const lines: QueryLine[] = [];
  for (const raw of text.split("\n")) {
    try {
      lines.push(queryLineSchema.parse(JSON.parse(raw)));
    } catch {
      // Not JSON, or not a line: skipped.
    }
  }
  return lines;
}

const spreadSchema = z.strictObject({
  p50: z.number().nonnegative().lte(COUNT_MAX),
  max: z.number().nonnegative().lte(COUNT_MAX),
});

/**
A route's requests: how many, and statements, round trips and rows read, p50 and max.
*/
const routeSummarySchema = z.strictObject({
  count: z.number().int().positive().lte(COUNT_MAX),
  statements: spreadSchema,
  roundTrips: spreadSchema,
  rowsRead: spreadSchema,
});

type Spread = z.infer<typeof spreadSchema>;

/**
 * `e2e/query-baseline.json`: each route's summary from a recorded run
 * (`QUERY_RECORD=1`). Read only through `parseQueryBaseline`, so the one
 * thing it parses is the file the repo holds.
 */
const queryBaselineSchema = z.strictObject({
  routes: z.record(z.string(), routeSummarySchema),
});

export type QueryBaseline = z.infer<typeof queryBaselineSchema>;

/**
The baseline as the e2e teardown reads it from its file, or none for one no run could have written.
*/
export function parseQueryBaseline(value: unknown): QueryBaseline | undefined {
  return queryBaselineSchema.safeParse(value).data;
}

/**
 * The nearest-rank p50 and the max of a non-empty list: the p50 is a value
 * that was measured, never a mean between two.
 */
function spreadOf(values: readonly number[]): Spread {
  const sorted = values.toSorted((a, b) => a - b);
  return {
    p50: sorted[Math.ceil(sorted.length / 2) - 1] ?? 0,
    max: sorted.at(-1) ?? 0,
  };
}

/**
 * Each route's summary, by its readable name (`readableRoute`): the shape
 * the baseline stores.
 */
export function summarize(lines: readonly QueryLine[]): QueryBaseline {
  const byRoute = Map.groupBy(lines, (line) => readableRoute(line.route));
  const routes: Record<string, z.infer<typeof routeSummarySchema>> = {};
  const groups = [...byRoute].toSorted(([a], [b]) => a.localeCompare(b));
  for (const [route, group] of groups) {
    routes[route] = {
      count: group.length,
      statements: spreadOf(group.map((line) => line.statements)),
      roundTrips: spreadOf(group.map((line) => line.roundTrips)),
      rowsRead: spreadOf(group.map((line) => line.rowsRead)),
    };
  }
  return { routes };
}

/**
 * How far a route's max may rise before the gate fails the run. Its p50
 * may not rise at all: three main CI runs on 2026-12-05 agreed on the p50
 * of 211 routes of 212, and the one that moved had changed. A max is one
 * request, and one route's moved by 2 between two of those runs.
 */
export const QUERY_NOISE = 2;

/**
What the gate holds against the baseline: both are round trips' causes.
*/
const GATED = ["statements", "roundTrips"] as const;

type Gated = (typeof GATED)[number];

interface Rise {
  readonly route: string;
  readonly measure: Gated;
  readonly was: Spread;
  readonly now: Spread;
  /**
  Past the noise: a whole-suite run fails on it.
  */
  readonly isPastNoise: boolean;
}

export interface BaselineDiff {
  /**
  Each route and measure whose p50 or max rose.
  */
  readonly rose: readonly Rise[];
  readonly added: readonly string[];
  readonly gone: readonly string[];
}

/**
 * The routes in `from` that `other` does not have.
 */
function routesMissingFrom(
  from: QueryBaseline,
  other: QueryBaseline,
): string[] {
  return Object.keys(from.routes).filter(
    (route) => !Object.hasOwn(other.routes, route),
  );
}

function riseOf(
  route: string,
  measure: Gated,
  was: Spread,
  now: Spread,
): Rise | undefined {
  if (now.p50 <= was.p50 && now.max <= was.max) return undefined;
  const isPastNoise = now.p50 > was.p50 || now.max > was.max + QUERY_NOISE;
  return { route, measure, was, now, isPastNoise };
}

export function compareWithBaseline(
  run: QueryBaseline,
  baseline: QueryBaseline,
): BaselineDiff {
  const rose: Rise[] = [];
  for (const [route, summary] of Object.entries(run.routes)) {
    const was = baseline.routes[route];
    if (was === undefined) continue;
    for (const measure of GATED) {
      const rise = riseOf(route, measure, was[measure], summary[measure]);
      if (rise !== undefined) rose.push(rise);
    }
  }
  return {
    rose,
    added: routesMissingFrom(run, baseline),
    gone: routesMissingFrom(baseline, run),
  };
}

/**
A route name as a table cell: a `|` would end the cell early.
*/
const ESCAPED_PIPE = String.raw`\|`;

function cell(route: string): string {
  const escaped = route.split("|").join(ESCAPED_PIPE);
  return `\`${escaped}\``;
}

function spreadText(spread: Spread): string {
  return `${String(spread.p50)} / ${String(spread.max)}`;
}

function listed(title: string, items: readonly string[]): string[] {
  return items.length === 0 ? [] : ["", `${title}:`, ...items];
}

const MEASURE_NAMES: Record<Gated, string> = {
  statements: "statements",
  roundTrips: "round trips",
};

function riseText(rise: Rise): string {
  return `${cell(rise.route)} ${MEASURE_NAMES[rise.measure]}: ${spreadText(rise.was)} → ${spreadText(rise.now)}`;
}

/**
 * What fails a whole-suite run: each rise past the noise, one line each.
 * None, and the run passes. The fix is fewer queries, or a baseline
 * re-recorded on purpose (`QUERY_RECORD=1`).
 */
export function queryGateProblems(diff: BaselineDiff): string[] {
  return diff.rose
    .filter((rise) => rise.isPastNoise)
    .map((rise) => riseText(rise));
}

/**
 * What the rate limiter adds to each `/api/auth/*` request in production,
 * which e2e cannot count: the limiter runs only on an https origin (#565
 * part 4). A request it lets through reads its bucket and writes it; one
 * it refuses reads the bucket again for `Retry-After`.
 * `test/auth/rate-limit-queries.test.ts` measures both against this.
 */
export const AUTH_RATE_LIMIT_QUERIES = {
  allowed: { statements: 2, roundTrips: 2 },
  refused: { statements: 3, roundTrips: 3 },
} as const;

/**
A count of statements with its round trips: "2 statements (1 round trip)".
*/
export function queriesText(queries: {
  readonly statements: number;
  readonly roundTrips: number;
}): string {
  return `${counted(queries.statements, "statement", "statements")} (${counted(queries.roundTrips, "round trip", "round trips")})`;
}

/**
 * The step summary's section: the table, then what moved against the
 * baseline.
 */
export function renderQueryReport(
  run: QueryBaseline,
  diff: BaselineDiff,
): string {
  const rows = Object.entries(run.routes).map(
    ([route, summary]) =>
      `| ${cell(route)} | ${String(summary.count)} | ${spreadText(summary.statements)} | ${spreadText(summary.roundTrips)} | ${spreadText(summary.rowsRead)} |`,
  );
  const table =
    rows.length === 0
      ? ["No request carried a query count."]
      : [
          "| route | requests | statements p50 / max | round trips p50 / max | rows read p50 / max |",
          "| --- | --- | --- | --- | --- |",
          ...rows,
        ];
  return [
    "### D1 queries per request",
    "",
    ...table,
    "",
    `Not counted here: the rate limiter adds ${queriesText(AUTH_RATE_LIMIT_QUERIES.allowed)} to every \`/api/auth/*\` request in production, and ${queriesText(AUTH_RATE_LIMIT_QUERIES.refused)} to one it refuses.`,
    ...listed(
      "Rose against e2e/query-baseline.json",
      diff.rose.map(
        (rise) =>
          `- ${riseText(rise)}${rise.isPastNoise ? " (past the noise)" : ""}`,
      ),
    ),
    ...listed(
      "New since the baseline",
      diff.added.map((route) => `- ${cell(route)}`),
    ),
    ...listed(
      "Gone since the baseline",
      diff.gone.map((route) => `- ${cell(route)}`),
    ),
    "",
  ].join("\n");
}
