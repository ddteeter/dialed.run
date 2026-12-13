import { fileURLToPath } from "node:url";

import { FIELD_GUIDE } from "../../src/modules/enrichment/model/field-guide";
import { Uncounted } from "../../src/modules/ops/limits";
import { pageTextFor } from "../../src/modules/enrichment/model/page-text";
import { loadGold } from "../arms/gold";
import {
  type ArmAnswer,
  type CallRecord,
  callRecordOf,
  callRecordSchema,
} from "../arms/record";
import { scoreAnswer } from "../arms/score";
import { askStructured } from "../arms/structured";
import { CORPUS, homeLandingUrls } from "../corpus";
import { secret } from "../secrets";
import { pageOf, productionModel } from "./facts";
import {
  appendRecord,
  cacheKeyFor,
  callKey,
  costOf,
  loggedKeys,
  readLog,
} from "./records";

/**
 * Design 364 §6's re-score: the extraction field guide's `name` now asks
 * for the product's name "as its brand names it, without the brand, the
 * shop or the colour". Three arms on design 318's corpus, 3 runs each,
 * the name scored by `eval/arms/score.ts` against `eval/gold.json`:
 *
 * - `name-guide-318arm`: 318's `gpt-6-luna@none` arm itself
 *   (`eval/arms/structured.ts`, which reads the guide from production),
 *   the arm `results-318.md` scored.
 * - `name-guide-prod-new` and `name-guide-prod-old`: production's adapter
 *   (`createChatCompletionsModel`, as the match eval's reads use it), with
 *   the new sentence and with the old one put back into the request. **A
 *   control on the same pages**: 318's pages were not in the cache and were
 *   fetched again, so a shop's edit since 2026-12-01 would move the score
 *   with no change of guide. The old sentence is the one commit 92e42c099
 *   replaced.
 *
 * `eval/arms/run.ts --arms gpt-6-luna@none` would append to 318's own log,
 * which already holds that arm's runs and would skip every page, so this
 * runner calls its pieces and logs under `364-runs/`.
 *
 * `npx tsx eval/match/name-guide.ts` (`--report` to re-print the scores).
 */

const OLD_NAME_GUIDE = "The product's name as the page titles it.";
const ARMS = [
  "name-guide-318arm",
  "name-guide-prod-new",
  "name-guide-prod-old",
] as const;
type Arm = (typeof ARMS)[number];
const REPS = 3;

/**
The request body with the new `name` sentence swapped for the old one.
*/
function withOldGuide(body: string): string {
  const now = JSON.stringify(FIELD_GUIDE.name).slice(1, -1);
  if (!body.includes(now)) throw new Error("the request has no name guide");
  const old = JSON.stringify(OLD_NAME_GUIDE).slice(1, -1);
  return body.split(now).join(old);
}

async function askProduction(
  apiKey: string,
  cacheKey: string,
  url: string,
  html: string,
  isOld: boolean,
): Promise<ArmAnswer> {
  const { model, usage } = productionModel(
    apiKey,
    cacheKey,
    isOld ? withOldGuide : undefined,
  );
  const found = await model.extract(
    new Uncounted("owner only"),
    pageTextFor(html),
    { url },
  );
  return {
    answer: { name: found.name, brand: found.brand },
    signals: {},
    usage,
  };
}

async function answerOf(
  arm: Arm,
  apiKey: string,
  cacheKey: string,
  url: string,
  html: string,
): Promise<ArmAnswer> {
  return arm === "name-guide-318arm"
    ? askStructured(
        apiKey,
        { model: "gpt-6-luna", effort: "none", cacheKey },
        url,
        pageTextFor(html),
      )
    : askProduction(apiKey, cacheKey, url, html, arm === "name-guide-prod-old");
}

async function ask(
  arm: Arm,
  apiKey: string,
  rep: number,
  url: string,
  html: string,
): Promise<CallRecord> {
  const cacheKey = cacheKeyFor(arm, String(rep), url);
  return callRecordOf({ arm, rep, url }, async () =>
    answerOf(arm, apiKey, cacheKey, url, html),
  );
}

async function run(): Promise<void> {
  const openai = secret("OPENAI_API_KEY");
  const firecrawl = secret("FIRECRAWL_API_KEY");
  const done = loggedKeys(ARMS, callRecordSchema, (record) => record.url);
  let fetched = 0;
  for (let rep = 1; rep <= REPS; rep++) {
    for (const entry of CORPUS) {
      const page = await pageOf(entry.url, firecrawl);
      if (page.fetched) fetched += 1;
      const { html } = page;
      if (html === undefined) {
        throw new Error(`${entry.url}: ${page.error ?? "no page"}`);
      }
      const todo = ARMS.filter(
        (arm) => !done.has(callKey(arm, rep, entry.url)),
      );
      const records = await Promise.all(
        todo.map(async (arm) => ask(arm, openai, rep, entry.url, html)),
      );
      for (const record of records) {
        appendRecord(record.arm, record);
        console.log(
          `rep ${String(rep)} ${record.arm} ${record.outcome} ${String(record.latencyMs)} ms ${record.answer.name ?? "-"}`,
        );
      }
    }
  }
  console.log(`Firecrawl fetches (cache misses): ${String(fetched)}`);
}

/**
 * Whether a record's name is right: raw, and under production's
 * home-redirect guard as `results-318.md` reports it (a page whose fetch
 * landed on the shop's home page is a read that answers nothing).
 */
function nameScores(
  record: CallRecord,
  isHome: boolean,
): { raw: boolean; guarded: boolean } {
  const gold = loadGold().get(record.url);
  if (gold === undefined) throw new Error(`no gold for ${record.url}`);
  const isRaw = scoreAnswer(record.answer, gold, "").name.isCorrect;
  const isGuarded = isHome ? scoreAnswer({}, gold, "").name.isCorrect : isRaw;
  return { raw: isRaw, guarded: isGuarded };
}

function report(): void {
  const homes = homeLandingUrls();
  for (const arm of ARMS) {
    const records = readLog(arm, callRecordSchema);
    const scored = records.map((record) => ({
      record,
      ...nameScores(record, homes.has(record.url)),
    }));
    const runs = records.length / CORPUS.length;
    const raw = scored.filter((one) => one.raw).length / runs;
    const guarded = scored.filter((one) => one.guarded).length / runs;
    const misses = scored
      .filter((one) => !one.guarded)
      .map(
        (one) =>
          `p${String(CORPUS.findIndex((entry) => entry.url === one.record.url)).padStart(2, "0")}: ${one.record.answer.name ?? "–"}`,
      );
    const cost = records.reduce((sum, record) => sum + costOf(record.usage), 0);
    console.log(
      `${arm}: calls ${String(records.length)}, name ${raw.toFixed(1)}/22, with home guard ${guarded.toFixed(1)}/22, $${cost.toFixed(4)}`,
    );
    console.log(`  misses (home guard): ${misses.join("; ") || "none"}`);
  }
}

async function main(): Promise<void> {
  if (!process.argv.includes("--report")) await run();
  report();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
