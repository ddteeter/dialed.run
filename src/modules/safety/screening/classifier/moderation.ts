/**
 * The moderation classifier's wire format and its threshold rule.
 *
 * **Everything here is pure**, and that is the point: it reads no bindings,
 * so the eval script on a laptop and the Worker in production run the same
 * code rather than two copies that drift. The earlier draft of this lane
 * had the eval carrying "a deliberate near-copy" of the request and the
 * parse — which the duplication gate would have caught, and which would
 * have meant a threshold measured against one implementation and enforced
 * by another.
 *
 * The key is an argument for the same reason. `./openai.ts` reads it from
 * `env`; the eval reads it from `.dev.vars`. Neither fact belongs here.
 */
import { z } from "zod";

import { readCappedText } from "../../../../lib/read-capped";
import { listUpTo } from "../../../../lib/sized";

/**
 * Only the categories that accept image input.
 *
 * The other five — `harassment`, `harassment/threatening`, `hate`,
 * `illicit`, and `sexual/minors` — are **text-only**, so an image scores 0
 * on them by construction. Reporting those zeros would imply a coverage
 * this does not have.
 *
 * **`sexual/minors` being text-only is the important absence.** Images of
 * minors are not covered by this model at all. That is Cloudflare's CSAM
 * scanning tool, configured in the dashboard (packet §"Explicitly
 * configured outside this lane"), and the two are complements rather than
 * alternatives. Nothing in this module should ever be described as
 * covering it.
 */
export const imageCategories = [
  "sexual",
  "violence",
  "violence/graphic",
  "self-harm",
  "self-harm/intent",
  "self-harm/instructions",
] as const;

export type ImageCategory = (typeof imageCategories)[number];
export type CategoryScores = Record<ImageCategory, number>;

/**
 * The most a score is read as. The model's scores run from 0 to 1, and
 * this is far past that on purpose: a score over 1 is over every
 * threshold, so the photo is held for a person, where a refused answer
 * would leave it waiting on a read that fails the same way next time.
 */
export const SCORE_MAX = 1000;

const scoreSchema = z.number().gte(0).lte(SCORE_MAX);

const categoryScoresSchema = z.record(z.enum(imageCategories), scoreSchema);

/**
 * The most the answer may weigh. One image's answer is under two
 * kilobytes; past this it is not one, and is read no further.
 */
export const ANSWER_MAX_BYTES = 65_536;

/**
The most results read. One image is sent, so one result answers it.
*/
export const RESULTS_MAX = 16;

export const MODERATION_MODEL = "omni-moderation-latest";

/**
 * Per-category thresholds are config, not source (`../thresholds`): a
 * photo scoring at or over its category's is held. Per-category rather
 * than one number, because the model's own `flagged` boolean bundles
 * categories whose base rates on running photos are nothing alike, and
 * its documented failure mode is over-sensitivity, with revealing swimwear
 * and underwear inside `sexual`, which is ordinary running kit.
 */

/**
 * The floor of the middle band: high enough to be worth a person's eye,
 * too low to hide a runner's photo over.
 *
 * **Why a band at all** (owner's call on PR #73). Two thresholds and one
 * gap between them: under the floor is published and nobody is troubled,
 * over the hold score is hidden and queued, and in between the photo
 * *stays visible* and a reviewer looks at it anyway. The middle band buys
 * calibration without charging a runner for our uncertainty. A reviewer
 * agreeing or disagreeing with a borderline score is exactly the signal
 * `npm run eval:photos` cannot produce, because the eval only ever sees
 * photos we chose.
 *
 * Half of each category's hold score, uniformly, derived rather than
 * configured so the two cannot drift into an order that makes no sense (a
 * floor above its own threshold would put every flagged photo in the
 * review band and hide nothing); `test/safety/moderation.test.ts` pins
 * that ordering.
 */
export function reviewFloorsOf(holds: CategoryScores): CategoryScores {
  return {
    sexual: holds.sexual / 2,
    violence: holds.violence / 2,
    "violence/graphic": holds["violence/graphic"] / 2,
    "self-harm": holds["self-harm"] / 2,
    "self-harm/intent": holds["self-harm/intent"] / 2,
    "self-harm/instructions": holds["self-harm/instructions"] / 2,
  };
}

/**
 * The answer, as far as the decision reads it. Built where it is parsed,
 * so none of it runs when the module loads.
 */
function moderationResponseSchema() {
  const score = scoreSchema.optional();
  // The image categories only, each optional here and required by
  // `scoresFrom`, which names any that are missing. Every other key the
  // answer scores is ignored, unread.
  const scores = z.object({
    sexual: score,
    violence: score,
    "violence/graphic": score,
    "self-harm": score,
    "self-harm/intent": score,
    "self-harm/instructions": score,
  } satisfies Record<ImageCategory, z.ZodType>);
  const result = z.object({ flagged: z.boolean(), category_scores: scores });
  // No `.min(1)`: the guard in `classifyImage` already refuses an empty
  // list, and it has to — `.min(1)` narrows nothing at the type level, so
  // the element still needs checking. Two rules for one fact meant
  // neither could be tested, because zod rejected the empty list before
  // the guard could see it.
  return z.object({ results: listUpTo(result, RESULTS_MAX) });
}

