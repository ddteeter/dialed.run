import { z } from "zod";

import { knownFibres } from "../../src/modules/enrichment/fibres";
import {
  MAX_ANSWER_TOKENS,
  OPENAI_ENDPOINT,
  promptAddress,
} from "../../src/modules/enrichment/model/chat-completions";
import {
  isRecord,
  strictSchemaFor,
  withoutNulls,
} from "../../src/modules/enrichment/model/json-schema";
import {
  describedProductSchema,
  evalProductSchema,
  type EvalAnswer,
} from "./contract";
import {
  type ArmAnswer,
  CallFailure,
  jsonOf,
  type Meter,
  parsedAs,
  postJson,
  type Usage,
} from "./record";

/**
 * Arms 1 and 2: one Structured Outputs call to OpenAI, as production makes
 * it (`chat-completions.ts`), with the two new fields in the schema.
 *
 * **The prompt is production's, restated.** `SYSTEM_PROMPT` is not
 * exported and this eval does not edit `src/`, so its sentences are copied
 * here with three changes: the category line is gone (the schema's enum
 * carries the list now), each field's meaning rides on its schema
 * `description` (`FIELD_GUIDE`), and one sentence says category, type and
 * layer are judged from what the product is — without it "never infer"
 * forbids the very fields the lane is adding.
 */
/**
The reading rules every arm is given, Decisions and Clairic included.
*/
export const READING_RULES = [
  "You read a running-apparel product page and report only what the page states.",
  "Never infer, guess, or fill a field from general knowledge about the brand.",
  "Category, type and layer describe what the product is: judge them from the page's own description of the product.",
].join(" ");

const SYSTEM_PROMPT = [
  READING_RULES,
  "If the page does not state a field, return null for it.",
  "fabricComposition.verbatim must be copied from the page exactly, character for character.",
  `A material is a fibre, such as: ${knownFibres().join(", ")}.`,
  "A fabric's trade name is not a material: report the fibres it is made of,",
  "and put the trade name in the part label where the page puts it.",
  "If the page states a fibre not in that list, report it as written.",
].join(" ");

/**
The page as every arm is shown it: production's user message.
*/
export function userMessage(url: string, pageText: string): string {
  return `Page URL: ${promptAddress(url)}\n\n${pageText}`;
}

const STRICT_SCHEMA = strictSchemaFor(describedProductSchema);

const choiceSchema = z.object({
  message: z.object({ content: z.string().nullish() }),
  finish_reason: z.string().nullish(),
});
/**
How many of a request's input tokens were read from OpenAI's prompt cache.
*/
export const cachedSchema = z.object({ cached_tokens: z.number().nullish() });
const reasoningSchema = z.object({ reasoning_tokens: z.number().nullish() });

/**
A chat completion's usage, as OpenAI reports it.
*/
export const completionUsageSchema = z.object({
  prompt_tokens: z.number(),
  completion_tokens: z.number(),
  prompt_tokens_details: cachedSchema.nullish(),
  completion_tokens_details: reasoningSchema.nullish(),
});
type CompletionUsage = z.infer<typeof completionUsageSchema>;

const completionSchema = z.object({
  choices: z.array(choiceSchema).min(1),
  usage: completionUsageSchema,
});

/**
A chat completion's usage on one meter.
*/
export function completionUsage(meter: Meter, said: CompletionUsage): Usage {
  return {
    meter,
    input: said.prompt_tokens,
    cachedInput: said.prompt_tokens_details?.cached_tokens ?? 0,
    output: said.completion_tokens,
    reasoning: said.completion_tokens_details?.reasoning_tokens ?? 0,
  };
}

/**
 * A chat completion's body, read: its first choice's content and its
 * usage. A choice with no content (a refusal, an answer cut off) is an
 * unreadable answer.
 */
