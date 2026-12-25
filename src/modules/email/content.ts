/**
 * What each email says (round 26 #11 and #19: "THE EMAILS · PLAIN, ONE
 * BUTTON"), as data: a subject, a sentence or two, one button, a foot.
 *
 * Data rather than a component per email because every email is the same
 * layout (`EmailLayout`) with different words, and words are what a test
 * should read — a subject asserted as a string, not found in markup.
 *
 * The drawn emails' words are the board's: "Email verify", "Email
 * existing account" and "Email run reminder". The rest (reset, email
 * change, the changed notice) have no drawing and are placeholders in the
 * same voice, listed under the PR's "Design deltas".
 */
import {
  COMMUNITY_RULES_PATH,
  decidedBy,
  REDRESS_FOOT,
  ruleLine,
  type CommunityRule,
} from "../../lib/contracts/community-rules";
import {
  API_TOKEN_SCOPE_WORDS,
  RECOVERY_WORDS,
  recoveryRowWords,
} from "../../lib/contracts/api-tokens";
import { APPEAL_ADDRESS, CONTACT_ADDRESS } from "../../lib/contracts/contact";
import { outboxBehindSentence } from "../../lib/copy";
import { counted } from "../../lib/counted";
import { clockLabel, longMonthDayLabel } from "../../lib/dates";
import { EXPORT_LINK_DAYS } from "../../lib/contracts/data-export";
import { ACCESS_CONFIRM_HOURS } from "../../lib/contracts/access";
import {
  COPYRIGHT_NOTICE_CLAUSE,
  GARMENT_PHOTO_REMOVED,
} from "../../lib/contracts/email-kinds";
import {
  STRAVA_DISCONNECTED_LINE,
  type EmailKind,
  type EmailTemplate,
} from "../../lib/contracts/email";

export interface EmailLink {
  readonly label: string;
  readonly href: string;
}

/**
 * A list of links under its own heading, after the foot: the reset
 * email's tokens that still work (Round 70 #411.8), each a link to its
 * revoke.
 */
export interface EmailLinkList {
  readonly heading: string;
  readonly lead: string;
  readonly links: readonly EmailLink[];
  readonly after: string;
}

export interface EmailContent {
  readonly subject: string;
  /**
  The body: one or two sentences, above the button.
  */
  readonly body: string;
  /**
   * Facts set out one to a line under the body, each "Label: value": a
   * read token's name, scope and times (Round 70 #411.7).
   */
  readonly lines?: readonly string[] | undefined;
  /**
  Absent only where the board draws none — the ban email.
  */
  readonly button?: EmailLink | undefined;
  /**
   * A quiet line under the button: how long the link works, what to
   * ignore. Absent only where there is nothing true to say: the reopen
   * email to a runner with no username.
   */
  readonly foot?: string | undefined;
  /**
  A list under the foot, for the reset email's tokens.
  */
  readonly list?: EmailLinkList | undefined;
  /**
  Why this runner gets this email, for the optional kind only.
  */
  readonly reason?: string | undefined;
  /**
   * The footer's links, after "dialed.run". Every email ends with the
   * legal texts, in the footer's order: Privacy policy · Terms ·
   * Copyright (decision D-52, round 27 #12).
   */
  readonly footer: readonly EmailLink[];
}

/**
 * Where an email's links point. `unsubscribe` is present exactly when the
 * email is an optional kind (the sender signs it per runner and kind).
 */
export interface EmailLinks {
  readonly origin: string;
  readonly unsubscribe?: string | undefined;
}

/**
 * The legal links every email ends with, in the signed-out footer's order
 * (round 27 #12).
 */
function legal(origin: string): EmailLink[] {
  return [
    { label: "Privacy policy", href: `${origin}/privacy` },
    { label: "Terms", href: `${origin}/terms` },
    { label: "Copyright", href: `${origin}/copyright` },
  ];
}

function logIn(origin: string): EmailLink {
  return { label: "Log in", href: `${origin}/auth/login` };
}

/**
 * "The link works once, for 24 hours" — the verify link's life, and the
 * email change's, which is the same kind of link.
 */
const ONCE_FOR_A_DAY = "The link works once, for 24 hours.";

