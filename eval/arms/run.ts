import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withoutNulls } from "../../src/modules/enrichment/model/json-schema";
import { pageTextFor } from "../../src/modules/enrichment/model/page-text";
import { CORPUS } from "../corpus";
import { cachedPage } from "../page-cache";
import { secret } from "../secrets";
import {
  askClairic,
  currentCloudflareAccess,
  refreshCloudflareAccess,
} from "./clairic";
import { askClef } from "./clef";
import { askDecisions } from "./decisions";
import {
  type ArmAnswer,
  CallFailure,
  type CallRecord,
  callRecordSchema,
} from "./record";
import { askStructured } from "./structured";

/**
 * The design-318 extraction eval (issue #1420): which model reads a
 * product page into the closet's fields. `tsx eval/arms/run.ts`, then
 * `tsx eval/arms/report.ts`.
 *
 * Not a test, like `eval/run.ts`: it costs money and its answer is a
 * judgement. Every call is appended to a raw log under
 * `eval/pages/318-runs/` (gitignored with the page cache), so a run that
 * stops part-way resumes where it stopped and the report can be re-cut
 * without re-asking anyone.
 *
 * Each page is asked of every arm at once and the arms are timed apart, so
 * the shops' order and the time of day fall on all arms alike. Pages are
 * read from the cache only — `eval/arms/fetch-corpus.ts` fills it — so
 * every arm is shown the same `pageTextFor` text.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RUNS = path.join(HERE, "..", "pages", "318-runs");

const PHASE_ONE = [
  "gpt-5.6-luna",
  "gpt-6-luna@none",
  "gpt-6-luna@low",
  "gpt-6-luna@default",
  "clairic",
];

interface Context {
  url: string;
  pageText: string;
  cacheKey: string;
}

type Ask = (context: Context) => Promise<ArmAnswer>;

function efforts(id: string): "none" | "low" | undefined {
  const effort = id.split("@", 2)[1];
  if (effort === "none" || effort === "low") return effort;
  if (effort === "default") return undefined;
  throw new Error(`unknown effort in ${id}`);
}

function openaiKey(): string {
  return secret("OPENAI_API_KEY");
}

function armFor(id: string): Ask {
  if (id === "gpt-5.6-luna") {
    return async ({ url, pageText, cacheKey }) =>
      askStructured(
        openaiKey(),
        { model: "gpt-5.6-luna", cacheKey },
        url,
        pageText,
      );
  }
  if (id.startsWith("gpt-6-luna@")) {
    const effort = efforts(id);
    return async ({ url, pageText, cacheKey }) =>
      askStructured(
        openaiKey(),
        {
          model: "gpt-6-luna",
          cacheKey,
          ...(effort !== undefined && { effort }),
        },
        url,
        pageText,
      );
  }
  if (id.startsWith("decisions+gpt-6-luna@")) {
    const effort = efforts(id);
    return async (context) => decisionsPair(openaiKey(), effort, context);
  }
  if (id === "clairic" || id === "clairic+clef") {
    if (id === "clairic") {
      return async ({ url, pageText }) =>
        askClairic(currentCloudflareAccess(), url, pageText);
    }
    return async ({ url, pageText }) => {
      const [text, choices] = await Promise.all([
        timed(async () => askClairic(currentCloudflareAccess(), url, pageText)),
        timed(async () => askClef(currentCloudflareAccess(), url, pageText)),
      ]);
      return merged(text, choices);
    };
  }
  throw new Error(`unknown arm ${id}`);
}

/**
 * Arm 3: Decisions for the choice fields and one Structured Outputs call
 * for name, brand and composition, sent together. The record's latency is
 * the pair's wall time; each half's own is in `detail`.
 */
async function decisionsPair(
  apiKey: string,
  effort: "none" | "low" | undefined,
  { url, pageText, cacheKey }: Context,
): Promise<ArmAnswer> {
  const [text, choices] = await Promise.all([
    timed(async () =>
      askStructured(
        apiKey,
        {
          model: "gpt-6-luna",
          cacheKey: `${cacheKey}-s`,
          ...(effort !== undefined && { effort }),
        },
        url,
        pageText,
      ),
    ),
    timed(async () => askDecisions(apiKey, `${cacheKey}-d`, url, pageText)),
  ]);
  return merged(text, choices);
}

