/**
 * Every email kind `email.ts`'s discriminated union carries — the table of
 * "name plus fields" itself, kept apart from the schema, the preference map
 * and the sender that read it (`./email`).
 *
 * Split out for the same reason `src/db/schema-*.ts` and
 * `modules/closet/tap-list-data.ts` are (CLAUDE.md, `.fallowrc.jsonc`):
 * `emailKind(name, fields)` is a schema DSL, so a run of these declarations
 * reads as a duplicate of any other run regardless of which kind each
 * actually names. Introducing `emailKind` itself already killed one such
 * finding — its own comment below says so — and this file is the rest of
 * the table it was written for: moving the table out lets `.fallowrc.jsonc`
 * ignore it without also blinding itself to `email.ts`'s real behaviour
 * (`preferenceFor`, the recipient and payload schemas).
 *
 * Each kind is a function that builds its schema, called on every parse
 * and never cached (design 283): built at module scope, every mutant here
 * was static and re-ran every test file that reaches this one.
 */
import { z } from "zod";

import { rowIdSchema } from "../ids";
import { COUNT_MAX, LAST_SECOND, textUpTo } from "../sized";

import {
  API_TOKEN_NAME_MAX,
  API_TOKENS_HELD_MAX,
  apiTokenScopes,
} from "./api-tokens";
import { communityRuleSchema } from "./community-rules";
import { exportTokenSchema } from "./data-export";
import { EMAIL_MAX_LENGTH } from "./garments";

/**
A recipient's address, no longer than any mail path carries.
*/
export function address() {
  return z.email().max(EMAIL_MAX_LENGTH);
}

/**
 * The most each kind of field holds, every one past what a writer makes:
 * a link, the words written out for a reader (a day, a time, a handle, a
 * code), a reason an operator typed with the notice it answers, and a
 * token.
 */
const LINK_MAX = 4096;
const WRITTEN_MAX = 64;
const REASON_MAX = 2000;
const TOKEN_MAX = 128;

function link() {
  return textUpTo(LINK_MAX).check(z.url({ protocol: /^https?$/u }));
}

/**
Words written out for the reader: a day, a time, a handle, a code.
*/
function written() {
  return textUpTo(WRITTEN_MAX).min(1);
}

/**
The reason a notice quotes, as an operator gave it.
*/
function reason() {
  return textUpTo(REASON_MAX).min(1);
}

/**
A count of at least `least`.
*/
function count(least: number) {
  return z.int().min(least).lte(COUNT_MAX);
}

/**
An instant in epoch seconds, no later than a `Date` holds.
*/
function instant() {
  return z.int().min(0).lte(LAST_SECOND);
}

/**
 * One email kind: the literal that names it, plus whatever it carries.
 * Every variant below is this shape and nothing else — factored out because
 * `z.object({ kind: z.literal(k), ...fields })` repeated at every variant is
 * the DSL boilerplate `dupes` finds, not a design each kind actually shares.
 * `Kind` is inferred from the literal passed in, so `emailTemplateSchema`'s
 * discriminated union still narrows on it exactly as if it had been written
 * out by hand.
 */
function emailKind<Kind extends string, Fields extends z.core.$ZodShape>(
  kind: Kind,
  fields: Fields,
) {
  return z.object({ kind: z.literal(kind), ...fields });
}

/**
 * Round 26 #11's "Email verify": the link that confirms the address. Sent
 * now, never through the outbox — it carries a live token.
 */
export function verifyEmail() {
  return emailKind("verify_email", { url: link() });
}

/**
 * Round 26 #11's "Email existing account": what a sign-up for a
 * registered address sends instead, so the page can say the same thing
 * whoever typed it.
 */
export function existingAccount() {
  return emailKind("existing_account", {});
}

/**
ACC-4: the link that sets a new password. Sent now, like `verify_email`.
*/
/**
 * A token the reset email names as still working (design 346; Round 70
 * #411.8): a reset revokes none. The day it was last used is said on the
 * runner's clock, "Oct 2"; none for one never used.
 */
function stillWorkingToken() {
  const name = z.string().min(1).max(API_TOKEN_NAME_MAX);
  return z.strictObject({
    tokenId: z.string().min(1).max(26),
    name,
    scope: z.enum(apiTokenScopes),
    usedOn: z.string().min(1).max(20).optional(),
  });
}

export function resetPassword() {
  const tokens = z.array(stillWorkingToken()).max(API_TOKENS_HELD_MAX);
  return emailKind("reset_password", {
    url: link(),
    tokens: tokens.optional(),
  });
}

/**
 * ACC-8: the link that moves the account to a new address, sent to that
 * new address — confirming it is how the runner proves they hold it.
 * Sent now, like `verify_email`, never through the outbox (SA-L18).
 */
