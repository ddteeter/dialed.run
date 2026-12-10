import { z } from "zod";

import {
  BOOLEAN_FIELDS,
  CHOICE_FIELDS,
  CHOICE_KEYS,
  type ChoiceKey,
  type EvalAnswer,
  FIELD_GUIDE,
} from "./contract";
import {
  type ArmAnswer,
  jsonOf,
  parsedAs,
  postJson,
  type Signal,
  type Usage,
} from "./record";
import { cachedSchema, READING_RULES, userMessage } from "./structured";

/**
 * Arm 3's choice half: OpenAI's Decisions API (`POST /v1/decisions`,
 * `gpt-6-luna` only) for category, type, layer, weight, fabric, wind and
 * water, in one request of seven `choice` questions.
 *
 * **Abstaining is an option it must be offered.** A choice question always
 * picks one of its values, so each carries a "none" value (the guide's
 * "include a fallback such as other"), and the booleans are a three-way
 * choice — true, false, not stated — so "the page does not say" is
 * answerable rather than forced to a guess. Its probability is reported as
 * the field's `pNull`, the closest thing Decisions has to Clairic's.
 */

const ENDPOINT = "https://api.openai.com/v1/decisions";
const NONE = "none";
const NOT_STATED = "not_stated";

const ABSTAIN_CHOICE = {
  value: NONE,
  description: "The page does not support any of these.",
};
const BOOLEAN_CHOICES = [
  { value: true },
  { value: false },
  { value: NOT_STATED, description: "The page does not say." },
];

function choiceQuestion(field: ChoiceKey): unknown {
  const values = CHOICE_FIELDS[field].map((value) => ({ value }));
  return {
    type: "choice",
    name: field,
    instructions: FIELD_GUIDE[field],
    choices: [...values, ABSTAIN_CHOICE],
  };
}

function booleanQuestion(field: (typeof BOOLEAN_FIELDS)[number]): unknown {
  return {
    type: "choice",
    name: field,
    instructions: FIELD_GUIDE[field],
    choices: BOOLEAN_CHOICES,
  };
}

function questions(): unknown[] {
  return [
    ...CHOICE_KEYS.map((field) => choiceQuestion(field)),
    ...BOOLEAN_FIELDS.map((field) => booleanQuestion(field)),
  ];
}

const QUESTIONS = questions();

const valueSchema = z.union([z.string(), z.boolean()]);
const probabilitySchema = z.object({
  value: valueSchema,
  probability: z.number(),
});

/**
One question's answer, as the Decisions API reports it.
*/
export const decisionAnswerSchema = z.object({
  name: z.string().nullish(),
  choice: valueSchema.optional(),
  confidence: z.number().optional(),
  probabilities: z.array(probabilitySchema).optional(),
});
const answerSchema = z.object({
  type: z.string(),
  ...decisionAnswerSchema.shape,
});

/**
A Decisions request's usage, as the API reports it.
*/
export const decisionUsageSchema = z.object({
  input_tokens: z.number(),
  input_tokens_details: cachedSchema.nullish(),
  output_tokens: z.number(),
});
const decisionSchema = z.object({
  answers: z.array(answerSchema),
  usage: decisionUsageSchema,
});
type DecisionAnswer = z.infer<typeof answerSchema>;

/**
A Decisions request's usage on its meter.
*/
export function decisionsUsage(
  said: z.infer<typeof decisionUsageSchema>,
): Usage {
  return {
    meter: "decisions",
    input: said.input_tokens,
    cachedInput: said.input_tokens_details?.cached_tokens ?? 0,
    output: said.output_tokens,
    reasoning: 0,
  };
}

export async function askDecisions(
  apiKey: string,
  cacheKey: string,
  url: string,
  pageText: string,
): Promise<ArmAnswer> {
  const text = await postJson(ENDPOINT, apiKey, {
    model: "gpt-6-luna",
    prompt_cache_key: cacheKey,
    input: [
      { role: "developer", content: READING_RULES },
      { role: "user", content: userMessage(url, pageText) },
    ],
    questions: QUESTIONS,
  });
  const decision = parsedAs(decisionSchema, jsonOf(text));
  const byName = new Map(
    decision.answers.map((answer) => [answer.name ?? "", answer]),
  );
  const answer: EvalAnswer = {};
  const signals: ArmAnswer["signals"] = {};
  for (const field of CHOICE_KEYS) {
    const said = byName.get(field);
    const allowed: readonly string[] = CHOICE_FIELDS[field];
    const choice = said?.choice;
    answer[field] =
      typeof choice === "string" && allowed.includes(choice)
        ? choice
        : undefined;
    signals[field] = signalOf(said, NONE);
  }
  for (const field of BOOLEAN_FIELDS) {
    const said = byName.get(field);
    answer[field] = booleanOf(said);
    signals[field] = signalOf(said, NOT_STATED);
  }
  return { answer, signals, usage: [decisionsUsage(decision.usage)] };
}

function booleanOf(said: DecisionAnswer | undefined): boolean | undefined {
  const choice = said?.choice;
  return typeof choice === "boolean" ? choice : undefined;
}

function signalOf(
  said: DecisionAnswer | undefined,
  abstain: string,
): Signal | undefined {
  if (said?.confidence === undefined) return undefined;
  const pNull = said.probabilities?.find(
    (option) => option.value === abstain,
  )?.probability;
  return { confidence: said.confidence, pNull };
}
