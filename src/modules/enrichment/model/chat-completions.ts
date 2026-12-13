import { z } from "zod";

import { UpstreamError } from "../../../lib/errors";
import { readCappedText } from "../../../lib/read-capped";
import { listUpTo, textUpTo } from "../../../lib/sized";
import {
  extractedProductSchema,
  garmentCategories,
  type ExtractedProduct,
  validExtracted,
} from "../../../lib/contracts";
import { spendReceipt } from "../../ops/limits";
import { MAX_BYTES } from "../bounds";
import type { CountedExtractionModel } from "./counted";
import { knownFibres } from "../fibres";
import { FIELD_GUIDE } from "./field-guide";
import { parseJson } from "../html";
import { isRecord, strictSchemaFor, withoutNulls } from "./json-schema";

/**
 * The LLM rung, over the chat-completions wire format (packet §5).
 *
 * **It is the last rung and should stay that way.** Everything above it is
 * a shop stating a fact; this is a model reading prose and inferring one.
 * Its answer is parsed through the same contract as every other rung, and
 * it lands only where the declared rungs left a blank.
 *
 * **One adapter, two endpoints.** The packet asked for OpenRouter so that
 * one key could cover every model the eval compares, and the eval still
 * goes through it. Production does not (PR #72 review): the eval landed on
 * one model, `gpt-5.6-luna`, and once the choice is a single OpenAI model
 * an intermediary is a second party that can be down, a routing layer whose
 * only job here was to be told not to route, and a margin on every call.
 * So the consumer talks to OpenAI directly, with its own key. The request
 * shape is the same on both — OpenRouter is OpenAI-compatible by design —
 * which is why this is one file with an endpoint parameter rather than two
 * adapters, and why the eval's provider pin is the one field that differs.
 *
 * **Why the pin exists at all.** Structured output is per *endpoint*, not
 * per model (confirmed at design time): OpenRouter serves `gpt-5.6-luna`
 * from seven endpoints and Amazon Bedrock's ignores `response_format`,
 * answering with prose. That is not an error; it is a successful completion
 * nobody can parse. Through OpenRouter the provider is pinned and fallbacks
 * are off. Against OpenAI directly there is one endpoint, and the field is
 * not sent — OpenAI rejects request arguments it does not know.
 */

export const OPENAI_ENDPOINT = "https://api.openai.com/v1/chat/completions";
export const OPENROUTER_ENDPOINT =
  "https://openrouter.ai/api/v1/chat/completions";
const TIMEOUT_MS = 30_000;
const MAX_ERROR_CHARS = 400;

/**
 * The most the model may write, its reasoning included: about ten times
 * the longest answer the eval corpus produced (owner, 2026-11-21). An
 * answer cut off here is not JSON, so it is an `UnreadableAnswerError`:
 * one failed try on the product, not retried by the queue.
 */
export const MAX_ANSWER_TOKENS = 4000;

/**
 * How much of the page's address the prompt names: its origin and path,
 * never its query or fragment, cut to this many characters.
 */
export const MAX_PROMPT_ADDRESS_LENGTH = 300;

/**
The page's address as the prompt names it.
*/
export function promptAddress(url: string): string {
  const parsed = URL.parse(url);
  const address = parsed === null ? "" : parsed.origin + parsed.pathname;
  return address.slice(0, MAX_PROMPT_ADDRESS_LENGTH);
}

/**
 * What the model is asked for: the contract **minus the page's declared
 * codes and stock** (design 364 §4), derived from it rather than restated.
 * A GTIN or a stock word is something a page declares or does not, and a
 * code a model made up would settle a match it had no business settling.
 * **Nor `gender`** (design 369 §2), for the same one: a read's gender is
 * the page's data, its name and its address, never a model's guess.
 *
 * This and the schemas, table and words below that are built by a function
 * are built on each call (design 363): held at module scope, their mutants
 * were static, each re-running every test related to this file. Not
 * cached and not an arrow const, for design 283's reasons.
 */
function askedSchema() {
  return extractedProductSchema
    .omit({ codes: true, availability: true, gender: true })
    .extend({ categoryHint: z.enum(garmentCategories).optional() });
}

