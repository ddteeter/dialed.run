/**
 * A request to remove an intimate image shared without consent (design
 * 136, decision D-117): the TAKE IT DOWN Act's path for someone who may
 * have no account. The form, the words and the reading of a pasted link,
 * shared by `/takedown` and the server, so neither restates the other.
 *
 * The Act's valid request has four parts, and the form asks for each: a
 * signature (the typed full name), where the image is (`location`), a
 * statement of good faith that it was shared without consent (`isAttested`),
 * and a way to reach the person asking (`email`). Placeholder words
 * throughout (design deltas item 58).
 */
import { z } from "zod";

import { ulidSchema } from "../ids";
import { textUpTo } from "../sized";
import { withoutHiddenControls } from "./common";
import { EMAIL_MAX_LENGTH, usernameSchema } from "./garments";

export const SIGNATURE_MAX = 120;
export const LOCATION_MAX = 2000;
export const DESCRIPTION_MAX = 1000;

/**
The words, one sentence each, naming the fix (§Forms & failure).
*/
export const TAKEDOWN_COPY = {
  email: "Enter an email address we can reach you at.",
  emailShape: "Enter an email address, like name@example.com.",
  signature: "Type your full name as your signature.",
  signatureLong: `Keep your name under ${String(SIGNATURE_MAX)} characters.`,
  location: "Paste the link to the image, or say where it is.",
  locationLong: `Keep this under ${String(LOCATION_MAX)} characters.`,
  descriptionLong: `Keep this under ${String(DESCRIPTION_MAX)} characters.`,
  attest: "Confirm the statement to send the request.",
} as const;

export function takedownRequestSchema() {
  return z.object({
    email: z
      .string()
      .min(1, TAKEDOWN_COPY.email)
      // The longest address a mail path carries; past it the pattern never
      // runs, since a pipe stops at an issue on its left.
      .max(EMAIL_MAX_LENGTH, TAKEDOWN_COPY.emailShape)
      .pipe(z.email(TAKEDOWN_COPY.emailShape).max(EMAIL_MAX_LENGTH)),
    signature: z
      .string()
      .overwrite(withoutHiddenControls)
      .trim()
      .min(1, TAKEDOWN_COPY.signature)
      .max(SIGNATURE_MAX, TAKEDOWN_COPY.signatureLong),
    location: z
      .string()
      .trim()
      .min(1, TAKEDOWN_COPY.location)
      .max(LOCATION_MAX, TAKEDOWN_COPY.locationLong),
    description: z.string().max(DESCRIPTION_MAX, TAKEDOWN_COPY.descriptionLong),
    // Round 37 #59g: who posted it, when the requester knows. A handle's
    // shape, with its "@" and case forgiven; one nobody holds is kept as
    // written, since the requester may have it slightly wrong. Absent when
    // the field is left empty; the form sends nothing then.
    posterUsername: usernameSchema().optional(),
    isAttested: z.literal(true, TAKEDOWN_COPY.attest),
    idempotencyKey: ulidSchema,
  });
}

/**
The reason a block-and-decline records; no email carries it, and no decline typed by a person may say it.
*/
export const BLOCKED_REASON = "Blocked as abuse";

/**
 * The notice a removal request's Take it down records on its audit row
 * (`moderation_actions.reason`, after the reason's words), which is how a
 * Decline of the same request finds that its subject was taken down.
 */
export function removalRequestNotice(requestId: string): string {
  return `removal request ${requestId}`;
}

export type TakedownRequestValues = z.infer<
  ReturnType<typeof takedownRequestSchema>
>;

/**
 * What a pasted link points at, when it is one of ours: a shared kit
 * (`/feed/entry/{id}`), a public one (`/kit/{id}`, round 41 #86c — its
 * Report this kit link fills this in) or one of a kit's photos
 * (`/feed/photo/entries/{runner}/{entry}/{photo}`). `entryId` is the kit
 * either way, where Review opens it. Any host is read, because the same
 * path on a preview deployment or a copied `www.` link is still ours;
 * anything else — another site, a description in words — is `undefined`,
 * and the operator finds it by hand.
 */
export type TakedownSubject = Readonly<{
  subjectType: "entry" | "photo";
  subjectId: string;
  entryId: string;
}>;

/**
 * The subject a request's Take it down records its takedown against:
 * the one filing stored on the row, or, for a row that stored none, the
 * one its link resolves to now. Read from the row first, so it still
 * names a subject whose own row the takedown has since removed.
 */
export function takedownSubjectNamed(
  filed: Readonly<{
    subjectType: "entry" | "photo" | null;
    subjectId: string | null;
  }>,
  resolved: Pick<TakedownSubject, "subjectType" | "subjectId"> | undefined,
): Pick<TakedownSubject, "subjectType" | "subjectId"> | undefined {
  return filed.subjectType === null || filed.subjectId === null
    ? resolved
    : { subjectType: filed.subjectType, subjectId: filed.subjectId };
}

const ENTRY_PATH = /^\/(?:feed\/entry|kit)\/([^/]+)\/?$/u;
const PHOTO_PATH = /^\/feed\/photo\/entries\/[^/]+\/([^/]+)\/([^/]+)$/u;

/**
 * A path's match, read as the ids it must hold: the whole match, then each
 * group a ULID. A match is an array, so the tuple is the parse — and a
 * missed match (`null`) or a group that is not an id fails it the same way.
 * So does a path longer than any of ours, whatever its ids.
 */
const OWN_PATH_MAX = 256;
const entryMatch = z.tuple([textUpTo(OWN_PATH_MAX), ulidSchema]);
const photoMatch = z.tuple([textUpTo(OWN_PATH_MAX), ulidSchema, ulidSchema]);

export function takedownSubjectOf(
  location: string,
): TakedownSubject | undefined {
  return URL.canParse(location)
    ? subjectAt(new URL(location).pathname)
    : undefined;
}

function subjectAt(path: string): TakedownSubject | undefined {
  const entry = entryMatch.safeParse(ENTRY_PATH.exec(path));
  if (entry.success) {
    const [, entryId] = entry.data;
    return { subjectType: "entry", subjectId: entryId, entryId };
  }
  const photo = photoMatch.safeParse(PHOTO_PATH.exec(path));
  if (!photo.success) return undefined;
  const [, entryId, photoId] = photo.data;
  return { subjectType: "photo", subjectId: photoId, entryId };
}

/**
 * What `/takedown` can be handed in its URL: the link to fill in, as a
 * public kit's Report this kit does (round 41 #86c). A value too long to
 * be a link, or not a string, is dropped rather than an error — the form
 * is then simply empty.
 */
export const takedownSearchSchema = z.object({
  location: z.string().max(LOCATION_MAX).optional().catch(undefined),
});