interface Timed {
  result: ArmAnswer;
  ms: number;
}

async function timed(ask: () => Promise<ArmAnswer>): Promise<Timed> {
  const started = performance.now();
  const result = await ask();
  return { result, ms: Math.round(performance.now() - started) };
}

/**
Name, brand and composition from the text half; every choice field from the other.
*/
function merged(text: Timed, choices: Timed): ArmAnswer {
  const from = choices.result.answer;
  return {
    answer: {
      ...text.result.answer,
      category: from.category,
      type: from.type,
      layer: from.layer,
      weight: from.weight,
      fabric: from.fabric,
      windResistant: from.windResistant,
      waterResistant: from.waterResistant,
    },
    signals: { ...text.result.signals, ...choices.result.signals },
    usage: [...text.result.usage, ...choices.result.usage],
    detail: `text ${String(text.ms)} ms, choices ${String(choices.ms)} ms`,
  };
}

function logFile(arm: string): string {
  return path.join(RUNS, `${arm.replaceAll(/[^a-z0-9.+-]+/giu, "_")}.jsonl`);
}

/**
 * One arm's raw log, each line parsed through its schema. Nulls are read
 * as absent: the first run wrote "not stated" as `null`.
 */
export function readRecords(arm: string): CallRecord[] {
  const file = logFile(arm);
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "");
  return lines.map((line) => recordOf(line));
}

function recordOf(line: string): CallRecord {
  const parsed: unknown = JSON.parse(line);
  return callRecordSchema.parse(withoutNulls(parsed));
}

function failureOf(error: unknown): CallFailure {
  if (error instanceof CallFailure) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new CallFailure("http_error", message);
}

async function callOnce(
  arm: string,
  ask: Ask,
  rep: number,
  context: Context,
): Promise<CallRecord> {
  const started = performance.now();
  const base = { arm, rep, url: context.url };
  try {
    const result = await ask(context);
    return {
      ...base,
      outcome: "ok",
      ...(result.detail !== undefined && { detail: result.detail }),
      latencyMs: Math.round(performance.now() - started),
      usage: result.usage,
      answer: result.answer,
      signals: result.signals,
    };
  } catch (error: unknown) {
    const failure = failureOf(error);
    return {
      ...base,
      outcome: failure.outcome,
      detail: failure.message,
      latencyMs: Math.round(performance.now() - started),
      usage: [],
      answer: {},
      signals: {},
    };
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      arms: { type: "string" },
      reps: { type: "string", default: "3" },
      pages: { type: "string" },
    },
  });
  const arms = values.arms === undefined ? PHASE_ONE : values.arms.split(",");
  const reps = Number(values.reps);
  const corpus =
    values.pages === undefined ? CORPUS : CORPUS.slice(0, Number(values.pages));
  const asks = new Map(arms.map((arm) => [arm, armFor(arm)]));
  mkdirSync(RUNS, { recursive: true });
  const done = new Set(
    arms.flatMap((arm) =>
      readRecords(arm).map((r) => `${r.arm}|${String(r.rep)}|${r.url}`),
    ),
  );

  for (let rep = 1; rep <= reps; rep++) {
    for (const [index, entry] of corpus.entries()) {
      const html = cachedPage(entry.url);
      if (html === undefined) throw new Error(`not cached: ${entry.url}`);
      const pageText = pageTextFor(html);
      if (arms.some((arm) => arm.startsWith("clairic"))) {
        refreshCloudflareAccess();
      }
      const records = await Promise.all(
        [...asks].flatMap(([arm, ask]) =>
          done.has(`${arm}|${String(rep)}|${entry.url}`)
            ? []
            : [
                callOnce(arm, ask, rep, {
                  url: entry.url,
                  pageText,
                  cacheKey: `e318-${arm}-${String(rep)}-${String(index)}-${String(Date.now())}`,
                }),
              ],
        ),
      );
      for (const record of records) {
        appendFileSync(logFile(record.arm), `${JSON.stringify(record)}\n`);
        const mark = record.outcome.padEnd(12);
        console.log(
          `rep ${String(rep)} page ${String(index).padStart(2)} ${mark} ${String(record.latencyMs).padStart(6)} ms  ${record.arm}`,
        );
      }
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