/**
 * Each field with its meaning attached (`FIELD_GUIDE`, design 318), so
 * the JSON Schema carries it as `description`. The category hint is asked
 * as the closet's own enum, which carries the list the prompt used to
 * spell out; what the contract stores for it is still any string.
 */
function modelOutputSchema() {
  const described = Object.entries(askedSchema().shape).map(
    ([key, schema]) => [key, schema.describe(guideFor(key))] as const,
  );
  return z.object(Object.fromEntries(described));
}

/**
 * A field's guide. A field with none would be described as "undefined",
 * which `chat-completions.test.ts` refuses, so a field added to the
 * contract without a guide fails there rather than going out unexplained.
 */
function guideFor(key: string): string {
  const guide: unknown = Reflect.get(FIELD_GUIDE, key);
  return String(guide);
}

/**
 * Thrown for an adapter failure the queue retries: a non-2xx, or a body
 * that is not what the API documents. A network failure is let through as
 * itself and is retried too.
 *
 * A model is a non-deterministic upstream, so the same prompt really can
 * succeed on the next delivery, and the queue is the retry mechanism
 * (law 3). What the queue does not retry is `UnreadableAnswerError` below.
 */
export class ModelUnavailableError extends UpstreamError {
  constructor(message: string, options?: { cause?: unknown }) {
    super("ModelUnavailableError", message, options);
  }
}

/**
 * No answer the consumer can read: one that is not an object at all (cut
 * off at `MAX_ANSWER_TOKENS`, a list, a string), a completion with no
 * choices or no content, or no answer inside the timeout. The consumer
 * fails the try on it, as it does a page that refuses, and acks: the
 * hourly sweep's re-drive is the next try, so each try is one model call.
 */
export class UnreadableAnswerError extends ModelUnavailableError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "UnreadableAnswerError";
  }
}

/**
 * The response's body, at most `MAX_BYTES` of it, a page's own cap: past
 * it the read stops and the call fails like every other failure here, and
 * the queue retries.
 */
async function bodyOf(response: Response): Promise<string> {
  return await readCappedText(
    response,
    MAX_BYTES,
    (detail) => new ModelUnavailableError(`Model response ${detail}`),
  );
}

/**
 * The most choices a completion is read with: one is asked for, and only
 * the first is read.
 */
const CHOICES_MAX = 16;

/**
 * Only what we read. The envelope carries usage, ids and provider metadata
 * we do not act on, and parsing what we do not use is how a schema starts
 * failing on a field's harmless change.
 */
function completionSchema() {
  const message = z.object({ content: textUpTo(MAX_BYTES).nullish() });
  const choice = z.object({ message: message.optional() });
  return z.object({ choices: listUpTo(choice, CHOICES_MAX) });
}

/**
 * Every sentence here was chosen against observed behaviour, not written
 * from taste, which is why each is asserted:
 *
 * - "only what the page states" and "never infer" are the whole difference
 *   between a rung and a guess. A model that knows the brand will happily
 *   tell you a Janji tee is merino when the page does not say so.
 * - "return null" is how the strict schema says "not on the page" — every
 *   field is `required` there, so absence needs a value (`json-schema.ts`).
 * - "copied exactly" is what keeps `verbatim` evidence. D-31 exists so a
 *   better parser can re-read it later; a paraphrase is worthless for that.
 * - the category list is **derived from the contract**, never typed out:
 *   it rides on the schema as the closet's enum (`askedSchema`), and the
 *   meaning of every field on its `description` (`FIELD_GUIDE`).
 */
