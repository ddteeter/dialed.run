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
 * which Playwright reports as a failed teardown. Only where the whole
 * suite runs, CI and `npm run e2e:ci`: one spec's requests are not the
 * suite's, so a partial run's p50 can differ with nothing changed, and
 * there it only reports. A run whose server counted nothing (the
 * `preview` leg, built without the flag) says so in one line, leaves the
 * baseline alone and fails nothing. The report itself never throws.
 */

const BASELINE_PATH = "e2e/query-baseline.json";

function loadBaseline(): QueryBaseline {
  const parsed = queryBaselineSchema.safeParse(
    JSON.parse(readFileSync(BASELINE_PATH, "utf8")),
  );
  if (parsed.success) return parsed.data;
  console.log(`${BASELINE_PATH} does not parse; comparing with nothing`);
  return { routes: {} };
}

/**
 * Whether this run is the whole suite: CI's, or `e2e:ci`'s (which holds
 * the gate lock and says so), and not one that re-records.
 */
function isGated(): boolean {
  const isWholeSuite =
    process.env.CI === "true" || process.env.E2E_CI_LOCK_HELD === "1";
  return isWholeSuite && process.env.QUERY_RECORD !== "1";
}

/**
The report, and what fails the gate in it: nothing, when the server counted nothing.
*/
function report(): string[] {
  const lines = existsSync(QUERY_LINES_PATH)
    ? parseQueryLines(readFileSync(QUERY_LINES_PATH, "utf8"))
    : [];
  if (lines.length === 0) {
    console.log("D1 queries per request: no request carried a count");
    return [];
  }
  const run = summarize(lines);
  const diff = compareWithBaseline(run, loadBaseline());
  const text = renderQueryReport(run, diff);
  console.log(text);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary !== undefined && summary !== "") appendFileSync(summary, text);
  if (process.env.QUERY_RECORD === "1") {
    writeFileSync(BASELINE_PATH, `${JSON.stringify(run, undefined, 2)}\n`);
  }
  return queryGateProblems(diff);
}

function reported(): string[] {
  try {
    return report();
  } catch (error) {
    console.log(`D1 query report failed: ${String(error)}`);
    return [];
  }
}

export default function queryReportTeardown(): void {
  const problems = reported();
  if (problems.length === 0) return;
  const lines = problems.map((problem) => `  ${problem}`).join("\n");
  if (!isGated()) {
    console.log(`D1 queries rose past the noise (not gated here):\n${lines}`);
    return;
  }
  const fix = `Fewer queries, or, if the rise is meant, re-record ${BASELINE_PATH} with QUERY_RECORD=1 on a whole-suite run (QUERY_RECORD=1 npm run e2e:ci).`;
  throw new Error(`D1 queries rose past the noise:\n${lines}\n${fix}`);
}