/**
 * The run reminder's body: one run, or the one-a-day email counting more
 * (round 26 #19: "The next day's email counts both").
 */
function reminderBody(landedAt: string, runs: number): string {
  return runs === 1
    ? `A run landed on Strava at ${landedAt}. Upload its file, then add what you wore.`
    : `${String(runs)} runs landed on Strava yesterday and today. Upload the files, then add what you wore.`;
}

/**
 * "Email content removed"'s first sentence, for what went: the run named
 * by its day (round 40 C3), or "one of your runs" — round 38 #63b's words,
 * which a copyright notice's email always uses, and a row owed before the
 * day was carried does too (law 9).
 */
function removed(
  template: Extract<EmailTemplate, { kind: "content_removed" }>,
): string {
  // A garment's photo has no run to name (owner, 2026-10-26; R-167).
  if (template.subject === "garment") return GARMENT_PHOTO_REMOVED;
  const day =
    template.cause === "copyright_notice" ? undefined : template.runDay;
  if (day === undefined) {
    return template.subject === "photo"
      ? "We removed a photo from one of your runs"
      : "We removed one of your runs from the feed";
  }
  return template.subject === "photo"
    ? `We removed the photo from your ${day} run`
    : `We removed your ${day} run from the feed`;
}

/**
The removal email's one button (round 40 C3): the rules it names.
*/
function communityRules(origin: string): EmailLink {
  return {
    label: "See the community rules",
    href: `${origin}${COMMUNITY_RULES_PATH}`,
  };
}

/**
 * The closure email's first sentences: the reason, the rule and who
 * decided (C8, D-145) — or, for suspected CSAM, only that the account
 * broke the rules (owner, 2026-10-24).
 */
function closedFor(
  template: Extract<EmailTemplate, { kind: "account_closed" }>,
): string {
  return template.namesNoReason === true
    ? "We closed your account for breaking the community rules."
    : `We closed your account. Reason: ${template.reason}. ${brokeRule(template.rule)}${decidedBy(false)}`;
}

/**
 * What follows what went: the moderator's reason, word for word, or —
 * for a copyright takedown (R-140) — that it answered a notice, as its
 * bell row and band say, with no reason quoted.
 */
function why(
  template: Extract<EmailTemplate, { kind: "content_removed" }>,
): string {
  return template.cause === "copyright_notice"
    ? ` ${COPYRIGHT_NOTICE_CLAUSE}.`
    : `. Reason: ${template.reason}.`;
}

/**
 * The rule it broke, as a sentence and its trailing space, or nothing when
 * the email names none (C8, D-145).
 */
function brokeRule(rule: CommunityRule | undefined): string {
  return rule === undefined ? "" : `${ruleLine(rule)} `;
}

/**
What is left, after the reason.
*/
const STAYS = {
  photo: "Your run and verdict stay.",
  entry: "The run itself stays.",
  garment: "The piece stays in your closet.",
} as const;

/**
 * The removal email's subject: a run's, or — for a garment's photo
 * (owner, 2026-10-26; R-167) — the closet's.
 */
const REMOVED_SUBJECT = {
  photo: "We removed something from your run",
  entry: "We removed something from your run",
  garment: "We removed a photo from your closet",
} as const;

/**
 * The reopen email's first sentence (round 29 #7): the account named by
 * its handle, or — for a reopen owed without one — by the product's name.
 */
/**
What a removal alert says was reported.
*/
const REPORTED = {
  entry: "a run's kit",
  photo: "a photo",
} as const;

/**
 * An epoch second as `2026-10-12 13:05 UTC`: operators read the Desk in
 * UTC, like the digest's day.
 */
type RemovalReceipt = Extract<
  EmailTemplate,
  { kind: "removal_request_received" }
>;

/**
 * Whether a receipt with its link waits on the confirm before it hides: a
 * row owed before `waits` was written carried a link only when it did.
 */
function isWaitingOnConfirm(template: RemovalReceipt): boolean {
  return template.waits ?? true;
}

/**
 * The receipt's body. The confirm's lines only where it carries the link:
 * waiting on it, or proving the address of a request that already acts,
 * and then the link the request is about, so its reader confirms only
 * their own.
 */
