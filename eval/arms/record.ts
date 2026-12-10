import { z } from "zod";

import { evalAnswerSchema, SCORED_FIELDS } from "./contract";

/**
 * One call of one arm on one page, as written to the raw log
 * (`eval/pages/318-runs/`, gitignored) and read back by the report.
 *
 * Read back through zod: the log is a file on disk, so it is `unknown`
 * until parsed, like anything else the eval reads.
 */

export const outcomes = [
  "ok",
  "timeout",
  "rate_limited",
  "http_error",
  "unreadable",
] as const;
export type Outcome = (typeof outcomes)[number];

/**
 * A billing meter: which price table a call's tokens are charged at.
 * Arm 3 spends on two.
 */
export const meters = [
  "gpt-5.6-luna",
  "gpt-6-luna",
  "decisions",
  "clairic",
  "clef",
] as const;
export type Meter = (typeof meters)[number];

export const usageSchema = z.object({
  meter: z.enum(meters),
  input: z.number(),
  cachedInput: z.number(),
  output: z.number(),
  reasoning: z.number(),
});
export type Usage = z.infer<typeof usageSchema>;

/**
 * What a model said about its own answer to one field: Clairic's
 * `confidence`, `p_null` and `span`; Decisions' and Clef's `confidence`,
 * with the probability of the "not stated" option as `pNull`.
 */
const spanSchema = z.tuple([z.number(), z.number()]);
export const signalSchema = z.object({
  confidence: z.number().optional(),
  pNull: z.number().optional(),
  span: spanSchema.optional(),
});
export type Signal = z.infer<typeof signalSchema>;

/**
 * How a call went, as every log line records it: this eval's and the
 * design-364 match eval's.
 */
export const callOutcomeShape = {
  outcome: z.enum(outcomes),
  detail: z.string().optional(),
  latencyMs: z.number(),
  usage: z.array(usageSchema),
};

const scoredFieldSchema = z.enum(SCORED_FIELDS);
export const callRecordSchema = z.object({
  arm: z.string(),
  rep: z.number(),
  url: z.string(),
  ...callOutcomeShape,
  answer: evalAnswerSchema,
  signals: z.partialRecord(scoredFieldSchema, signalSchema.optional()),
});
export type CallRecord = z.infer<typeof callRecordSchema>;

/**
What an arm returns from a call that answered.
*/
export interface ArmAnswer {
  answer: CallRecord["answer"];
  signals: CallRecord["signals"];
  usage: Usage[];
  detail?: string;
}

/**
 * A call that did not answer, with the reason sorted into the outcomes the
 * report counts. Thrown by the arms, caught by the runner.
 */
export class CallFailure extends Error {
  readonly outcome: Exclude<Outcome, "ok">;

  constructor(outcome: Exclude<Outcome, "ok">, message: string) {
    super(message);
    this.name = "CallFailure";
    this.outcome = outcome;
  }
}

/**
 * The patient bound (design 107's lesson 2): a slow answer is measured,
 * not scored as incapable.
 */
const TIMEOUT_MS = 120_000;
const MAX_DETAIL = 300;

/**
 * POST JSON and return the body text of a 2xx. Everything else becomes a
 * `CallFailure` whose outcome says why, so a rate limit is counted as a
 * rate limit and not as a wrong answer.
 */
export async function postJson(
  url: string,
  bearer: string,
  body: unknown,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${bearer}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (error: unknown) {
    throw failureOf(error);
  }
  let text: string;
  try {
    text = await response.text();
  } catch (error: unknown) {
    throw failureOf(error);
  }
  if (response.status === 429) {
    throw new CallFailure("rate_limited", text.slice(0, MAX_DETAIL));
  }
  if (!response.ok) {
    throw new CallFailure(
      "http_error",
      `${String(response.status)}: ${text.slice(0, MAX_DETAIL)}`,
    );
  }
  return text;
}

function failureOf(error: unknown): CallFailure {
  return error instanceof DOMException &&
    (error.name === "TimeoutError" || error.name === "AbortError")
    ? new CallFailure("timeout", "no answer in 120 s")
    : new CallFailure("http_error", messageOf(error));
}

/**
An error's message, cut to `maxDetail` characters for a log line.
*/
export function messageOf(error: unknown, maxDetail = MAX_DETAIL): string {
  return (error instanceof Error ? error.message : String(error)).slice(
    0,
    maxDetail,
  );
}

/**
A body that should be JSON, parsed; one that is not is an unreadable answer.
*/
export function jsonOf(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    throw new CallFailure("unreadable", "body is not JSON");
  }
}

/**
 * The body parsed through its schema; a mismatch is an unreadable answer,
 * reported with zod's first complaint.
 */
export function parsedAs<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first === undefined ? "" : first.path.join(".");
    throw new CallFailure(
      "unreadable",
      `response did not match its schema at ${where}: ${first?.message ?? ""}`,
    );
  }
  return parsed.data;
}

/**
A call that did not answer, as its log line records it.
*/
interface FailedCall {
  outcome: Exclude<Outcome, "ok">;
  detail: string;
  latencyMs: number;
  usage: Usage[];
}

type Called<T> = FailedCall | { outcome: "ok"; latencyMs: number; result: T };

/**
 * One call, timed from its start to its answer. A `CallFailure` keeps its
 * outcome; anything else thrown is an `http_error`, its message cut to
 * `maxDetail` characters.
 */
export async function timedCall<T>(
  ask: () => Promise<T>,
  maxDetail = MAX_DETAIL,
): Promise<Called<T>> {
  const started = performance.now();
  try {
    const result = await ask();
    return {
      outcome: "ok",
      latencyMs: Math.round(performance.now() - started),
      result,
    };
  } catch (error: unknown) {
    const failure =
      error instanceof CallFailure
        ? error
        : new CallFailure("http_error", messageOf(error, maxDetail));
    return {
      outcome: failure.outcome,
      detail: failure.message,
      latencyMs: Math.round(performance.now() - started),
      usage: [],
    };
  }
}

/**
One arm's call on one page, as its log line.
*/
export async function callRecordOf(
  base: Pick<CallRecord, "arm" | "rep" | "url">,
  ask: () => Promise<ArmAnswer>,
  maxDetail = MAX_DETAIL,
): Promise<CallRecord> {
  const called = await timedCall(ask, maxDetail);
  if (called.outcome !== "ok") {
    return { ...base, ...called, answer: {}, signals: {} };
  }
  const { result } = called;
  return {
    ...base,
    outcome: "ok",
    ...(result.detail !== undefined && { detail: result.detail }),
    latencyMs: called.latencyMs,
    usage: result.usage,
    answer: result.answer,
    signals: result.signals,
  };
}