export interface ModerationResult {
  /**
  The model's own boolean. Recorded, never acted on — see `decide`.
  */
  flagged: boolean;
  scores: CategoryScores;
}

/**
 * Whether any category crossed its own threshold.
 *
 * **Not `result.flagged`.** That boolean is the model's policy, tuned for a
 * general-purpose chat product, and the packet's whole worry is that it
 * disagrees with ours about a sports bra. The scores are what we tune; the
 * boolean is stored beside them so the eval can report what trusting it
 * would have cost.
 */
export type ScreenDecision = "pass" | "review" | "flag";

export function decide(
  scores: CategoryScores,
  holds: CategoryScores,
): ScreenDecision {
  const isCrossed = imageCategories.some(
    (category) => scores[category] >= holds[category],
  );
  if (isCrossed) return "flag";
  // The middle band. Checked only after the block test, so a score over
  // its threshold is never merely "reviewed" — `flag` is the stronger
  // answer and wins wherever both are true.
  const floors = reviewFloorsOf(holds);
  const isBorderline = imageCategories.some(
    (category) => scores[category] >= floors[category],
  );
  return isBorderline ? "review" : "pass";
}

/**
 * Classifies one image. Throws on a non-2xx or an unparseable body; the
 * caller decides what a failure means (law 5 — here it means the photo
 * stays `pending`, so its owner sees it and nobody else does).
 *
 * The image goes as a base64 data URL rather than a link. In production the
 * photos are R2 objects behind an authenticated route, so a URL OpenAI
 * could fetch is not a thing this app has. Our upload cap is 10 MB and
 * theirs is 20 MB, so base64's ~33% inflation still fits.
 */
export async function classifyImage(params: {
  bytes: Uint8Array;
  contentType: string;
  apiKey: string;
}): Promise<ModerationResult> {
  const response = await fetch("https://api.openai.com/v1/moderations", {
    method: "POST",
    headers: {
      authorization: `Bearer ${params.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODERATION_MODEL,
      input: [
        {
          type: "image_url",
          image_url: {
            url: `data:${params.contentType};base64,${base64Of(params.bytes)}`,
          },
        },
      ],
    }),
    // Law 4: every outbound fetch gets a timeout and a zod parse. A slow
    // upstream must never wedge a request or a cron sweep.
    signal: AbortSignal.timeout(10_000),
  });

  const parsed = moderationResponseSchema().parse(
    await moderationAnswer(response, ANSWER_MAX_BYTES),
  );
  const [result] = parsed.results;
  if (!result) throw new ModerationError("moderation returned no results");

  return {
    flagged: result.flagged,
    scores: scoresFrom(result.category_scores),
  };
}

export class ModerationError extends Error {}

/**
 * An answer shaped as this repo no longer reads it: a category the
 * provider stopped scoring. An outage passes on its own and this does
 * not, so it is the one refusal screening reports (law 6).
 */
export class ModerationShapeError extends ModerationError {}

/**
 * What the moderation endpoint answered, as JSON still to be parsed. An
 * error status is refused by its number, and the body is read no further
 * than `limit` bytes: each caller knows how much its own answer weighs.
 */
export async function moderationAnswer(
  response: Response,
  limit: number,
): Promise<unknown> {
  if (!response.ok) {
    throw new ModerationError(`moderation ${String(response.status)}`);
  }
  const answer = await readCappedText(
    response,
    limit,
    (detail) => new ModerationError(`moderation answer ${detail}`),
  );
  return JSON.parse(answer);
}

/**
 * The image-capable categories, each as the answer scored it.
 *
 * An answer that leaves any of them out is refused, and the photo stays
 * pending for the next sweep: a category nobody scored is not a score. A
 * provider that changed its shape holds new photos as an outage does, but
 * unlike an outage it is reported, on every photo it holds
 * (`ModerationShapeError`). It names only the missing categories, never
 * the answer (law 7).
 */
function scoresFrom(
  raw: Readonly<Partial<Record<ImageCategory, number | undefined>>>,
): CategoryScores {
  const missing = imageCategories.filter(
    (category) => raw[category] === undefined,
  );
  if (missing.length > 0) {
    throw new ModerationShapeError(
      `moderation answer lacks: ${missing.join(", ")}`,
    );
  }
  const entries = imageCategories.map(
    (category) => [category, raw[category]] as const,
  );
  return categoryScoresSchema.parse(Object.fromEntries(entries));
}

/**
 * Base64 without Node's Buffer, because this runs in workerd too.
 *
 * Chunked: spreading a multi-megabyte array into one `String.fromCodePoint`
 * call overflows the stack, and our cap is 10 MB.
 */
function base64Of(bytes: Uint8Array): string {
  const CHUNK = 0x80_00;
  // Counted rather than walked with a `<` on the byte length: `<` and
  // `<=` there produce the same string, because the extra pass takes an
  // empty subarray, so the comparison was a mutant no input could
  // distinguish. A chunk count has no such slack — one too few truncates
  // the photo and one too many appends nothing.
  const chunks = Array.from(
    { length: Math.ceil(bytes.length / CHUNK) },
    (_, index) =>
      String.fromCodePoint(
        ...bytes.subarray(index * CHUNK, (index + 1) * CHUNK),
      ),
  );
  return btoa(chunks.join(""));
}