export function emailChange() {
  return emailKind("email_change", {
    url: link(),
    newEmail: address(),
  });
}

/**
 * An access request's confirm link (owner, 2026-11-21), sent to the
 * address the ask named: the request counts only once it is confirmed. Sent
 * now, never through the outbox, as `verify_email` is: it carries a live
 * token.
 */
export function accessConfirm() {
  return emailKind("access_confirm", { url: link() });
}

/**
 * ACC-8: the notice to the old address once the change is done, so a
 * change the runner did not make is seen by the one inbox that can say
 * so. Secondary to the change, so it rides the outbox.
 */
export function emailChanged() {
  return emailKind("email_changed", { newEmail: address() });
}

/**
 * Round 26 #19: the Strava run reminder — the one optional email. What
 * the sender knows is when the run landed, already in the runner's own
 * time ("6:58 AM"), and how many runs the one-a-day email is counting.
 */
export function runReminder() {
  return emailKind("run_reminder", {
    landedAt: written(),
    runs: count(1),
  });
}

/**
 * What a copyright takedown's author is told came after it (round 28 #8):
 * the clause the bell row, the band and the email share, written once.
 */
export const COPYRIGHT_NOTICE_CLAUSE = "after a copyright notice";

/**
 * What a garment photo's owner is told went (owner, 2026-10-26; R-167):
 * the sentence the bell row and the email both open with, written once.
 */
export const GARMENT_PHOTO_REMOVED =
  "We removed the photo of one of your pieces";

/**
 * Round 27 #15/#20's "Email content removed": a moderator's Remove or a
 * copyright takedown (task 128 · SAF-8), telling the author what went and
 * the reason from the removal list, word for word. Account mail, so always
 * sent. A suspected-CSAM quarantine sends nothing (decision D-70).
 *
 * `cause: "copyright_notice"` marks a copyright takedown (round 28 #8, R-140):
 * the email then says it answered a notice, as the bell row and the band
 * do, and gives no moderator's reason. Optional, and it must stay so
 * (law 9): a row the build before this wrote has no `cause` and is a
 * moderator's Remove as it always was.
 */
export function contentRemoved() {
  return emailKind("content_removed", {
    /**
     * What went: a kit, a kit photo, or a garment's photo (R-167, design
     * 159), whose email says "your closet" where the others say "your run".
     * Widened, never narrowed (law 9).
     */
    subject: z.enum(["entry", "photo", "garment"]),
    reason: reason(),
    cause: z.literal("copyright_notice").optional(),
    /**
     * The rule it broke, from the terms (C8, D-145): absent for a copyright
     * notice, for the Desk's catch-all reason, and on a row owed before it
     * existed (law 9).
     */
    rule: communityRuleSchema.optional(),
    /**
     * The automatic check flagged it before a person decided (C8). Absent
     * is a person's own find, as every row owed before it was.
     */
    flagged: z.boolean().optional(),
    /**
     * The run's day as prose says it, "Sat, Aug 29" (round 40 C3), in the
     * run's own zone, formatted when the debt is owed. Optional, and it must
     * stay so (law 9): a row owed before it existed says "one of your runs".
     */
    runDay: written().optional(),
  });
}

/**
 * Round 27 #15's "Email ban": a moderator closed the account (task 128 ·
 * SAF-4), with the reason the notice quotes. Account mail, so always sent,
 * and no button — there is nothing to log in to.
 */
export function accountClosed() {
  return emailKind("account_closed", {
    reason: reason(),
    /**
     * The rule it broke (C8, D-145). Absent for a closure over suspected
     * CSAM, which names none, and on a row owed before it existed (law 9).
     */
    rule: communityRuleSchema.optional(),
    /**
     * A closure over suspected CSAM (owner, 2026-10-24): the email says only
     * that the account broke the community rules, with no reason and no
     * rule. Optional (law 9); `reason` is still written for the build
     * before this one, which requires it.
     */
    namesNoReason: z.literal(true).optional(),
  });
}

/**
 * D-89 (round 28 #8): an operator reopened a closed account. Account
 * mail, so always sent: a runner told their account was closed is owed
 * being told it is open again. Round 29 #7 names the account by its
 * handle ("We reopened @maya_runs.").
 *
 * `handle` is **optional, and must stay so** (law 9): an outbox row is a
 * wire format between deploys, and a reopen owed by the build before this
 * one carries no handle. A runner closed before they picked one has none
 * either.
 */
export function accountReopened() {
  return emailKind("account_reopened", {
    handle: written().optional(),
    /**
     * False for a runner with no username when it was owed, read from
     * their profile, whose email leaves out "Your username is still
     * yours." (owner, 2026-12-24). Optional (law 9): an email owed before
     * it was carried keeps the line.
     */
    hasUsername: z.literal(false).optional(),
  });
}

