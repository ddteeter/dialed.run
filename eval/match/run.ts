import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CallFailure, timedCall } from "../arms/record";
import { secret } from "../secrets";
import {
  askChatMatch,
  askDecisionsMatch,
  type MatchAnswer,
  type Question,
} from "./ask";
import { loadCases, type MatchCase, NEW } from "./cases";
import { ensureFacts } from "./facts";
import {
  appendRecord,
  cacheKeyFor,
  callKey,
  costOf,
  type DecisionRecord,
  decisionRecordSchema,
  type FactsRecord,
  loggedKeys,
  readLog,
} from "./records";
import { applyRules, type Shown } from "./rules";

/**
 * The design-364 match eval: `npx tsx eval/match/run.ts`, then
 * `npx tsx eval/match/report.ts`.
 *
 * Reads every case's page once (`facts.ts`), runs rules 2 and 3 over its
 * catalogue (`rules.ts`), and asks the two model arms about each case that
 * reaches rule 4, three runs each, both arms at once per case so the time
 * of day falls on both alike. The baseline arm (no model) is the rules'
 * own answer and needs no call; the report scores it.
 *
 * Every call is appended to `eval/pages/364-runs/` as it finishes, so a
 * stopped run resumes where it stopped.
 *
 * **Spend is bounded before the model runs**: the run estimates the arms'
 * cost from the cases that reach rule 4 and stops if what has been spent
 * plus that estimate passes `--budget` (default $5).
 */

export const MODEL_ARMS = ["decisions", "chat"] as const;
export type ModelArm = (typeof MODEL_ARMS)[number];

/**
 * A rough per-call cost for the estimate: 1,000 input tokens and 20
 * output, at `gpt-6-luna`'s price (the dearer of the two meters).
 */
const ESTIMATE_PER_CALL = costOf([
  {
    meter: "gpt-6-luna",
    input: 1000,
    cachedInput: 0,
    output: 20,
    reasoning: 0,
  },
]);
/**
 * Firecrawl's cost a page, as an upper bound for the estimate: one credit
 * (`fetch-page.ts` measured `proxy: "auto"` at one), at a cent a credit.
 */
export const FIRECRAWL_PER_PAGE = 0.01;

function askFor(arm: ModelArm, apiKey: string) {
  return async (cacheKey: string, question: Question): Promise<MatchAnswer> =>
    arm === "decisions"
      ? askDecisionsMatch(apiKey, cacheKey, question)
      : askChatMatch(apiKey, cacheKey, question);
}

/**
The model's answer, with the candidate it picked (none for new).
*/
async function pickOf(
  arm: ModelArm,
  apiKey: string,
  cacheKey: string,
  question: Question,
): Promise<{ answer: MatchAnswer; picked: Shown | undefined }> {
  const answer = await askFor(arm, apiKey)(cacheKey, question);
  const picked = question.candidates.find(
    (candidate: Shown) => candidate.id === answer.choice,
  );
  if (picked === undefined && answer.choice !== NEW) {
    throw new CallFailure("unreadable", `unknown choice ${answer.choice}`);
  }
  return { answer, picked };
}

async function callOnce(
  arm: ModelArm,
  apiKey: string,
  rep: number,
  one: MatchCase,
  question: Question,
): Promise<DecisionRecord> {
  const base = { arm, rep, caseId: one.id };
  const cacheKey = cacheKeyFor(arm, String(rep), one.id);
  const called = await timedCall(async () =>
    pickOf(arm, apiKey, cacheKey, question),
  );
  if (called.outcome !== "ok") return { ...base, ...called };
  const { answer, picked } = called.result;
  return {
    ...base,
    outcome: "ok",
    latencyMs: called.latencyMs,
    usage: answer.usage,
    choice: picked?.key ?? NEW,
    probability: answer.probability,
  };
}