function receiptBody(
  template: RemovalReceipt,
  due: string,
  origin: string,
): string {
  const decides = `We'll decide within 48 hours, by ${due}, and email you either way.`;
  const hidden = template.isHidden ? "The image is hidden while we look. " : "";
  if (template.confirmToken === undefined) return `${hidden}${decides}`;
  const about = aboutSentence(template.about, origin);
  if (isWaitingOnConfirm(template)) {
    return `${hidden}It isn't hidden yet. Confirm this request so we can hide it while we look. ${decides}${about}`;
  }
  const already = template.isHidden
    ? " The image is already hidden while we look."
    : "";
  return `${decides} Confirming tells us this address is yours.${already}${about}`;
}

/**
 * What a receipt says its request is about (owner, 2026-11-25): only a
 * link the app builds, for a kit of ours or a photo on one, and otherwise
 * that it is not ours, never the link as typed.
 */
function aboutSentence(about: RemovalReceipt["about"], origin: string): string {
  if (about === undefined) return "";
  if (about.kind === "elsewhere") {
    return ` This email is about a request we couldn't match to a photo or kit on ${new URL(origin).host}. Only confirm it if you sent us that request.`;
  }
  const kit = `${origin}/kit/${about.entryId}`;
  return about.kind === "kit"
    ? ` This email is about the request for the kit at ${kit}. Only confirm it if that is the kit you asked us about.`
    : ` This email is about the request for a photo on the kit at ${kit}. Only confirm it if that is the photo you asked us about.`;
}

/**
 * The receipt's deadline as its reader says it (owner, 2026-12-24):
 * "December 26 at 1:05 PM UTC". A requester may have no account, so no
 * home zone: read on UTC, and marked so, as every UTC clock is. The
 * operators' emails keep `utcMinute`.
 */
function receiptDue(epochSeconds: number): string {
  return `${longMonthDayLabel(epochSeconds)} at ${clockLabel(epochSeconds)} UTC`;
}