/**
 * Round 26 #20's invite (task 126, ACC-5): the code D7's Send invite
 * minted for an access request, and the way in with it filled.
 */
export function invite() {
  return emailKind("invite", { code: written() });
}

/**
 * What a deauthorization tells the runner, in the app (S1's row) and by
 * email — one sentence, here where both can read it. Strava's word for
 * what happened rather than the runner's: the event may be forged.
 */
export const STRAVA_DISCONNECTED_LINE =
  "dialed.run is no longer connected to Strava, so run reminders have stopped.";

/**
 * Round 27 #19's "Email Strava disconnected" (task 127 · STR-3): a
 * deauthorization arrived, the connection is gone, reminders have
 * stopped. It says nothing else — the event may not be the runner's.
 */
export function stravaDisconnected() {
  return emailKind("strava_disconnected", {});
}

/**
 * A read token was made on the account (design 346 §Tokens; D-104): the
 * one notice of it, transactional, owed in the mint's batch. It never
 * carries the token's value: its name as the runner typed it, what it
 * may read, when it was made and the last day it works (the runner's
 * clock, written out), and its id, for "This wasn't me".
 */
export function apiTokenCreated() {
  return emailKind("api_token_created", {
    tokenId: rowIdSchema,
    name: z.string().min(1).max(API_TOKEN_NAME_MAX),
    scope: z.enum(apiTokenScopes),
    createdAt: written(),
    expiresOn: written().optional(),
    /**
     * False for an account with no password, whose foot says to sign out
     * everywhere instead of changing it. Optional (law 9): an email owed
     * before it was carried says the password's.
     */
    hasPassword: z.literal(false).optional(),
  });
}

/**
 * The link that lets an account with no password make one read token
 * (owner, 2026-12-13): it stands in for the password Create asks for.
 * Sent now, never through the outbox: it carries a live secret.
 */
export function apiTokenLink() {
  return emailKind("api_token_link", { url: link() });
}

/**
 * Round 27 #14's "Email delete scheduled" (task 126, ACC-9): the day the
 * account goes ("Sat, Oct 4"), and the way to keep it.
 */
export function deletionScheduled() {
  return emailKind("deletion_scheduled", {
    day: written(),
    /**
     * A closed account's, through the Desk's deletion link (round 64
     * #374.4): no way to keep it, since it can't log in, and a reply
     * instead. Optional (law 9): an older build sends the runner's own.
     */
    closed: z.literal(true).optional(),
    /**
     * False for an account with no password (owner, 2026-12-24), whose
     * foot says to log out everywhere instead of changing it. Optional
     * (law 9): an email owed before it was carried says the password's.
     */
    hasPassword: z.literal(false).optional(),
  });
}

/**
 * Round 64 #374.1: the Desk's link that lets a closed account schedule its
 * own deletion, and the day it stops working. Sent now, never through the
 * outbox: it carries a live token. `handle` is absent for a runner closed
 * before they picked one.
 */
export function deletionLink() {
  return emailKind("deletion_link", {
    url: link(),
    until: written(),
    handle: written().optional(),
  });
}

/**
 * Round 64 #374.2: the Desk closed the account because its runner is
 * under 18, and the day its deletion lands. It names no rule and quotes no
 * reason. `handle` is absent for a runner closed before they picked one.
 */
export function accountClosedAge() {
  return emailKind("account_closed_age", {
    day: written(),
    handle: written().optional(),
  });
}

/**
 * Round 27 #13's "Email export" (task 126, ACC-10; D-79): the ZIP is
 * ready, and the link to it — `/account/export/{token}`. The token rides
 * the outbox because it is not a bearer credential: the link opens only
 * for the export's owner, signed in (the board's "only while you're
 * logged in").
 */
export function exportReady() {
  return emailKind("export_ready", {
    token: exportTokenSchema,
  });
}

/**
 * Design 136 (D-117): an operator's alert that a report hid something as
 * an intimate image shared without consent, and when its removal is due
 * (`dueAt`, epoch seconds, 48 hours on), in round 35 #58d's words.
 * Operator mail, so always sent.
 */
export function removalDue() {
  return emailKind("removal_due", {
    subject: z.enum(["entry", "photo"]),
    dueAt: instant(),
  });
}

/**
 * Design 136 (D-117): an operator's alert that someone asked, through
 * `/takedown`, for an intimate image to come down. `isOurs` says whether
 * the link was one of ours (so Review shows the subject) or the operator
 * must find it. Placeholder words (design deltas item 58).
 */
export function removalRequested() {
  return emailKind("removal_requested", {
    dueAt: instant(),
    isOurs: z.boolean(),
  });
}