export function questionFor(
  one: MatchCase,
  facts: FactsRecord,
): Question | undefined {
  const outcome = applyRules(one, facts.facts);
  if (outcome.rule !== "model") return undefined;
  return {
    brand: one.brand,
    url: one.incoming.url,
    title: one.incoming.title,
    facts: facts.facts,
    candidates: outcome.candidates,
  };
}

export function spentSoFar(facts: ReadonlyMap<string, FactsRecord>): {
  model: number;
  fetches: number;
} {
  let model = 0;
  let fetches = 0;
  for (const record of facts.values()) {
    model += costOf(record.usage);
    if (record.fetched) fetches += 1;
  }
  for (const arm of MODEL_ARMS) {
    for (const record of readLog(arm, decisionRecordSchema)) {
      model += costOf(record.usage);
    }
  }
  return { model, fetches };
}

function questionsOf(
  cases: readonly MatchCase[],
  facts: ReadonlyMap<string, FactsRecord>,
): Map<string, Question> {
  const questions = new Map<string, Question>();
  for (const one of cases) {
    const record = facts.get(one.id);
    if (record === undefined) throw new Error(`no facts for ${one.id}`);
    const question = questionFor(one, record);
    if (question !== undefined) questions.set(one.id, question);
  }
  return questions;
}

interface Plan {
  apiKey: string;
  cases: readonly MatchCase[];
  questions: ReadonlyMap<string, Question>;
  done: ReadonlySet<string>;
}

async function runRep(plan: Plan, rep: number): Promise<void> {
  for (const one of plan.cases) {
    const question = plan.questions.get(one.id);
    if (question === undefined) continue;
    const records = await Promise.all(
      MODEL_ARMS.flatMap((arm) =>
        plan.done.has(callKey(arm, rep, one.id))
          ? []
          : [callOnce(arm, plan.apiKey, rep, one, question)],
      ),
    );
    for (const record of records) {
      appendRecord(record.arm, record);
      console.log(
        `rep ${String(rep)} ${record.arm.padEnd(9)} ${record.outcome.padEnd(12)} ${String(record.latencyMs).padStart(6)} ms ${one.id} -> ${record.choice ?? "-"} ${record.probability?.toFixed(3) ?? ""}`,
      );
    }
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      reps: { type: "string", default: "3" },
      budget: { type: "string", default: "5" },
      "facts-only": { type: "boolean", default: false },
    },
  });
  const reps = Number(values.reps);
  const budget = Number(values.budget);
  const cases = loadCases();
  const keys = {
    openai: secret("OPENAI_API_KEY"),
    firecrawl: secret("FIRECRAWL_API_KEY"),
  };
  const facts = await ensureFacts(cases, keys);
  const questions = questionsOf(cases, facts);
  const spent = spentSoFar(facts);
  const done = loggedKeys(
    MODEL_ARMS,
    decisionRecordSchema,
    (record) => record.caseId,
  );
  const toAsk = questions.size * MODEL_ARMS.length * reps - done.size;
  const projected =
    spent.model +
    spent.fetches * FIRECRAWL_PER_PAGE +
    toAsk * ESTIMATE_PER_CALL;
  console.log(
    `reach rule 4: ${String(questions.size)} of ${String(cases.length)}; calls to make: ${String(toAsk)}; spent on models $${spent.model.toFixed(4)}, fetches ${String(spent.fetches)}; projected total $${projected.toFixed(2)}`,
  );
  if (projected > budget) {
    console.log(`projected spend passes $${String(budget)}: stopping.`);
    return;
  }
  if (values["facts-only"]) return;

  const plan = { apiKey: keys.openai, cases, questions, done };
  for (let rep = 1; rep <= reps; rep++) {
    await runRep(plan, rep);
    const now = spentSoFar(facts);
    if (now.model + now.fetches * FIRECRAWL_PER_PAGE > budget) {
      console.log(`actual spend passes $${String(budget)}: stopping.`);
      return;
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
