/**
 * The SQL that reads the `VITALS` dataset back (design 165), in one place:
 * the daily rollup's here, and the detector's and the Grafana dashboard's
 * join it, so a query and the layout it reads cannot drift apart
 * (`vitals.ts` writes the layout).
 *
 * Analytics Engine samples at volume, so every figure is weighted by
 * `_sample_interval`: a count is its sum, a percentile is
 * `quantileExactWeighted`. Its SQL API runs in `Etc/UTC`.
 */
import { z } from "zod";

import { SERVER_FN_ROUTE } from "../../../lib/query-report";
import {
  analyticsNumber,
  dayWindow,
  FIGURE_MAX,
} from "../../../lib/sql/analytics-days";

/**
 * The dataset's name in `wrangler.jsonc`, which is the table's name in
 * SQL. `bindings-conformance` pins the binding to it.
 */
export const VITALS_DATASET = "dialed_vitals";

/**
 * A route id as the SQL text may hold it: the characters route ids are
 * made of, and never a quote or a backslash. An id outside it is left out
 * of the list rather than escaped.
 */
const SQL_SAFE_ROUTE = /^[\w$@{}./-]+$/u;

/**
 * What `timing.ts` names a page no route matches.
 */
export const UNMATCHED = "unmatched";

/**
 * `knownRoutes`' rule (`timing.ts`) in SQL, so a query keeps only names
 * this Worker could have written before its `LIMIT` cuts: `unmatched`, a
 * server function's name, or one of `routes`. A query given no lines
 * keeps every name.
 */
export function knownRouteClause(routes: readonly string[]): string[] {
  const listed = routes
    .filter((route) => SQL_SAFE_ROUTE.test(route))
    .map((route) => `'${route}'`);
  const inTree =
    listed.length === 0 ? [] : [`index1 IN (${listed.join(", ")})`];
  return [
    `AND (${[
      `index1 = '${UNMATCHED}'`,
      `startsWith(index1, '${SERVER_FN_ROUTE}')`,
      ...inTree,
    ].join(" OR ")})`,
  ];
}

/**
 * The most rows the rollup reads for one day. Routes × metrics × devices
 * is under a thousand today; a day past this is not ours, and the cut is
 * safer than an unbounded read.
 */
export const MAX_ROLLUP_ROWS = 10_000;

/**
 * One day's p50, p75, p95 and weighted count per route, metric and
 * device. blob3 is the device for a browser metric and the status class
 * for a `server` point, which is why the rollup can store both in one
 * column.
 */
export function dailyRollupQuery(
  day: string,
  routeFilter: readonly string[],
): string {
  return [
    "SELECT index1 AS route, blob1 AS metric, blob3 AS device,",
    "quantileExactWeighted(0.5)(double1, _sample_interval) AS p50,",
    "quantileExactWeighted(0.75)(double1, _sample_interval) AS p75,",
    "quantileExactWeighted(0.95)(double1, _sample_interval) AS p95,",
    "sum(_sample_interval) AS n",
    `FROM ${VITALS_DATASET}`,
    ...dayWindow(day),
    ...routeFilter,
    "GROUP BY index1, blob1, blob3",
    // The busiest first, so the cut keeps the routes people use (SA-M34).
    "ORDER BY n DESC",
    `LIMIT ${String(MAX_ROLLUP_ROWS)}`,
    "FORMAT JSON",
  ].join("\n");
}

/**
 * One route, metric and device's figures, as every query here returns
 * them. A route is at most 96 characters, Analytics Engine's index limit.
 */
export const measuredRowSchema = z.object({
  route: z.string().min(1).max(96),
  metric: z.string().min(1).max(32),
  device: z.string().min(1).max(32),
  p75: analyticsNumber,
  p95: analyticsNumber,
  n: analyticsNumber.pipe(z.number().int().nonnegative().lte(FIGURE_MAX)),
});

/**
 * The rollup's rows add the median.
 */
export const rollupRowSchema = measuredRowSchema.extend({
  p50: analyticsNumber,
});

/**
 * The deploy-regression rows add the deploy and when it was first
 * measured, in unix seconds.
 */
export const versionRowSchema = measuredRowSchema.extend({
  version: z.string().min(1).max(64),
  firstSeen: analyticsNumber,
  lastSeen: analyticsNumber,
});

/**
 * Unix seconds as the SQL API's `toDateTime` literal, `YYYY-MM-DD
 * hh:mm:ss`, UTC. From a number only, so nothing a person typed reaches
 * the SQL text.
 */
function sqlTime(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
}

const since = (start: number): string =>
  `timestamp >= toDateTime('${sqlTime(start)}', 'Etc/UTC')`;

/**
 * p75, p95 and the weighted count per route, metric and device, between
 * two times (unix seconds, end excluded): one window of the drift check.
 */
