/**
 * Messages on the dialed-imports queue (and its DLQ). Queue bodies are a
 * trust boundary: consumers parse with these schemas, never cast.
 */
import { z } from "zod";

import { newUlid, rowIdSchema } from "../../lib/ids";
import { LAST_SECOND, textUpTo } from "../../lib/sized";

/**
Every job on this queue is `{ type: <literal>, ...its own fields }` wrapped
the same way for `discriminatedUnion` to dispatch on. That wrapping is the
one thing every variant shares and should keep sharing (law 9: a new
variant is additive, never a reshape of an old one) — each variant's own
fields stay written out at its own call site, with its own comment.
*/
function jobSchema<Type extends string, Shape extends z.ZodRawShape>(
  type: Type,
  shape: Shape,
) {
  return z.object({ type: z.literal(type), ...shape });
}

/**
 * The longest a provider's id is as text: `String()` of any number is at
 * most 24 characters, so every id an earlier deploy put in a message
 * reads (law 9). An aspect is one of Strava's three words.
 */
const PROVIDER_ID_TEXT_MAX = 32;
const ASPECT_TYPE_MAX = 16;

/**
 * Strava reminder (D-33): carries the recipient and a dedupe subject only —
 * never distance, pace, time, or any other activity attribute. Carries the
 * *athlete* id, not a userId: the webhook enqueues before it knows which
 * user this is, so that the HTTP response does not wait on a database
 * round trip. Resolving athlete -> user is the consumer's job, and so is
 * the dedupe. Named, because a Gave up row reads one back (R-119).
 */
const reminderJobSchema = jobSchema("strava_reminder", {
  athleteId: textUpTo(PROVIDER_ID_TEXT_MAX).min(1),
  objectId: textUpTo(PROVIDER_ID_TEXT_MAX).min(1),
  aspectType: textUpTo(ASPECT_TYPE_MAX).min(1),
  eventTime: z.number().int().lte(LAST_SECOND),
});

/**
Each variant is one `jobSchema(...)` call in this array, with its reason
beside it. The only thing that differs between variants is the literal and
its fields, and the array says exactly that.
*/
export const importsQueueMessageSchema = z.discriminatedUnion("type", [
  // A run file uploaded through the import flow (102 §4). `claimId` names
  // this message among the several that can carry one import (the upload's,
  // the daily sweep's, the Desk's Retry): the consumer writes it to the row
  // it claims, and a redelivery takes back only a row that carries its own
  // (#841). Optional (law 9): a message sent before messages carried one
  // still parses, and its claim is the absence of one.
  jobSchema("import", {
    importId: rowIdSchema,
    claimId: rowIdSchema.optional(),
  }),

  // Strava reminder (D-33): see `reminderJobSchema` above.
  reminderJobSchema,

  // Revoking a Strava grant after the user has already been disconnected
  // locally. Carries only the outbox row id: the token lives in
  // `strava_revocations`, written in the same batch as the disconnect, so
  // the message is a pointer to durable state rather than the secret
  // itself.
  //
  // That also means a lost or duplicated message costs nothing — the row
  // is the source of truth, the consumer deletes it on success, and the
  // digest re-dispatches anything still sitting there.
  jobSchema("strava_revoke", {
    revocationId: rowIdSchema,
  }),

  // A runner revoked dialed.run on Strava's side (STR-3). Like the
  // reminder, it carries the athlete id rather than a user id, so the
  // webhook answers without a database round trip; the event time keys
  // the S1 row, so a redelivery writes nothing twice. Added as a new
  // variant (law 9) — no existing message changed shape.
  jobSchema("strava_deauthorize", {
    athleteId: textUpTo(PROVIDER_ID_TEXT_MAX).min(1),
    eventTime: z.number().int().lte(LAST_SECOND),
  }),
]);

/**
Every variant's exported type is derived from the union rather than
restated per call site (CLAUDE.md, "derive, don't mirror") — the union
built above is already the one place each shape is written down.
*/
type ImportsQueueMessage = z.infer<typeof importsQueueMessageSchema>;
export type ImportJob = Extract<ImportsQueueMessage, { type: "import" }>;
export type ReminderJob = Extract<
  ImportsQueueMessage,
  { type: "strava_reminder" }
>;
export type RevokeJob = Extract<ImportsQueueMessage, { type: "strava_revoke" }>;
export type DeauthorizeJob = Extract<
  ImportsQueueMessage,
  { type: "strava_deauthorize" }
>;

/**
 * The `import` message for one send. Every sender builds its message here,
 * so each send carries a `claimId` of its own: two messages for one import
 * are two claimants, and a redelivery of either is the same one. Typed
 * with the claim present, which only a message sent before claims lacks.
 */
export function importJob(
  importId: string,
): ImportJob & { readonly claimId: string } {
  return { type: "import", importId, claimId: newUlid() };
}

/**
 * A dead-lettered reminder's key on the Desk's Gave up (R-119): the job's
 * fields, as a query string, in a fixed order so the same job is always
 * the same key. A reminder that never landed has no row anywhere else to
 * point at, so the job is both the row's identity and what its Retry
 * sends. A query string rather than JSON because reading one back cannot
 * throw.
 */
export function reminderSubject(job: ReminderJob): string {
  return new URLSearchParams({
    athleteId: job.athleteId,
    objectId: job.objectId,
    aspectType: job.aspectType,
    eventTime: String(job.eventTime),
  }).toString();
}

/**
 * What every reminder subject for one athlete starts with (R-142): the
 * first field `reminderSubject` writes, and the separator after it, so
 * athlete 12's prefix is not athlete 123's. Built by the same encoder as
 * the subject, never restated.
 */
export function reminderSubjectPrefix(athleteId: string): string {
  return `${new URLSearchParams({ athleteId }).toString()}&`;
}

/**
 * The reminder a Gave up row keys, read back through the queue's own
 * schema — the row is stored data, parsed, never trusted — or nothing for
 * a key that is not one.
 */
export function reminderFromSubject(subject: string): ReminderJob | undefined {
  const fields = new URLSearchParams(subject);
  return reminderJobSchema.safeParse({
    type: "strava_reminder",
    athleteId: fields.get("athleteId"),
    objectId: fields.get("objectId"),
    aspectType: fields.get("aspectType"),
    eventTime: Number(fields.get("eventTime")),
  }).data;
}