/**
 * C6: an operator's reminder that a removal (a `/takedown` request or an
 * intimate-image report) is still undecided 8 hours before its 48 are
 * up. Once per removal per operator. Operator mail, so always sent.
 * Placeholder words (design deltas).
 */
export function removalReminder() {
  return emailKind("removal_reminder", {
    dueAt: instant(),
  });
}

/**
 * C6 for the removal requests not reminded of one by one: those that did
 * not alert one by one (the valve, or past the hour's one-by-one
 * allowance), and those past the firing's number of one-by-one reminders.
 * One per operator per firing of the hourly cron, saying how many
 * reached their 40th hour since the last. Operator mail, so always sent,
 * unless none of the requests it names is still undecided (#1467).
 */
export function removalReminderSummary() {
  return emailKind("removal_reminder_summary", {
    count: count(1),
  });
}

/**
 * What a removal receipt says its request is about: a kit of ours or a
 * photo on one, by the kit's id, or something that is not ours.
 */
function receiptAboutSchema() {
  return z.discriminatedUnion("kind", [
    z.object({
      kind: z.enum(["kit", "photo"]),
      // Built into the receipt's link, so a kit id and nothing around it:
      // 26 of a ULID's characters in a text of at most 26 needs no anchor.
      entryId: textUpTo(26).regex(/[0-9A-HJKMNP-TV-Z]{26}/u),
    }),
    z.object({ kind: z.literal("elsewhere") }),
  ]);
}

/**
 * Design 136: the requester's receipt — what happens next and by when,
 * and whether the image is hidden (round 35 #58e). `confirmToken` is
 * design 137's: every receipt carries the link, which proves the address;
 * a request past the cap also waits for it before it hides anything.
 * Sent to the address they typed; they may have no account. Never shipped
 * before these fields, so `isHidden` is required.
 */
export function removalRequestReceived() {
  return emailKind("removal_request_received", {
    dueAt: instant(),
    isHidden: z.boolean(),
    /**
     * SA-L18: the request the confirm is about. What is owed carries this,
     * never a token: the email handler mints the token when it sends
     * (`mintReceiptConfirmToken`), so no live token rests in the outbox.
     */
    confirmRequestId: rowIdSchema.optional(),
    /**
     * What the email renders the link from. Filled in at send time; a row
     * owed before SA-L18 still carries one, and is read until those drain
     * (law 9).
     */
    confirmToken: textUpTo(TOKEN_MAX).min(1).optional(),
    /**
     * Whether the request waits on the confirm before it hides anything.
     * Absent on a row owed before it was written, where a link meant it
     * waited (law 9).
     */
    waits: z.boolean().optional(),
    /**
     * What the request is about, which the receipt names beside its confirm:
     * a kit of ours or a photo on one, by the kit's id (its link is built
     * when the email is), or something that is not ours. Never the link as
     * typed. Optional as every field added to a wire format is (law 9).
     */
    about: receiptAboutSchema().optional(),
  });
}

/**
 * Design 137: the site-wide valve shut — enough requests hid something in
 * the last hour that new ones hide nothing until it clears. One per
 * operator per hour, whatever trips it. Operator mail, so always sent.
 *
 * R62·349's body names the hour's requests (`count`: every one filed,
 * owner 2026-12-01) and the two limits apart. They are optional and
 * `perHour` is still written, so either build reads the other's rows
 * (law 9).
 */
export function takedownValve() {
  return emailKind("takedown_valve", {
    perHour: count(1),
    count: count(1).optional(),
    hideLimit: count(1).optional(),
    emailLimit: count(1).optional(),
  });
}

/**
 * Design 136: the requester is told the outcome. `reason` is the
 * operator's, for a request that was declined.
 */
export function removalRequestDecided() {
  return emailKind("removal_request_decided", {
    outcome: z.enum(["removed", "declined"]),
    reason: reason().optional(),
  });
}

/**
 * Operator Screens D5, the morning digest (task 125 · OPS-11): the Desk's
 * three numbers, every day, even at zero — so a missing email is a broken
 * pipeline and never a quiet one. `oldestHours` is absent when nothing is
 * waiting.
 */
export function digest() {
  return emailKind("digest", {
    day: written(),
    waiting: count(0),
    oldestHours: count(0).optional(),
    screenerUnfinished: count(0),
    bansThisWeek: count(0),
    // Jobs the system gave up on (R-119): optional, because a digest owed by
    // the deploy before this one sits in the outbox without it (law 9).
    gaveUp: count(0).optional(),
    // Queued jobs the morning's drain could not reach (design 168): optional
    // for the same reason.
    outboxBehind: count(0).optional(),
  });
}