export function windowQuery(
  start: number,
  end: number,
  routeFilter: readonly string[],
): string {
  return [
    "SELECT index1 AS route, blob1 AS metric, blob3 AS device,",
    "quantileExactWeighted(0.75)(double1, _sample_interval) AS p75,",
    "quantileExactWeighted(0.95)(double1, _sample_interval) AS p95,",
    "sum(_sample_interval) AS n",
    `FROM ${VITALS_DATASET}`,
    `WHERE ${since(start)}`,
    `AND timestamp < toDateTime('${sqlTime(end)}', 'Etc/UTC')`,
    ...routeFilter,
    "GROUP BY index1, blob1, blob3",
    // The busiest first, so the cut keeps the routes people use (SA-M34).
    "ORDER BY n DESC",
    `LIMIT ${String(MAX_ROLLUP_ROWS)}`,
    "FORMAT JSON",
  ].join("\n");
}

/**
 * The same figures per deploy (blob4) since `start`, with when each was
 * first measured: the deploy-regression check's input.
 */
export function versionQuery(
  start: number,
  routeFilter: readonly string[],
): string {
  return [
    "SELECT index1 AS route, blob1 AS metric, blob3 AS device, blob4 AS version,",
    "quantileExactWeighted(0.75)(double1, _sample_interval) AS p75,",
    "quantileExactWeighted(0.95)(double1, _sample_interval) AS p95,",
    "sum(_sample_interval) AS n,",
    "toUnixTimestamp(min(timestamp)) AS firstSeen,",
    "toUnixTimestamp(max(timestamp)) AS lastSeen",
    `FROM ${VITALS_DATASET}`,
    `WHERE ${since(start)}`,
    ...routeFilter,
    "GROUP BY index1, blob1, blob3, blob4",
    // The busiest first, so the cut keeps the routes people use (SA-M34).
    "ORDER BY n DESC",
    `LIMIT ${String(MAX_ROLLUP_ROWS)}`,
    "FORMAT JSON",
  ].join("\n");
}

/**
 * The Grafana dashboard's panels (design 165), by title, each with its
 * query and how Grafana should read it. `docs/ops/grafana-vitals.json` is
 * generated from these and committed; `test/ops/dashboards.test.ts` pins
 * the two together, so a panel cannot drift from the layout `vitals.ts`
 * writes.
 *
 * Written for the Altinity ClickHouse plugin Cloudflare recommends:
 * `$timeSeries` buckets `timestamp` by the zoom, `$timeFilter` is the
 * range shown, and `$metric` and `$device` are the dashboard's variables.
 * Every figure is weighted by `_sample_interval`.
 */
export const DASHBOARD_PANELS = [
  {
    title: "p75 by route",
    format: "time_series",
    query: [
      "SELECT $timeSeries AS t, index1 AS route,",
      "quantileExactWeighted(0.75)(double1, _sample_interval) AS p75",
      `FROM ${VITALS_DATASET}`,
      "WHERE $timeFilter AND blob1 = '$metric' AND blob3 = '$device'",
      "GROUP BY route, t",
      "ORDER BY t",
    ].join("\n"),
  },
  {
    title: "Samples by route",
    format: "time_series",
    query: [
      "SELECT $timeSeries AS t, index1 AS route,",
      "sum(_sample_interval) AS samples",
      `FROM ${VITALS_DATASET}`,
      "WHERE $timeFilter AND blob1 = '$metric' AND blob3 = '$device'",
      "GROUP BY route, t",
      "ORDER BY t",
    ].join("\n"),
  },
  {
    title: "Server p95 by route (2xx)",
    format: "time_series",
    query: [
      "SELECT $timeSeries AS t, index1 AS route,",
      "quantileExactWeighted(0.95)(double1, _sample_interval) AS p95",
      `FROM ${VITALS_DATASET}`,
      "WHERE $timeFilter AND blob1 = 'server' AND blob3 = '2xx'",
      "GROUP BY route, t",
      "ORDER BY t",
    ].join("\n"),
  },
  {
    title: "Server 5xx by route",
    format: "time_series",
    query: [
      "SELECT $timeSeries AS t, index1 AS route,",
      "sum(_sample_interval) AS errors",
      `FROM ${VITALS_DATASET}`,
      "WHERE $timeFilter AND blob1 = 'server' AND blob3 = '5xx'",
      "GROUP BY route, t",
      "ORDER BY t",
    ].join("\n"),
  },
  {
    title: "p75 by deploy",
    format: "table",
    query: [
      "SELECT index1 AS route, blob4 AS version,",
      "quantileExactWeighted(0.75)(double1, _sample_interval) AS p75,",
      "sum(_sample_interval) AS n",
      `FROM ${VITALS_DATASET}`,
      "WHERE $timeFilter AND blob1 = '$metric' AND blob3 = '$device'",
      "GROUP BY route, version",
      "ORDER BY route, version",
    ].join("\n"),
  },
] as const;