const SYSTEM_PROMPT = [
  "You read a running-apparel product page and report only what the page states.",
  "Never infer, guess, or fill a field from general knowledge about the brand.",
  // Design 318: without it "never infer" forbids the fields the lane added,
  // which describe what the product is rather than quote it.
  "Category, type and layer describe what the product is: judge them from the page's own description of the product.",
  "If the page does not state a field, return null for it.",
  "fabricComposition.verbatim must be copied from the page exactly, character for character.",
  // The vocabulary as a *hint*, which is where it moved to when it stopped
  // being a parser gate (2026-09-14). The eval measured the need: models
  // called `Coreloft™ 80`, `Arato™ 15`, `2:09 Mesh` and `decoration`
  // materials. Those are fabric trade names and a legal disclaimer, and a
  // model that has been told what a fibre is stops offering them.
  //
  // Examples rather than an allow-list, deliberately. A shop may state a
  // proprietary fibre this list cannot contain — `100% Primeflex` — and the
  // answer there is to report it, not to drop it. That was the gate's
  // mistake and the prompt must not inherit it.
  `A material is a fibre, such as: ${knownFibres().join(", ")}.`,
  "A fabric's trade name is not a material: report the fibres it is made of,",
  "and put the trade name in the part label where the page puts it.",
  "If the page states a fibre not in that list, report it as written.",
].join(" ");

export interface ChatCompletionsOptions {
  /**
  Where the request goes: `OPENAI_ENDPOINT` in production, `OPENROUTER_ENDPOINT` in the eval.
  */
  endpoint: string;
  /**
  The model id, as the endpoint names it — `gpt-5.6-luna` to OpenAI, `openai/gpt-5.6-luna` to OpenRouter.
  */
  model: string;
  /**
   * The provider to pin, with fallbacks off. An OpenRouter field: set it
   * there, because structured output is per endpoint and a fallback can
   * route to one without it. Leave it unset against OpenAI, which refuses
   * request arguments it does not know.
   */
  provider?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  /**
   * How hard the model reasons before it answers, as OpenAI names it.
   * Unset is the model's default. Production sends `none` (design 318's
   * eval: as accurate as the default on these pages, in half the time,
   * which F's two-minute read now waits on).
   */
  reasoningEffort?: "none" | "low" | undefined;
  /**
   * Overrides the default bound, and exists for the eval rather than for
   * production.
   *
   * The default is a *resilience* limit (law 4) — a slow upstream must not
   * wedge a consumer — and 30 seconds is right for work a queue is waiting
   * on. The eval is asking a different question: whether a model *can*
   * extract, not whether it can do so inside our budget. Scoring a slow
   * provider as incapable conflates the two, which is exactly what happened
   * the first time round: two models were recorded as answering 9 and 5
   * pages of 22, and every failure was a timeout or a rate limit rather
   * than a bad extraction.
   */
  timeoutMs?: number;
}

export function createChatCompletionsModel(
  apiKey: string,
  options: ChatCompletionsOptions,
): CountedExtractionModel {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    extract: async (receipt, pageText, hint) => {
      // Spent before the provider is asked: one receipt, one call.
      spendReceipt(receipt, "model-call");
      return askModel(apiKey, options, fetchImpl, pageText, hint.url);
    },
  };
}

async function askModel(
  apiKey: string,
  options: ChatCompletionsOptions,
  fetchImpl: typeof fetch,
  pageText: string,
  url: string,
): Promise<ExtractedProduct> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
  try {
    return answerOf(
      await completionOf(apiKey, options, fetchImpl, pageText, url, signal),
    );
  } catch (error) {
    // Whatever the fetch or the body read threw once the timeout fired,
    // the call ran out of time: one try, not the queue's retries.
    if (signal.aborted) {
      throw new UnreadableAnswerError("Model did not answer in time", {
        cause: error,
      });
    }
    throw error;
  }
}