export function completionOf(text: string): {
  content: string;
  usage: CompletionUsage;
} {
  const completion = parsedAs(completionSchema, jsonOf(text));
  const [choice] = completion.choices;
  const content = choice?.message.content;
  if (typeof content !== "string") {
    throw new CallFailure(
      "unreadable",
      `no content (finish_reason ${choice?.finish_reason ?? "none"})`,
    );
  }
  return { content, usage: completion.usage };
}

export interface StructuredOptions {
  model: "gpt-5.6-luna" | "gpt-6-luna";
  /**
  Omitted means the model's default (medium, for both Lunas).
  */
  effort?: "none" | "low";
  /**
   * Unique per call, so a repeat of the same page is not answered from
   * OpenAI's prompt cache: production reads each page once, and a warm
   * cache would flatter both latency and cost.
   */
  cacheKey: string;
}

export async function askStructured(
  apiKey: string,
  options: StructuredOptions,
  url: string,
  pageText: string,
): Promise<ArmAnswer> {
  const text = await postJson(OPENAI_ENDPOINT, apiKey, {
    model: options.model,
    max_completion_tokens: MAX_ANSWER_TOKENS,
    ...(options.effort !== undefined && { reasoning_effort: options.effort }),
    prompt_cache_key: options.cacheKey,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "extracted_product",
        strict: true,
        schema: STRICT_SCHEMA,
      },
    },
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userMessage(url, pageText) },
    ],
  });
  const { content, usage } = completionOf(text);
  return {
    answer: answerOf(jsonOf(content)),
    signals: {},
    usage: [completionUsage(options.model, usage)],
  };
}

/**
 * Each field of the contract on its own, absent when missing or invalid:
 * production's `validExtracted` rule (a bad field costs that field, not the
 * answer). The schemas are the contract's; only the list of keys is
 * written here.
 */
const shape = evalProductSchema.shape;
const tolerantSchema = z.object({
  name: shape.name.catch(undefined),
  brand: shape.brand.catch(undefined),
  category: shape.category.catch(undefined),
  type: shape.type.catch(undefined),
  layer: shape.layer.catch(undefined),
  weight: shape.weight.catch(undefined),
  fabric: shape.fabric.catch(undefined),
  windResistant: shape.windResistant.catch(undefined),
  waterResistant: shape.waterResistant.catch(undefined),
  fabricComposition: shape.fabricComposition.catch(undefined),
});
type Composition = NonNullable<
  z.infer<typeof tolerantSchema>["fabricComposition"]
>;

/**
The model's JSON as an `EvalAnswer`.
*/
function answerOf(content: unknown): EvalAnswer {
  if (!isRecord(content)) {
    throw new CallFailure("unreadable", "answer is not an object");
  }
  // Nulls dropped first, as production does (`withoutNulls`): null is how
  // the strict schema says "not stated", and a part whose label is null is
  // a part without a label, not an invalid composition.
  const { fabricComposition, ...fields } = tolerantSchema.parse(
    withoutNulls(content),
  );
  const composition = withoutSaidNull(fabricComposition);
  return {
    ...fields,
    compositionVerbatim: composition?.verbatim,
    compositionParts: composition?.parts?.flatMap((part) => partsOf(part)),
  };
}

function partsOf(
  part: NonNullable<Composition["parts"]>[number],
): NonNullable<EvalAnswer["compositionParts"]> {
  return part.materials.map((material) => ({
    part: part.part,
    material: material.material,
    pct: material.pct,
  }));
}

/**
 * Production drops a composition whose verbatim is the *word* "null"
 * (`withoutSaidNull` in `chat-completions.ts`); the eval must too, or it
 * would score an answer production never stores.
 */
const SAID_NULL = new Set(["null", "none", "n/a", "na", "undefined"]);

function withoutSaidNull<T extends { verbatim: string }>(
  composition: T | undefined,
): T | undefined {
  if (composition === undefined) return undefined;
  return SAID_NULL.has(composition.verbatim.trim().toLowerCase())
    ? undefined
    : composition;
}
