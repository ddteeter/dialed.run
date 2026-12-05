import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";

import type { QueryBaseline } from "../../src/lib/query-report";
import {
  compareWithBaseline,
  parseQueryLines,
  queryBaselineSchema,
  queryGateProblems,
  renderQueryReport,
  summarize,
} from "../../src/lib/query-report";
import { QUERY_LINES_PATH } from "./query-record";

/**
 * Design 182, part 2: once the run is over, D1 queries per request, by
 * route, to the CI step summary and the console, compared with
 * `e2e/query-baseline.json`. `QUERY_RECORD=1` rewrites the baseline.
 *
 * The gate (#565, design 334): a route whose statements or round trips
 * rose past the noise (`queryGateProblems`) fails the run, by throwing,
 * which Playwright reports as a failed teardown. So does anything that
 * would leave the gate unable to compare: a baseline that does not
 * parse, a dev server that counted nothing, a report that broke. Only
 * where the whole suite runs, CI and `npm run e2e:ci`: one spec's
 * requests are not the suite's, so a partial run's p50 can differ with
 * nothing changed, and there each problem is only printed. The
 * `preview` leg, built without the counter, counts nothing by design and
 * fails nothing.
 */

const BASELINE_PATH = "e2e/query-baseline.json";

/**
Whether this run's server counts queries: every one but the `preview` leg's.
*/
const IS_COUNTING = process.env.E2E_SERVER !== "preview";

/**
 * Whether this run is the whole suite: CI's, or `e2e:ci`'s (which holds
 * the gate lock and says so), and not one that re-records.
 */
function isGated(): boolean {
  const isWholeSuite =
    process.env.CI === "true" || process.env.E2E_CI_LOCK_HELD === "1";
  return isWholeSuite && process.env.QUERY_RECORD !== "1";
}

function loadBaseline(): QueryBaseline | undefined {
  const parsed = queryBaselineSchema.safeParse(
    JSON.parse(readFileSync(BASELINE_PATH, "utf8")),
  );
  return parsed.success ? parsed.data : undefined;
}

/**
 * Where the table goes besides the console. A summary that cannot be
 * written loses the table, never the verdict.
 */
function publish(text: string): void {
  console.log(text);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary === undefined || summary === "") return;
  try {
    appendFileSync(summary, text);
  } catch (error) {
    console.log(`D1 query report: the step summary failed: ${String(error)}`);
  }
}

/**
What fails the gate in this run, the report published on the way.
*/
function problemsOf(): string[] {
  const lines = existsSync(QUERY_LINES_PATH)
    ? parseQueryLines(readFileSync(QUERY_LINES_PATH, "utf8"))
    : [];
  if (lines.length === 0) {
    console.log("D1 queries per request: no request carried a count");
    return IS_COUNTING
      ? ["no request carried a query count, on a server that counts them"]
      : [];
  }
  const run = summarize(lines);
  const baseline = loadBaseline();
  const diff = compareWithBaseline(run, baseline ?? { routes: {} });
  publish(renderQueryReport(run, diff));
  if (process.env.QUERY_RECORD === "1") {
    writeFileSync(BASELINE_PATH, `${JSON.stringify(run, undefined, 2)}\n`);
  }
  return baseline === undefined
    ? [`${BASELINE_PATH} does not parse, so nothing was compared`]
    : queryGateProblems(diff);
}

export default function queryReportTeardown(): void {
  let problems: string[];
  try {
    problems = problemsOf();
  } catch (error) {
    problems = [`the report failed: ${String(error)}`];
  }
  if (problems.length === 0) return;
  const lines = problems.map((problem) => `  ${problem}`).join("\n");
  if (!isGated()) {
    console.log(`D1 query gate (not gated here):\n${lines}`);
    return;
  }
  const fix = `Fewer queries, or, if the rise is meant, re-record ${BASELINE_PATH} with QUERY_RECORD=1 on a whole-suite run (QUERY_RECORD=1 npm run e2e:ci).`;
  throw new Error(`D1 query gate:\n${lines}\n${fix}`);
}
