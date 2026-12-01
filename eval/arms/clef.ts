import { z } from "zod";

import {
  BOOLEAN_FIELDS,
  CHOICE_FIELDS,
  CHOICE_KEYS,
  type ChoiceKey,
  type EvalAnswer,
  FIELD_GUIDE,
} from "./contract";
import { type ArmAnswer, parsedAs, type Signal } from "./record";
import { type CloudflareAccess, runWorkersAi } from "./clairic";
import { READING_RULES } from "./structured";

/**
 * Arm 4b's choice half: Cloudflare's Clef decision model
 * (`@cf/cloudflare/clef`) for the seven choice fields, beside Clairic for
 * the text. Run only if Clairic's own choice fields lag (issue #1420,
 * comment 4).
 *
 * Shaped like the Decisions arm, for the same reason: every question
 * carries an abstain option ("none", or "not_stated" for the booleans),
 * whose probability is reported as the field's `pNull`.
 */

const NONE = "none";
const NOT_STATED = "not_stated";

const BOOLEAN_CRITERIA = {
  true: "The page says so.",
  false: "The page says it is not.",
  [NOT_STATED]: "The page does not say.",
};

function choiceQuestion(field: ChoiceKey): unknown {
  const options = CHOICE_FIELDS[field].map((value): [string, string] => [
    value,
    value,
  ]);
  return {
    type: "choice",
    instructions: `${READING_RULES} ${FIELD_GUIDE[field]}`,
    criteria: {
      ...Object.fromEntries(options),
      [NONE]: "The page does not support any of these.",
    },
  };
}

function booleanQuestion(field: (typeof BOOLEAN_FIELDS)[number]): unknown {
  return {
    type: "choice",
    instructions: `${READING_RULES} ${FIELD_GUIDE[field]}`,
    criteria: BOOLEAN_CRITERIA,
  };
}

function questions(): Record<string, unknown> {
  return Object.fromEntries([
    ...CHOICE_KEYS.map((field): [string, unknown] => [
      field,
      choiceQuestion(field),
    ]),
    ...BOOLEAN_FIELDS.map((field): [string, unknown] => [
      field,
      booleanQuestion(field),
    ]),
  ]);
}

const QUESTIONS = questions();

const answerSchema = z.object({
  choice: z.string().optional(),
  confidence: z.number().optional(),
  probabilities: z.record(z.string(), z.number()).optional(),
});
type ClefAnswer = z.infer<typeof answerSchema>;

const usageSchema = z.object({
  input_tokens: z.number(),
  output_tokens: z.number(),
});
const answersSchema = z.record(z.string(), answerSchema);
const responseSchema = z.object({
  result: z.object({
    answers: answersSchema,
    usage: usageSchema,
  }),
});

const BOOLEAN_OF: Readonly<Record<string, boolean>> = {
  true: true,
  false: false,
};

export async function askClef(
  access: CloudflareAccess,
  url: string,
  pageText: string,
): Promise<ArmAnswer> {
  const { answers, usage } = parsedAs(
    responseSchema,
    await runWorkersAi(access, "clef", url, pageText, {
      questions: QUESTIONS,
    }),
  ).result;
  const answer: EvalAnswer = {};
  const signals: ArmAnswer["signals"] = {};
  for (const field of CHOICE_KEYS) {
    const said = answers[field];
    const allowed: readonly string[] = CHOICE_FIELDS[field];
    const choice = said?.choice;
    answer[field] =
      choice !== undefined && allowed.includes(choice) ? choice : undefined;
    signals[field] = signalOf(said, NONE);
  }
  for (const field of BOOLEAN_FIELDS) {
    const said = answers[field];
    answer[field] =
      said?.choice === undefined ? undefined : BOOLEAN_OF[said.choice];
    signals[field] = signalOf(said, NOT_STATED);
  }
  return {
    answer,
    signals,
    usage: [
      {
        meter: "clef",
        input: usage.input_tokens,
        cachedInput: 0,
        output: usage.output_tokens,
        reasoning: 0,
      },
    ],
  };
}

function signalOf(
  said: ClefAnswer | undefined,
  abstain: string,
): Signal | undefined {
  if (said?.confidence === undefined) return undefined;
  return {
    confidence: said.confidence,
    pNull: said.probabilities?.[abstain],
  };
}
