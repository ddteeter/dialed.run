import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import {
  BOOLEAN_FIELDS,
  CHOICE_FIELDS,
  CHOICE_KEYS,
  type ChoiceKey,
  type EvalAnswer,
  FIELD_GUIDE,
  perField,
} from "./contract";
import {
  type ArmAnswer,
  CallFailure,
  jsonOf,
  parsedAs,
  postJson,
  type Signal,
} from "./record";
import { userMessage } from "./structured";

/**
 * Arm 4: Cloudflare's Clairic (`@cf/cloudflare/clairic`, in preview), one
 * call for every field, over the Workers AI REST API.
 *
 * **The credential is Wrangler's own login**, read at run time from
 * `wrangler auth token --json` and held in memory only — never written to
 * a file, a log or the report. The account id comes from `wrangler whoami`.
 * Production would need an AI binding instead, which is the owner's call.
 *
 * **Enum fields take `enum`, not `options`.** The issue's access note said
 * `options`; the API refuses it (`422 ... unknown options ['options']`,
 * measured 2026-12-01) and the published `schema-input.json` names `enum`.
 * Each list is the contract's own.
 *
 * `knowledge` is left at its default (false), so a text answer must come
 * from the page.
 */

const WORKTREE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const WRANGLER = path.join(WORKTREE, "node_modules", ".bin", "wrangler");

export interface CloudflareAccess {
  accountId: string;
  token: string;
}

const tokenSchema = z.object({ token: z.string().min(1) });
const accountSchema = z.object({ id: z.string() });
const whoamiSchema = z.object({ accounts: z.array(accountSchema).min(1) });

