import { setTimeout as delay } from "node:timers/promises";

import { z } from "zod";

import { runLadder } from "../../src/modules/enrichment/ladder";
import { Uncounted } from "../../src/modules/ops/limits";
import { rungAfterModel } from "../../src/modules/enrichment/model-turn";
import {
  createChatCompletionsModel,
  OPENAI_ENDPOINT,
} from "../../src/modules/enrichment/model/chat-completions";
import { isRecord } from "../../src/modules/enrichment/model/json-schema";
import { messageOf, type Usage } from "../arms/record";
import { completionUsage, completionUsageSchema } from "../arms/structured";
import { cachedPage, fetchPage } from "../page-cache";
import type { MatchCase } from "./cases";
import {
  appendRecord,
  cacheKeyFor,
  type FactsRecord,
  factsRecordSchema,
  readLog,
} from "./records";

/**
 * Each case's page read as production reads a pasted link (design 318,
 * `link-reads/consume.ts`): the page, `runLadder` over it, then the model
 * rung (`rungAfterModel`) filling what the ladder left. The name the
 * matcher sees is the name production would have.
 *
 * **Once per case, shared by every arm and run**, as production reads a
 * link once: the arms then differ only in the decision.
 *
 * **The model is production's adapter**, `createChatCompletionsModel`, with
 * the options `model/from-env.ts` gives it (`gpt-6-luna`, effort `none`;
 * that file reads the Worker's env, so the two constants are restated
 * here). Its `fetchImpl` is wrapped to read the usage production does not
 * keep, and to add a unique `prompt_cache_key`, as `eval/arms` does.
 */

const LOG = "facts";
const PRODUCTION_MODEL = "gpt-6-luna";
const PRODUCTION_EFFORT = "none";

const FETCH_ATTEMPTS = 3;
const FETCH_WAIT_MS = 60_000;

const usageEnvelopeSchema = z.object({ usage: completionUsageSchema });

function jsonOrUndefined(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return undefined;
  }
}

/**
 * The platform's fetch, with a cache key added to the request (and the
 * request body otherwise rewritten, when `rewrite` is given) and the
 * response's usage noted. The response itself is handed back untouched.
 */
export function meteredFetch(
  cacheKey: string,
  usage: Usage[],
  rewrite: (body: string) => string = (body) => body,
): typeof fetch {
  return async (input, init) => {
    const sent = typeof init?.body === "string" ? init.body : undefined;
    const body = sent === undefined ? undefined : jsonOrUndefined(sent);
    const keyed = isRecord(body)
      ? rewrite(JSON.stringify({ ...body, prompt_cache_key: cacheKey }))
      : sent;
    const response = await fetch(
      input,
      keyed === undefined ? init : { ...init, body: keyed },
    );
    const read = usageEnvelopeSchema.safeParse(
      jsonOrUndefined(await response.clone().text()),
    );
    if (read.success)
      usage.push(completionUsage(PRODUCTION_MODEL, read.data.usage));
    return response;
  };
}

/**
The production extraction model, metered.
*/
export function productionModel(
  apiKey: string,
  cacheKey: string,
  rewrite?: (body: string) => string,
) {
  const usage: Usage[] = [];
  const model = createChatCompletionsModel(apiKey, {
    endpoint: OPENAI_ENDPOINT,
    model: PRODUCTION_MODEL,
    reasoningEffort: PRODUCTION_EFFORT,
    fetchImpl: meteredFetch(cacheKey, usage, rewrite),
  });
  return { model, usage };
}

export async function pageOf(
  url: string,
  firecrawlKey: string,
): Promise<{ html?: string; fetched: boolean; error?: string }> {
  const isFetched = cachedPage(url) === undefined;
  let error = "";
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt++) {
    try {
      return { html: await fetchPage(url, firecrawlKey), fetched: isFetched };
    } catch (error_: unknown) {
      error = messageOf(error_);
      console.log(`  fetch failed (try ${String(attempt)}): ${error}`);
      if (attempt < FETCH_ATTEMPTS) await delay(FETCH_WAIT_MS);
    }
  }
  return { fetched: isFetched, error };
}

interface Keys {
  openai: string;
  firecrawl: string;
}

async function readCase(one: MatchCase, keys: Keys): Promise<FactsRecord> {
  const url = one.incoming.url;
  const page = await pageOf(url, keys.firecrawl);
  if (page.html === undefined) {
    return {
      caseId: one.id,
      url,
      fetched: page.fetched,
      fetchError: page.error ?? "no page",
      usage: [],
      facts: { codes: [] },
    };
  }
  const result = runLadder(new URL(url), page.html);
  const ladderName = result.extracted.name;
  const ladderRung = result.rung;
  const { model, usage } = productionModel(
    keys.openai,
    cacheKeyFor("facts", one.id),
  );
  const started = performance.now();
  let rung: string = ladderRung;
  let modelOutcome: FactsRecord["modelOutcome"] = "ok";
  let modelDetail: string | undefined;
  try {
    rung = await rungAfterModel(
      { model, receipt: new Uncounted("owner only") },
      result,
      { html: page.html, url },
    );
  } catch (error: unknown) {
    modelOutcome = "http_error";
    modelDetail = messageOf(error);
  }
  const found = result.extracted;
  return {
    caseId: one.id,
    url,
    fetched: page.fetched,
    ladderRung,
    ...(ladderName !== undefined && { ladderName }),
    rung,
    modelOutcome,
    ...(modelDetail !== undefined && { modelDetail }),
    modelLatencyMs: Math.round(performance.now() - started),
    usage,
    facts: {
      name: found.name,
      brand: found.brand,
      categoryHint: found.categoryHint,
      type: found.type,
      composition: found.fabricComposition?.verbatim,
      codes: found.codes ?? [],
    },
  };
}

export function readFacts(): Map<string, FactsRecord> {
  return new Map(
    readLog(LOG, factsRecordSchema).map((record) => [record.caseId, record]),
  );
}

/**
 * Every case's facts, reading the ones not yet in the log. A read whose
 * model call failed is read again on the next run.
 */
export async function ensureFacts(
  cases: readonly MatchCase[],
  keys: Keys,
): Promise<Map<string, FactsRecord>> {
  const known = readFacts();
  for (const one of cases) {
    const had = known.get(one.id);
    if (had !== undefined && had.modelOutcome !== "http_error") continue;
    const record = await readCase(one, keys);
    appendRecord(LOG, record);
    known.set(one.id, record);
    console.log(
      `facts ${one.id.padEnd(40)} ${record.fetched ? "fetched" : "cached "} ${record.rung ?? "-"} ${record.facts.name ?? "(no name)"}`,
    );
  }
  return known;
}
