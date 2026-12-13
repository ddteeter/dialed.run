import { z } from "zod";

import { domainOf } from "../../src/lib/domain";
import { OPENAI_ENDPOINT } from "../../src/modules/enrichment/model/chat-completions";
import {
  decisionAnswerSchema,
  decisionsUsage,
  decisionUsageSchema,
} from "../arms/decisions";
import {
  CallFailure,
  jsonOf,
  parsedAs,
  postJson,
  type Usage,
} from "../arms/record";
import { completionOf, completionUsage } from "../arms/structured";
import { NEW } from "./cases";
import type { PageFacts } from "./records";
import type { Shown } from "./rules";

/**
 * Rule 4's question (design 364 §5), asked two ways: OpenAI's Decisions
 * API and a chat completion with a strict `{choice, confidence}` schema,
 * both on `gpt-6-luna`, both shown the same text.
 */

/**
 * The rules the model is given. Short on purpose (about 800 tokens with the
 * facts): a doubtful case is new, because a duplicate is cheap and is
 * merged later, and a wrong match is not.
 */
export const MATCH_RULES = [
  "You decide whether a running product read from a shop's page is a product already in our catalogue.",
  "The candidates are products of one brand. A product is one model in one version and one cut: it is sold in many colours and sizes, by the brand and by retailers.",
  "The same product: a retailer's or a regional site's title for it, with the brand, the shop, a gender, a category word, a colour, a size or a capacity added; or a regional spelling of the same name.",
  'A different product, so new: another version or generation (v3 against v4, 2.0 against 3); another length or inseam (5" against 7"); another garment of the same family (shorts against 2-in-1 shorts, tee against long sleeve, crew against no-show); another gender\'s cut, when the two names say different genders; a colourway or edition that the brand sells as its own named product; a model renamed or replaced.',
  "Answer with the id of the candidate that is the same product, or new.",
  "When in doubt, answer new: a duplicate is cheap and is merged later, a wrong match puts one product's facts and runs on another.",
].join("\n");

const MAX_CODES = 6;
const MAX_COMPOSITION = 200;

export interface Question {
  brand: string;
  url: string;
  title: string;
  /**
  The name as read, before `cleanName`: what the page said.
  */
  facts: PageFacts;
  candidates: readonly Shown[];
}

/**
The facts and the candidates, by id and name only.
*/
export function questionText(question: Question): string {
  const { facts } = question;
  const codes = facts.codes
    .slice(0, MAX_CODES)
    .map((code) => `${code.kind} ${code.code}`)
    .join(", ");
  const lines = [
    `Brand: ${question.brand}`,
    "Incoming product:",
    `- name as read: ${facts.name ?? "(none)"}`,
    `- page title: ${question.title}`,
    `- domain: ${domainOf(question.url) ?? "(unknown)"}`,
    ...(facts.categoryHint === undefined
      ? []
      : [`- category: ${facts.categoryHint}`]),
    ...(facts.type === undefined ? [] : [`- type: ${facts.type}`]),
    ...(facts.composition === undefined
      ? []
      : [`- composition: ${facts.composition.slice(0, MAX_COMPOSITION)}`]),
    ...(codes === "" ? [] : [`- codes: ${codes}`]),
    "Candidates:",
    ...question.candidates.map((one) => `- ${one.id}: ${one.name}`),
  ];
  return lines.join("\n");
}

export interface MatchAnswer {
  /**
  A candidate's id, or `new`.
  */
  choice: string;
  probability: number;
  usage: Usage[];
}

const DECISIONS_ENDPOINT = "https://api.openai.com/v1/decisions";

const decisionSchema = z.object({
  answers: z.array(decisionAnswerSchema).min(1),
  usage: decisionUsageSchema,
});

/**
 * Decisions: one `choice` question whose values are the candidate ids and
 * `new`. The threshold is set on the chosen value's probability (its
 * `confidence` where the probabilities are not listed).
 */
export async function askDecisionsMatch(
  apiKey: string,
  cacheKey: string,
  question: Question,
): Promise<MatchAnswer> {
  const text = await postJson(DECISIONS_ENDPOINT, apiKey, {
    model: "gpt-6-luna",
    prompt_cache_key: cacheKey,
    input: [
      { role: "developer", content: MATCH_RULES },
      { role: "user", content: questionText(question) },
    ],
    questions: [
      {
        type: "choice",
        name: "match",
        instructions:
          "The candidate id that is the same product as the incoming one, or new.",
        choices: [
          ...question.candidates.map((one) => ({ value: one.id })),
          { value: NEW },
        ],
      },
    ],
  });
  const decision = parsedAs(decisionSchema, jsonOf(text));
  const [answer] = decision.answers;
  const choice = answer?.choice;
  if (typeof choice !== "string") {
    throw new CallFailure("unreadable", "no choice in the answer");
  }
  const listed = answer?.probabilities?.find(
    (option) => option.value === choice,
  )?.probability;
  const probability = listed ?? answer?.confidence;
  if (probability === undefined) {
    throw new CallFailure("unreadable", "no probability for the choice");
  }
  return { choice, probability, usage: [decisionsUsage(decision.usage)] };
}

const chatAnswerSchema = z.object({
  choice: z.string(),
  confidence: z.number(),
});

/**
 * Chat completions, `gpt-6-luna` at effort `none`, with a strict schema:
 * `choice` an enum of the candidate ids and `new`, `confidence` 0 to 1.
 */
export async function askChatMatch(
  apiKey: string,
  cacheKey: string,
  question: Question,
): Promise<MatchAnswer> {
  const ids = [...question.candidates.map((one) => one.id), NEW];
  const text = await postJson(OPENAI_ENDPOINT, apiKey, {
    model: "gpt-6-luna",
    reasoning_effort: "none",
    max_completion_tokens: 200,
    prompt_cache_key: cacheKey,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "match",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["choice", "confidence"],
          properties: {
            choice: {
              type: "string",
              enum: ids,
              description:
                "The candidate id that is the same product as the incoming one, or new.",
            },
            confidence: {
              type: "number",
              minimum: 0,
              maximum: 1,
              description: "How sure you are of the choice, from 0 to 1.",
            },
          },
        },
      },
    },
    messages: [
      { role: "system", content: MATCH_RULES },
      { role: "user", content: questionText(question) },
    ],
  });
  const { content, usage } = completionOf(text);
  const said = parsedAs(chatAnswerSchema, jsonOf(content));
  return {
    choice: said.choice,
    probability: said.confidence,
    usage: [completionUsage("gpt-6-luna", usage)],
  };
}

export { type ArmAnswer } from "../arms/record";