function wranglerJson(args: readonly string[]): unknown {
  const out = execFileSync(WRANGLER, [...args, "--json"], {
    cwd: WORKTREE,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const parsed: unknown = JSON.parse(out);
  return parsed;
}

function cloudflareAccess(): CloudflareAccess {
  const { token } = tokenSchema.parse(wranglerJson(["auth", "token"]));
  const { accounts } = whoamiSchema.parse(wranglerJson(["whoami"]));
  const [account] = accounts;
  if (account === undefined) throw new Error("wrangler: no account");
  return { accountId: account.id, token };
}

/**
 * Wrangler's OAuth token is short-lived: the first full run got
 * `401 Authentication error` on every call after about an hour. So the
 * runner refreshes it between pages, outside any timed call, and the arms
 * read whichever is current.
 */
const REFRESH_MS = 10 * 60_000;
const held: { access?: CloudflareAccess; at: number } = { at: 0 };

export function refreshCloudflareAccess(): void {
  if (held.access !== undefined && Date.now() - held.at < REFRESH_MS) return;
  held.access = cloudflareAccess();
  held.at = Date.now();
}

export function currentCloudflareAccess(): CloudflareAccess {
  refreshCloudflareAccess();
  if (held.access === undefined) throw new Error("no Cloudflare access");
  return held.access;
}

export function workersAiUrl(access: CloudflareAccess, model: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${access.accountId}/ai/run/${model}`;
}

/**
One call to a Cloudflare decision or extraction model (`@cf/cloudflare/<model>`), its JSON reply unparsed.
*/
export async function runWorkersAi(
  access: CloudflareAccess,
  model: string,
  url: string,
  pageText: string,
  ask: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const text = await postJson(
    workersAiUrl(access, `@cf/cloudflare/${model}`),
    access.token,
    { model, state: userMessage(url, pageText), ...ask },
  );
  return jsonOf(text);
}

/**
The instruction for a field that describes what the product is.
*/
const JUDGED = " Judge it from the page's own description of the product.";

/**
The weight and fabric guides are about what the page states, not what the product is.
*/
function choiceField(field: ChoiceKey): unknown {
  const judged = field === "weight" || field === "fabric" ? "" : JUDGED;
  return {
    type: "enum",
    enum: CHOICE_FIELDS[field],
    instructions: `${FIELD_GUIDE[field]}${judged}`,
  };
}

const COMPOSITION_FIELDS = {
  compositionVerbatim: {
    type: "text",
    instructions:
      "The fibre composition exactly as the page prints it, copied character for character.",
  },
  compositionParts: {
    type: "list",
    instructions:
      "The fibre composition, one item per fibre: the garment part it belongs to (if the page names one), the fibre, and its percentage. A fabric's trade name is not a fibre.",
    items: {
      type: "object",
      properties: {
        part: { type: "text" },
        material: { type: "text" },
        pct: { type: "number" },
      },
    },
  },
};

function fields(): Record<string, unknown> {
  const choices = CHOICE_KEYS.map((field): [string, unknown] => [
    field,
    choiceField(field),
  ]);
  const booleans = BOOLEAN_FIELDS.map((field): [string, unknown] => [
    field,
    { type: "boolean", instructions: FIELD_GUIDE[field] },
  ]);
  return {
    name: { type: "text", instructions: FIELD_GUIDE.name },
    brand: { type: "text", instructions: FIELD_GUIDE.brand },
    ...Object.fromEntries([...choices, ...booleans]),
    ...COMPOSITION_FIELDS,
  };
}

const FIELDS = fields();

const spanSchema = z.tuple([z.number(), z.number()]);
const answerSchema = z.looseObject({
  value: z.unknown(),
  confidence: z.number().nullish(),
  p_null: z.number().nullish(),
  span: spanSchema.nullish(),
});
type ClairicAnswer = z.infer<typeof answerSchema>;

const usageSchema = z.object({
  input_tokens: z.number(),
  output_tokens: z.number(),
  passes: z.number().nullish(),
});
const answersSchema = z.record(z.string(), answerSchema);
const responseSchema = z.object({
  success: z.boolean(),
  result: z.object({
    answers: answersSchema,
    truncated: z.boolean().nullish(),
    usage: usageSchema,
  }),
});

const partSchema = z.object({
  part: z.string().nullish(),
  material: z.string().min(1),
  pct: z.number().nullish(),
});

export async function askClairic(
  access: CloudflareAccess,
  url: string,
  pageText: string,
): Promise<ArmAnswer> {
  const response = parsedAs(
    responseSchema,
    await runWorkersAi(access, "clairic", url, pageText, { fields: FIELDS }),
  );
  if (!response.success) throw new CallFailure("unreadable", "success: false");
  const { answers, usage, truncated } = response.result;
  const answer = answerOf(answers);
  const signals: ArmAnswer["signals"] = perField((field) =>
    signalOf(answers[field === "composition" ? "compositionVerbatim" : field]),
  );
  return {
    answer,
    signals,
    usage: [
      {
        meter: "clairic",
        input: usage.input_tokens,
        cachedInput: 0,
        output: usage.output_tokens,
        reasoning: 0,
      },
    ],
    detail: `passes ${String(usage.passes ?? "?")}${truncated === true ? ", truncated" : ""}`,
  };
}

function textOf(answer: ClairicAnswer | undefined): string | undefined {
  const value = answer?.value;
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function choiceOf(
  answer: ClairicAnswer | undefined,
  field: ChoiceKey,
): string | undefined {
  const value = textOf(answer);
  const allowed: readonly string[] = CHOICE_FIELDS[field];
  return value !== undefined && allowed.includes(value) ? value : undefined;
}

function flagOf(answer: ClairicAnswer | undefined): boolean | undefined {
  const value = answer?.value;
  return typeof value === "boolean" ? value : undefined;
}

/**
The list's items that parse as parts, each with nulls read as absent.
*/
function partsOf(
  answer: ClairicAnswer | undefined,
): EvalAnswer["compositionParts"] {
  const list = answer?.value;
  if (!Array.isArray(list)) return undefined;
  const parts: NonNullable<EvalAnswer["compositionParts"]> = [];
  for (const item of list) {
    const parsed = partSchema.safeParse(item);
    if (!parsed.success) continue;
    parts.push({
      material: parsed.data.material,
      ...(typeof parsed.data.part === "string" && { part: parsed.data.part }),
      ...(typeof parsed.data.pct === "number" && { pct: parsed.data.pct }),
    });
  }
  return parts.length === 0 ? undefined : parts;
}

function answerOf(answers: Record<string, ClairicAnswer>): EvalAnswer {
  return {
    name: textOf(answers.name),
    brand: textOf(answers.brand),
    category: choiceOf(answers.category, "category"),
    type: choiceOf(answers.type, "type"),
    layer: choiceOf(answers.layer, "layer"),
    weight: choiceOf(answers.weight, "weight"),
    fabric: choiceOf(answers.fabric, "fabric"),
    windResistant: flagOf(answers.windResistant),
    waterResistant: flagOf(answers.waterResistant),
    compositionVerbatim: textOf(answers.compositionVerbatim),
    compositionParts: partsOf(answers.compositionParts),
  };
}

function signalOf(answer: ClairicAnswer | undefined): Signal | undefined {
  if (answer === undefined) return undefined;
  return {
    ...(typeof answer.confidence === "number" && {
      confidence: answer.confidence,
    }),
    ...(typeof answer.p_null === "number" && { pNull: answer.p_null }),
    ...(Array.isArray(answer.span) && { span: answer.span }),
  };
}