function utcMinute(epochSeconds: number): string {
  const iso = new Date(epochSeconds * 1000).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/**
 * The deletion link's closed account (round 64 #374.1): named by its
 * handle, or — for a runner closed before they picked one — as theirs
 * (owner, 2026-11-27).
 */
function closedAccount(handle: string | undefined): string {
  return handle === undefined ? "Your account" : `Your account @${handle}`;
}

/**
The runner's handle as an email names it, or `instead` when they have none.
*/
function handleOr(handle: string | undefined, instead: string): string {
  return handle === undefined ? instead : `@${handle}`;
}

function reopened(handle: string | undefined): string {
  return handle === undefined
    ? "Your dialed.run account is open again."
    : `We reopened @${handle}.`;
}

/**
 * D5's subject: the two numbers that matter, or the zero day's own line
 * ("A zero day reads 'Nothing waiting. Nothing failed.'"). A day with jobs
 * the system gave up on is not a day when nothing failed, so it says how
 * many after the two (R-119). `gaveUp` is absent from a digest owed by the
 * deploy before it (law 9), and absent is none.
 */
function digestSubject(
  template: Extract<EmailTemplate, { kind: "digest" }>,
): string {
  const { day, waiting, screenerUnfinished } = template;
  const gaveUp = template.gaveUp ?? 0;
  if (waiting === 0 && screenerUnfinished === 0 && gaveUp === 0) {
    return `${day} — Nothing waiting. Nothing failed.`;
  }
  const needs = screenerUnfinished === 1 ? "needs" : "need";
  const failed = gaveUp === 0 ? "" : `, ${String(gaveUp)} gave up`;
  return `${day} — ${String(waiting)} waiting, ${counted(screenerUnfinished, "photo", "photos")} ${needs} eyes${failed}`;
}

/**
 * What the digest says of the photos the screener could not finish: they
 * wait hidden, said in the count's own number.
 */
function hiddenLine(unfinished: number): string {
  if (unfinished === 0) return "";
  return ` ${unfinished === 1 ? "It's" : "They're"} hidden until someone looks.`;
}

/**
 * D5's three numbers, each with its sentence — the same three the Desk's
 * Today shows, from the same read.
 */
function digestBody(
  template: Extract<EmailTemplate, { kind: "digest" }>,
): string {
  const oldest =
    template.oldestHours === undefined
      ? ""
      : ` The oldest has waited ${counted(template.oldestHours, "hour", "hours")}.`;
  const unfinished = template.screenerUnfinished;
  const hidden = hiddenLine(unfinished);
  const gaveUp = template.gaveUp ?? 0;
  // Operator Screens D6: "the digest adds one line only when the count is
  // above zero" — Today's three numbers stay three.
  const gaveUpLine =
    gaveUp === 0
      ? []
      : [
          `${counted(gaveUp, "job", "jobs")} the system gave up on. ${gaveUp === 1 ? "It's" : "They're"} on the Desk's Today.`,
        ];
  // Design 168: the outbox the morning's drain could not reach, under the
  // same rule. Not in the subject: a backlog is not a failure.
  const behind = template.outboxBehind ?? 0;
  const behindLine =
    behind === 0
      ? []
      : [
          `${outboxBehindSentence(behind)} ${behind === 1 ? "It's" : "They're"} on the Desk's Today.`,
        ];
  return [
    `${String(template.waiting)} waiting for a decision.${oldest}`,
    `${counted(unfinished, "photo", "photos")} the screener couldn't finish.${hidden}`,
    `${counted(template.bansThisWeek, "ban", "bans")} this week.`,
    ...gaveUpLine,
    ...behindLine,
  ].join(" ");
}

/**
 * Each template as its own variant, keyed by kind: what lets `CONTENT`
 * give every entry the one template it serves, and `contentOf` call it
 * with no cast.
 */
type TemplateOf = { [T in EmailTemplate as T["kind"]]: T };

/**
 * What an entry in `CONTENT` returns: everything but the footer, which
 * `emailContent` adds — unless the entry brings its own (the run
 * reminder's, which leads with its unsubscribe links).
 */
type Body = Omit<EmailContent, "footer"> & {
  readonly footer?: readonly EmailLink[];
};

/**
 * What each kind says. Keyed by `EmailKind`, so a new kind without words
 * fails to compile, as `PREFERENCE_OF` does.
 */
const CONTENT: {
  readonly [K in EmailKind]: (
    template: TemplateOf[K],
    links: EmailLinks,
  ) => Body;
} = {
  verify_email: (template) => {
    return {
      subject: "Confirm your email for dialed.run",
      body: "Tap below to confirm this is your address. Then your runs can go on the feed.",
      button: { label: "Confirm email", href: template.url },
      foot: `${ONCE_FOR_A_DAY} Didn't sign up? Ignore this and nothing happens.`,
    };
  },
  existing_account: (_template, { origin }) => {
    return {
      subject: "You already have a dialed.run account",
      body: "Someone, probably you, tried to use this address for a dialed.run account. It already has one.",
      button: logIn(origin),
      foot: "Forgot the password? Reset it from the log-in page. Wasn't you? Ignore this; nothing changed.",
    };
  },
  reset_password: (template, { origin }) => {
    const tokens = template.tokens ?? [];
    return {
      subject: "Set a new password for dialed.run",
      body: "Tap below to set a new password for your account.",
      button: { label: "Set a new password", href: template.url },
      foot: "The link works once, for 1 hour. Didn't ask for it? Ignore this and nothing changes.",
      // A reset revokes no read token (design 346): the ones that still
      // work, each a link to its revoke, as the recovery screens list them.
      ...(tokens.length > 0 && {
        list: {
          heading: RECOVERY_WORDS.heading,
          lead: RECOVERY_WORDS.lead,
          links: tokens.map((token) => ({
            label: recoveryRowWords(token.name, token.scope, token.usedOn),
            href: `${origin}/account/tokens?revoke=${encodeURIComponent(token.tokenId)}`,
          })),
          after: RECOVERY_WORDS.emailAfter,
        },
      }),
    };
  },
  email_change: (template) => {
    return {
      subject: "Confirm your new email for dialed.run",
      body: `Tap below to move your dialed.run account to ${template.newEmail}.`,
      button: { label: "Confirm email", href: template.url },
      foot: `${ONCE_FOR_A_DAY} Didn't ask for it? Ignore this and nothing changes.`,
    };
  },
  access_confirm: (template) => {
    // The owner's words (2026-11-21).
    return {
      subject: "Confirm your place on the dialed.run list",
      body: "Someone asked to join dialed.run with this address. If it was you, confirm it here:",
      button: { label: "Confirm my email", href: template.url },
      foot: `This link expires in ${String(ACCESS_CONFIRM_HOURS)} hours. If it wasn't you, ignore this email and nothing happens.`,
    };
  },
  email_changed: (template, { origin }) => {
    return {
      subject: "Your dialed.run email changed",
      body: `Your account's email is now ${template.newEmail}. Emails go there from now on.`,
      button: logIn(origin),
      foot: `Didn't change it? Write to ${CONTACT_ADDRESS}.`,
    };
  },
  content_removed: (template, { origin }) => {
    return {
      subject: REMOVED_SUBJECT[template.subject],
      // C8 (D-145): what, why, the rule, who decided, then what stays.
      body: `${removed(template)}${why(template)} ${brokeRule(template.rule)}${decidedBy(template.flagged === true)} ${STAYS[template.subject]}`,
      button: communityRules(origin),
      foot: REDRESS_FOOT,
    };
  },
  account_closed: (template) => {
    return {
      subject: "Your dialed.run account is closed",
      body: `${closedFor(template)} You can't log in, and your shared runs are gone from the feed.`,
      foot: REDRESS_FOOT,
    };
  },
  account_reopened: (template, { origin }) => {
    // D-89, as round 29 #7 draws it: the account named by its handle.
    // A reopen owed before the handle was carried (law 9), or for a
    // runner closed before they picked one, says the account instead.
    const said = {
      subject: "Your dialed.run account is open again",
      body: `${reopened(template.handle)} You can log in, and your runs are back as you shared them.`,
      button: logIn(origin),
    };
    // A runner with no username has none to keep, so no foot (owner,
    // 2026-12-24). A row owed before `hasUsername` was carried keeps it.
    return template.hasUsername === false
      ? said
      : { ...said, foot: "Your username is still yours." };
  },
  invite: (template, { origin }) => {
    return {
      subject: "Your dialed.run invite",
      body: `Here's your code: ${template.code}. It works once.`,
      button: {
        label: "Create your account",
        href: `${origin}/join?code=${encodeURIComponent(template.code)}`,
      },
      foot: "Sent because this address asked for access. Didn't ask? Ignore this; nothing happens.",
    };
  },
  strava_disconnected: (_template, { origin }) => {
    return {
      subject: "Strava is disconnected",
      body: STRAVA_DISCONNECTED_LINE,
      button: { label: "Connect again", href: `${origin}/runs/strava` },
      foot: "Runs you already added stay.",
    };
  },
  api_token_created: (template, { origin }) => {
    // Round 70 #411.7 (owner, 2026-12-06) in Round 30 #6f's frame. The
    // body's first sentence is the subject's; its second and the foot are
    // 6f's, the foot amended because the link asks before it revokes. The
    // name is quoted (design 346 §Tokens): a runner chose it, so a name
    // that reads as a link or an instruction reads as a name.
    return {
      subject: "A read token was created on your account",
      body: "A read token was created on your account. If that was you, there's nothing to do.",
      lines: [
        `Name: “${template.name}”`,
        `Reads: ${API_TOKEN_SCOPE_WORDS[template.scope].label}`,
        `Created: ${template.createdAt}`,
        `Expires: ${template.expiresOn ?? "Never"}`,
      ],
      button: {
        label: "This wasn’t me — revoke it",
        href: `${origin}/account/tokens?revoke=${encodeURIComponent(template.tokenId)}`,
      },
      // An account with no password signs out everywhere instead (owner,
      // 2026-12-13).
      foot:
        template.hasPassword === false
          ? "It asks before it revokes the token. Then log out everywhere."
          : "It asks before it revokes the token. Then change your password.",
    };
  },
  api_token_link: (template) => {
    // The owner's words (2026-12-13).
    return {
      subject: "Your link to create a read token",
      body: "You asked to create a read token. This link lets you create one, once, within the hour.",
      button: { label: "Create a read token", href: template.url },
      foot: "If you didn't ask, ignore this email. No token is created without it.",
    };
  },
  deletion_scheduled: (template, { origin }) => {
    const said = {
      subject: `Your dialed.run account will be deleted on ${template.day}`,
      body: `You asked to delete your account. Everything in it will be deleted on ${template.day}.`,
    };
    // A closed account can't log in to keep it (round 64 #374.4; owner,
    // 2026-11-27): no button, and a reply instead.
    return template.closed === true
      ? {
          ...said,
          foot: `If this wasn't you, reply to this email before ${template.day}.`,
        }
      : {
          ...said,
          button: { label: "Keep my account", href: `${origin}/auth/login` },
          // An account with no password logs out everywhere instead
          // (owner, 2026-12-24), as the token email's foot does.
          foot:
            template.hasPassword === false
              ? "Didn't ask for this? Log in and keep it, then log out everywhere."
              : "Didn't ask? Log in and keep it, then change your password.",
        };
  },
  deletion_link: (template) => {
    // Round 64 #374.1. It doesn't say "you asked": the Desk sends it.
    return {
      subject: "Delete your closed dialed.run account",
      body: `${closedAccount(template.handle)} is closed. If you want it deleted too, use this link. Your runs, closet, kits, verdicts and photos go 7 days after you confirm.`,
      button: { label: "Delete my account", href: template.url },
      foot: `The link works once, until ${template.until}. If you'd rather keep the account closed, ignore this email and nothing happens.`,
    };
  },
  account_closed_age: (template) => {
    // Round 64 #374.2: no rule, no reason and no link.
    return {
      subject: "Your dialed.run account is closed",
      body: `We closed ${handleOr(template.handle, "your account")} because dialed.run is for runners 18 and over. Your runs, closet, kits, verdicts and photos will be deleted on ${template.day}.`,
      foot: "If we got your age wrong, reply to this email before then.",
    };
  },
  export_ready: (template, { origin }) => {
    // Round 27 #13's "Email export", less "and original run files": since
    // D-116 a file is deleted once read, so the ZIP rarely has one
    // (design deltas item 57).
    return {
      subject: "Your dialed.run export is ready",
      body: "Your runs, closet, kits, verdicts and photos are in one ZIP.",
      button: {
        label: "Download export",
        href: `${origin}/account/export/${template.token}`,
      },
      foot: `The link works for ${String(EXPORT_LINK_DAYS)} days, only while you're logged in.`,
    };
  },
  digest: (template, { origin }) => {
    return {
      subject: digestSubject(template),
      body: digestBody(template),
      button: { label: "Open the Desk", href: `${origin}/desk` },
      foot: "Sent every morning, even when every number is zero. If it stops arriving, something is broken.",
    };
  },
  removal_due: (template, { origin }) => {
    // Round 35 #58d: the words design gave (design 136).
    const due = utcMinute(template.dueAt);
    return {
      subject: `Removal due by ${due}`,
      body: `Someone reported ${REPORTED[template.subject]} as an intimate image shared without consent. It's hidden from everyone now. The law gives us 48 hours to decide.`,
      button: { label: "Open Review", href: `${origin}/desk/review` },
      foot: "Sent to every operator, once per report that hides something.",
    };
  },
  removal_requested: (template, { origin }) => {
    // Design 136. Round 35 #58 gives the report's alert its words and
    // not this one, so this follows them: what was asked, whether it is
    // hidden (a link of ours is, #58e), and the deadline.
    const due = utcMinute(template.dueAt);
    return {
      subject: `Removal request, due by ${due}`,
      body: `Someone asked for an intimate image to come down. ${template.isOurs ? "It's hidden from everyone now." : "The link isn't one of ours, so nothing is hidden: find it from what they wrote."} The law gives us 48 hours to decide.`,
      button: { label: "Open Review", href: `${origin}/desk/review` },
      foot: "Sent to every operator, once per request.",
    };
  },
  removal_reminder: (template, { origin }) => {
    // C6: placeholder words (design deltas). Nothing comes back by
    // itself, so the email says the decision is still the operator's.
    const due = utcMinute(template.dueAt);
    return {
      subject: `Removal still undecided, due by ${due}`,
      body: "An intimate-image removal is still waiting for a decision. Nothing changes until someone decides it in Review.",
      button: { label: "Open Review", href: `${origin}/desk/review` },
      foot: "Sent to every operator, once per removal, 8 hours before it's due.",
    };
  },
  removal_reminder_summary: (template, { origin }) => {
    // C6, for the requests reminded of by a count.
    const isOne = template.count === 1;
    const requests = isOne ? "request" : "requests";
    const their = isOne ? "its" : "their";
    return {
      subject: `${String(template.count)} removal ${requests} still undecided`,
      body: `${String(template.count)} removal ${requests} reached 40 of ${their} 48 hours in the last hour without an email of ${their} own. Nothing changes until someone decides each one in Review.`,
      button: { label: "Open Review", href: `${origin}/desk/review` },
      foot: "Sent to every operator, once an hour while any are due.",
    };
  },
  removal_request_received: (template, { origin }) => {
    const due = receiptDue(template.dueAt);
    return {
      subject: "We have your removal request",
      // Round 35 #58e. The hidden line is true only of what was hidden.
      body: receiptBody(template, due, origin),
      ...(template.confirmToken !== undefined && {
        button: {
          label: isWaitingOnConfirm(template)
            ? "Confirm the request"
            : "Confirm it's me",
          href: `${origin}/takedown/confirm?token=${template.confirmToken}${isWaitingOnConfirm(template) ? "" : "&for=address"}`,
        },
      }),
      // The app's own host (D-99), read from the origin every link uses.
      foot: `Sent because someone asked at ${new URL(origin).host}/takedown with this address.`,
    };
  },
  takedown_valve: (template, { origin }) => {
    // Design 137, in R62·349's words. Sent past the hour's hides, and past
    // its one-by-one alerts for requests that hid nothing. A row written
    // before R62·349 carries no count, and `perHour` was then both limits
    // (law 9).
    const inHour =
      template.count === undefined
        ? ""
        : `: ${String(template.count)} in the last hour`;
    return {
      subject: "Removal requests paused: possible abuse",
      body: `Removal requests are coming in faster than usual${inHour}. Past ${String(template.hideLimit ?? template.perHour)}, new requests stop hiding anything. Past ${String(template.emailLimit ?? template.perHour)}, we stop emailing you about each one. Every request still waits in Review with its 48 hours.`,
      button: { label: "Open Review", href: `${origin}/desk/review` },
      foot: "Sent to every operator, once an hour while it lasts.",
    };
  },
  removal_request_decided: (template) => {
    return {
      subject:
        template.outcome === "removed"
          ? "We removed what you reported"
          : "We didn't remove what you reported",
      body:
        template.outcome === "removed"
          ? "We removed the image you asked about from dialed.run."
          : // D-161 (2): what falls outside the statutory line goes
            // through an ordinary report (owner's words, 2026-11-06).
            `We looked at your request and didn't remove anything. Reason: ${template.reason ?? "it isn't what the request described"}. If it's a photo of you that you didn't agree to, write to ${APPEAL_ADDRESS} and we'll look at it as an ordinary report.`,
      foot: `Questions? Reply to this email or write to ${CONTACT_ADDRESS}.`,
    };
  },
  run_reminder: (template, { origin, unsubscribe }) => {
    return {
      subject: "New run on Strava. Add it here.",
      body: reminderBody(template.landedAt, template.runs),
      button: { label: "Add it", href: `${origin}/runs/new` },
      foot: "We don't copy runs from Strava. The file comes from your watch or a Strava export.",
      reason: "You get this because Strava is connected.",
      footer: [
        {
          label: "Stop run reminder emails",
          href: unsubscribe ?? `${origin}/account/notifications`,
        },
        { label: "Email settings", href: `${origin}/account/notifications` },
        ...legal(origin),
      ],
    };
  },
};

function contentOf<K extends EmailKind>(
  kind: K,
  template: TemplateOf[K],
  links: EmailLinks,
): Body {
  return CONTENT[kind](template, links);
}

export function emailContent(
  template: EmailTemplate,
  links: EmailLinks,
): EmailContent {
  return {
    footer: legal(links.origin),
    ...contentOf(template.kind, template, links),
  };
}