/**
The response's body as text, from a 2xx; anything else is thrown.
*/
async function completionOf(
  apiKey: string,
  options: ChatCompletionsOptions,
  fetchImpl: typeof fetch,
  pageText: string,
  url: string,
  signal: AbortSignal,
): Promise<string> {
  const answerSchema = strictSchemaFor(modelOutputSchema());
  const response = await fetchImpl(options.endpoint, {
    method: "POST",
    signal,
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: options.model,
      max_completion_tokens: MAX_ANSWER_TOKENS,
      // `JSON.stringify` leaves out an `undefined`, so an unset effort is
      // not sent.
      reasoning_effort: options.reasoningEffort,
      // Pinned, and fallbacks off, where there is a router to pin — see the
      // note above on per-endpoint structured output.
      ...(options.provider !== undefined && {
        provider: { order: [options.provider], allow_fallbacks: false },
      }),
      // No `temperature`, and it used to be 0. The first live call to OpenAI
      // directly answered `400 unsupported_value: 'temperature' does not
      // support 0 with this model. Only the default (1) value is supported`
      // — through OpenRouter the field had been dropped silently, so the
      // eval never ran at 0 either. The task is transcription and the
      // structured schema is what holds the answer to the page; the sampling
      // knob was never doing that work.
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "extracted_product",
          strict: true,
          schema: answerSchema,
        },
      },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `Page URL: ${promptAddress(url)}\n\n${pageText}`,
        },
      ],
    }),
  });
  if (!response.ok) {
    // The body, trimmed, because the status alone is not actionable: a 400
    // is the provider's complaint, and the first one said "'propertyNames'
    // is not permitted" — which is the difference between a fix and a week
    // of guessing. It carries no secret; the key is a request header, never
    // echoed.
    const complaint = await bodyOf(response);
    const detail = complaint.slice(0, MAX_ERROR_CHARS);
    throw new ModelUnavailableError(
      `Model returned ${String(response.status)}: ${detail}`,
    );
  }
  return bodyOf(response);
}

/**
The extraction a completion's body holds.
*/
function answerOf(body: string): ExtractedProduct {
  // `parseJson` rather than a second copy of it: a body that is not JSON
  // and a body of the wrong shape are the same failure to the caller, which
  // is exactly what that helper already exists to say (`html.ts`).
  const envelope = completionSchema().safeParse(parseJson(body));
  if (!envelope.success) {
    throw new ModelUnavailableError(
      "Model response did not match its contract",
    );
  }
  // Checked rather than defaulted. A completion with no choices, a choice
  // with no message, and a message whose content is null or missing are
  // all answers a provider can give, and none of them is one to read.
  const content = envelope.data.choices[0]?.message?.content;
  if (typeof content !== "string") {
    throw new UnreadableAnswerError("Model returned no completion");
  }

  // Field by field: a bad image costs the image, not the composition
  // beside it. Only an answer that is not an object at all is a failure.
  const answer = withoutNulls(parseJson(content));
  if (!isRecord(answer)) {
    throw new UnreadableAnswerError("Model output did not match the contract");
  }
  return withoutSaidNull(validExtracted(answer));
}

/**
 * A composition whose verbatim is the *word* "null", dropped.
 *
 * **Observed, not imagined**: asked for a page that states no composition,
 * a model returned `{"verbatim": "null"}` — the string, not the JSON value.
 * The schema accepts it, because a string is what the field wants, so it
 * reached the eval as a page where a composition had been found. In
 * production it would reach `products.fabric_composition`, and a runner
 * would be shown the word "null" as their garment's fabric.
 *
 * `withoutNulls` cannot catch this: that one removes real JSON nulls, which
 * is how the prompt asks for "not stated". This is the same intent spelled
 * as prose by a model that did not follow it.
 *
 * Whitespace-trimmed and case-folded, and "none" and "n/a" join it, because
 * they are the same mistake in the same place. Anything else is left alone
 * — a shop could write something odd and mean it.
 */
function saidNull(): ReadonlySet<string> {
  return new Set(["null", "none", "n/a", "na", "undefined"]);
}

function withoutSaidNull(found: ExtractedProduct): ExtractedProduct {
  // Narrowed in two steps rather than one optional chain: `has(undefined)`
  // on a `Set<string>` is already false, so a single combined guard has a
  // branch no input can distinguish.
  const composition = found.fabricComposition;
  if (
    composition === undefined ||
    !saidNull().has(composition.verbatim.trim().toLowerCase())
  )
    return found;
  // Rebuilt without the field rather than destructured around it: an
  // unused binding is what the rest-spread form leaves behind, and the
  // lint rule is right that it reads as a mistake.
  const kept: ExtractedProduct = { ...found };
  delete kept.fabricComposition;
  return kept;
}
