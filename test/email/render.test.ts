import { describe, expect, it } from "vitest";

import type { EmailTemplate } from "../../src/lib/contracts/email";
import { emailContent } from "../../src/modules/email/content";
import { renderEmail } from "../../src/modules/email/render";
import { ORIGIN } from "./helpers";

/**
 * What every email says, and that it renders in workerd — the check the
 * packet asked for before React Email was adopted (ACC-2). It does: this
 * file runs in the workers pool.
 */

const UNSUBSCRIBE = `${ORIGIN}/account/unsubscribe?u=u1&k=run_reminder&s=sig`;
const LEGAL = [
  { label: "Privacy policy", href: `${ORIGIN}/privacy` },
  { label: "Terms", href: `${ORIGIN}/terms` },
  { label: "Copyright", href: `${ORIGIN}/copyright` },
];
const LOG_IN = { label: "Log in", href: `${ORIGIN}/auth/login` };
/**
The removal email's button (round 40 C3).
*/
const RULES = {
  label: "See the community rules",
  href: `${ORIGIN}/terms#the-rules`,
};

describe("emailContent", () => {
  it.each<[EmailTemplate, ReturnType<typeof emailContent>]>([
    [
      { kind: "verify_email", url: `${ORIGIN}/account/verify?token=t` },
      {
        subject: "Confirm your email for dialed.run",
        body: "Tap below to confirm this is your address. Then your runs can go on the feed.",
        button: {
          label: "Confirm email",
          href: `${ORIGIN}/account/verify?token=t`,
        },
        foot: "The link works once, for 24 hours. Didn't sign up? Ignore this and nothing happens.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "existing_account" },
      {
        subject: "You already have a dialed.run account",
        body: "Someone, probably you, tried to use this address for a dialed.run account. It already has one.",
        button: LOG_IN,
        foot: "Forgot the password? Reset it from the log-in page. Wasn't you? Ignore this; nothing changed.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "reset_password", url: `${ORIGIN}/account/reset?token=r` },
      {
        subject: "Set a new password for dialed.run",
        body: "Tap below to set a new password for your account.",
        button: {
          label: "Set a new password",
          href: `${ORIGIN}/account/reset?token=r`,
        },
        foot: "The link works once, for 1 hour. Didn't ask for it? Ignore this and nothing changes.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "email_change",
        url: `${ORIGIN}/account/verify?token=c`,
        newEmail: "new@example.com",
      },
      {
        subject: "Confirm your new email for dialed.run",
        body: "Tap below to move your dialed.run account to new@example.com.",
        button: {
          label: "Confirm email",
          href: `${ORIGIN}/account/verify?token=c`,
        },
        foot: "The link works once, for 24 hours. Didn't ask for it? Ignore this and nothing changes.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "email_changed", newEmail: "new@example.com" },
      {
        subject: "Your dialed.run email changed",
        body: "Your account's email is now new@example.com. Emails go there from now on.",
        button: LOG_IN,
        foot: "Didn't change it? Write to hello@dialed.run.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "run_reminder", landedAt: "6:58 AM", runs: 1 },
      {
        subject: "New run on Strava. Add it here.",
        body: "A run landed on Strava at 6:58 AM. Upload its file, then add what you wore.",
        button: { label: "Add it", href: `${ORIGIN}/runs/new` },
        foot: "We don't copy runs from Strava. The file comes from your watch or a Strava export.",
        reason: "You get this because Strava is connected.",
        footer: [
          { label: "Stop run reminder emails", href: UNSUBSCRIBE },
          { label: "Email settings", href: `${ORIGIN}/account/notifications` },
          ...LEGAL,
        ],
      },
    ],
    [
      {
        kind: "content_removed",
        subject: "photo",
        reason: "it shows where someone lives",
      },
      {
        subject: "We removed something from your run",
        body: "We removed a photo from one of your runs. Reason: it shows where someone lives. A person made this decision. Your run and verdict stay.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "content_removed",
        subject: "entry",
        reason: "it's an ad or spam",
      },
      {
        subject: "We removed something from your run",
        body: "We removed one of your runs from the feed. Reason: it's an ad or spam. A person made this decision. The run itself stays.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    // R-167 (owner, 2026-10-26): a garment's photo, in the closet's words,
    // a person's find and the automatic check's — and a runDay, which a
    // garment's debt never carries, changes nothing.
    [
      {
        kind: "content_removed",
        subject: "garment",
        reason: "it's sexual or explicit",
        rule: "explicit",
        flagged: false,
        runDay: "Sat, Aug 29",
      },
      {
        subject: "We removed a photo from your closet",
        body: "We removed the photo of one of your pieces. Reason: it's sexual or explicit. That breaks our community rules: don't post sexual or explicit content. A person made this decision. The piece stays in your closet.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "content_removed",
        subject: "garment",
        reason: "it shows where someone lives",
        rule: "home",
        flagged: true,
      },
      {
        subject: "We removed a photo from your closet",
        body: "We removed the photo of one of your pieces. Reason: it shows where someone lives. That breaks our community rules: don't show where someone lives. Our automatic check flagged it; a person made the decision. The piece stays in your closet.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    // C8 (D-145): the rule it broke, and the automatic check that flagged
    // it before a person decided.
    [
      {
        kind: "content_removed",
        subject: "photo",
        reason: "it shows where someone lives",
        rule: "home",
        flagged: true,
      },
      {
        subject: "We removed something from your run",
        body: "We removed a photo from one of your runs. Reason: it shows where someone lives. That breaks our community rules: don't show where someone lives. Our automatic check flagged it; a person made the decision. Your run and verdict stay.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "content_removed",
        subject: "entry",
        reason: "it's an ad or spam",
        rule: "spam",
        flagged: false,
      },
      {
        subject: "We removed something from your run",
        body: "We removed one of your runs from the feed. Reason: it's an ad or spam. That breaks our community rules: don't post spam, advertising or promotion we have not allowed. A person made this decision. The run itself stays.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    // Round 40 C3: the run named by its day, in the owner's words.
    [
      {
        kind: "content_removed",
        subject: "photo",
        reason: "it shows where someone lives",
        rule: "home",
        flagged: false,
        runDay: "Sat, Aug 29",
      },
      {
        subject: "We removed something from your run",
        body: "We removed the photo from your Sat, Aug 29 run. Reason: it shows where someone lives. That breaks our community rules: don't show where someone lives. A person made this decision. Your run and verdict stay.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "content_removed",
        subject: "entry",
        reason: "it's an ad or spam",
        rule: "spam",
        runDay: "Sat, Aug 29",
      },
      {
        subject: "We removed something from your run",
        body: "We removed your Sat, Aug 29 run from the feed. Reason: it's an ad or spam. That breaks our community rules: don't post spam, advertising or promotion we have not allowed. A person made this decision. The run itself stays.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    // Round 38 #63b: a copyright notice's email names no day, even when
    // the row carries one.
    [
      {
        kind: "content_removed",
        subject: "photo",
        reason: "it uses someone else's work",
        cause: "copyright_notice",
        runDay: "Sat, Aug 29",
      },
      {
        subject: "We removed something from your run",
        body: "We removed a photo from one of your runs after a copyright notice. A person made this decision. Your run and verdict stay.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    // R-140: a copyright takedown says it answered a notice, as its bell
    // row and band do, and quotes no reason.
    [
      {
        kind: "content_removed",
        subject: "photo",
        reason: "it uses someone else's work",
        cause: "copyright_notice",
      },
      {
        subject: "We removed something from your run",
        body: "We removed a photo from one of your runs after a copyright notice. A person made this decision. Your run and verdict stay.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "content_removed",
        subject: "entry",
        reason: "it uses someone else's work",
        cause: "copyright_notice",
      },
      {
        subject: "We removed something from your run",
        body: "We removed one of your runs from the feed after a copyright notice. A person made this decision. The run itself stays.",
        button: RULES,
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    [
      // Design 136, `/takedown`'s three: the operators' alert, for a link
      // of ours and one that is not, then the requester's two.
      { kind: "removal_requested", dueAt: 1_791_810_300, isOurs: true },
      {
        subject: "Removal request, due by 2026-10-12 13:05 UTC",
        body: "Someone asked for an intimate image to come down. It's hidden from everyone now. The law gives us 48 hours to decide.",
        button: { label: "Open Review", href: `${ORIGIN}/desk/review` },
        foot: "Sent to every operator, once per request.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "removal_requested", dueAt: 1_791_810_300, isOurs: false },
      {
        subject: "Removal request, due by 2026-10-12 13:05 UTC",
        body: "Someone asked for an intimate image to come down. The link isn't one of ours, so nothing is hidden: find it from what they wrote. The law gives us 48 hours to decide.",
        button: { label: "Open Review", href: `${ORIGIN}/desk/review` },
        foot: "Sent to every operator, once per request.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "removal_request_received",
        dueAt: 1_791_810_300,
        isHidden: true,
      },
      {
        subject: "We have your removal request",
        body: "The image is hidden while we look. We'll decide within 48 hours, by October 12 at 1:05 PM UTC, and email you either way.",
        foot: "Sent because someone asked at dialed.test/takedown with this address.",
        footer: LEGAL,
      },
    ],
    [
      // A link that is not ours hides nothing, so the receipt says
      // nothing about hiding.
      {
        kind: "removal_request_received",
        dueAt: 1_791_810_300,
        isHidden: false,
      },
      {
        subject: "We have your removal request",
        body: "We'll decide within 48 hours, by October 12 at 1:05 PM UTC, and email you either way.",
        foot: "Sent because someone asked at dialed.test/takedown with this address.",
        footer: LEGAL,
      },
    ],
    [
      // Design 137: past the requester cap, nothing hides until the
      // requester confirms, and the receipt carries the link.
      {
        kind: "removal_request_received",
        dueAt: 1_791_810_300,
        isHidden: false,
        confirmToken: "abc123",
      },
      {
        subject: "We have your removal request",
        body: "It isn't hidden yet. Confirm this request so we can hide it while we look. We'll decide within 48 hours, by October 12 at 1:05 PM UTC, and email you either way.",
        button: {
          label: "Confirm the request",
          href: `${ORIGIN}/takedown/confirm?token=abc123`,
        },
        foot: "Sent because someone asked at dialed.test/takedown with this address.",
        footer: LEGAL,
      },
    ],
    [
      // Past the cap, the receipt names the link its confirm is about.
      {
        kind: "removal_request_received",
        dueAt: 1_791_810_300,
        isHidden: false,
        confirmToken: "abc123",
        waits: true,
        about: { kind: "kit", entryId: "01JABCDEFGHJKMNPQRSTVWXYZ0" },
      },
      {
        subject: "We have your removal request",
        body: `It isn't hidden yet. Confirm this request so we can hide it while we look. We'll decide within 48 hours, by October 12 at 1:05 PM UTC, and email you either way. This email is about the request for the kit at ${ORIGIN}/kit/01JABCDEFGHJKMNPQRSTVWXYZ0. Only confirm it if that is the kit you asked us about.`,
        button: {
          label: "Confirm the request",
          href: `${ORIGIN}/takedown/confirm?token=abc123`,
        },
        foot: "Sent because someone asked at dialed.test/takedown with this address.",
        footer: LEGAL,
      },
    ],
    [
      // A request that already acts: its confirm proves the address only.
      {
        kind: "removal_request_received",
        dueAt: 1_791_810_300,
        isHidden: true,
        confirmToken: "abc123",
        waits: false,
        about: { kind: "photo", entryId: "01JABCDEFGHJKMNPQRSTVWXYZ0" },
      },
      {
        subject: "We have your removal request",
        body: `We'll decide within 48 hours, by October 12 at 1:05 PM UTC, and email you either way. Confirming tells us this address is yours. The image is already hidden while we look. This email is about the request for a photo on the kit at ${ORIGIN}/kit/01JABCDEFGHJKMNPQRSTVWXYZ0. Only confirm it if that is the photo you asked us about.`,
        button: {
          label: "Confirm it's me",
          href: `${ORIGIN}/takedown/confirm?token=abc123&for=address`,
        },
        foot: "Sent because someone asked at dialed.test/takedown with this address.",
        footer: LEGAL,
      },
    ],
    [
      // One that hid nothing, with its link.
      {
        kind: "removal_request_received",
        dueAt: 1_791_810_300,
        isHidden: false,
        confirmToken: "abc123",
        waits: false,
      },
      {
        subject: "We have your removal request",
        body: "We'll decide within 48 hours, by October 12 at 1:05 PM UTC, and email you either way. Confirming tells us this address is yours.",
        button: {
          label: "Confirm it's me",
          href: `${ORIGIN}/takedown/confirm?token=abc123&for=address`,
        },
        foot: "Sent because someone asked at dialed.test/takedown with this address.",
        footer: LEGAL,
      },
    ],
    [
      // The same once its confirm was pressed or it was decided: no link.
      {
        kind: "removal_request_received",
        dueAt: 1_791_810_300,
        isHidden: false,
        waits: false,
        about: { kind: "elsewhere" },
      },
      {
        subject: "We have your removal request",
        body: "We'll decide within 48 hours, by October 12 at 1:05 PM UTC, and email you either way.",
        foot: "Sent because someone asked at dialed.test/takedown with this address.",
        footer: LEGAL,
      },
    ],
    [
      // A request about anything not ours: the fixed sentence.
      {
        kind: "removal_request_received",
        dueAt: 1_791_810_300,
        isHidden: false,
        confirmToken: "abc123",
        waits: false,
        about: { kind: "elsewhere" },
      },
      {
        subject: "We have your removal request",
        body: "We'll decide within 48 hours, by October 12 at 1:05 PM UTC, and email you either way. Confirming tells us this address is yours. This email is about a request we couldn't match to a photo or kit on dialed.test. Only confirm it if you sent us that request.",
        button: {
          label: "Confirm it's me",
          href: `${ORIGIN}/takedown/confirm?token=abc123&for=address`,
        },
        foot: "Sent because someone asked at dialed.test/takedown with this address.",
        footer: LEGAL,
      },
    ],
    [
      // Design 137: the valve, once an hour while it lasts, in R62·349's
      // words. The limits differ here so each lands in its own sentence.
      {
        kind: "takedown_valve",
        perHour: 10,
        count: 23,
        hideLimit: 12,
        emailLimit: 15,
      },
      {
        subject: "Removal requests paused: possible abuse",
        body: "Removal requests are coming in faster than usual: 23 in the last hour. Past 12, new requests stop hiding anything. Past 15, we stop emailing you about each one. Every request still waits in Review with its 48 hours.",
        button: { label: "Open Review", href: `${ORIGIN}/desk/review` },
        foot: "Sent to every operator, once an hour while it lasts.",
        footer: LEGAL,
      },
    ],
    [
      // A valve row written before R62·349 (law 9): no count, and
      // `perHour` names both limits.
      { kind: "takedown_valve", perHour: 10 },
      {
        subject: "Removal requests paused: possible abuse",
        body: "Removal requests are coming in faster than usual. Past 10, new requests stop hiding anything. Past 10, we stop emailing you about each one. Every request still waits in Review with its 48 hours.",
        button: { label: "Open Review", href: `${ORIGIN}/desk/review` },
        foot: "Sent to every operator, once an hour while it lasts.",
        footer: LEGAL,
      },
    ],
    [
      // C6: the 40-hour reminder, once per removal.
      { kind: "removal_reminder", dueAt: 1_791_810_300 },
      {
        subject: "Removal still undecided, due by 2026-10-12 13:05 UTC",
        body: "An intimate-image removal is still waiting for a decision. Nothing changes until someone decides it in Review.",
        button: { label: "Open Review", href: `${ORIGIN}/desk/review` },
        foot: "Sent to every operator, once per removal, 8 hours before it's due.",
        footer: LEGAL,
      },
    ],
    [
      // C6, counted: one per operator per hour for the rest.
      { kind: "removal_reminder_summary", count: 3 },
      {
        subject: "3 removal requests still undecided",
        body: "3 removal requests reached 40 of their 48 hours in the last hour without an email of their own. Nothing changes until someone decides each one in Review.",
        button: { label: "Open Review", href: `${ORIGIN}/desk/review` },
        foot: "Sent to every operator, once an hour while any are due.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "removal_reminder_summary", count: 1 },
      {
        subject: "1 removal request still undecided",
        body: "1 removal request reached 40 of its 48 hours in the last hour without an email of its own. Nothing changes until someone decides each one in Review.",
        button: { label: "Open Review", href: `${ORIGIN}/desk/review` },
        foot: "Sent to every operator, once an hour while any are due.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "removal_request_decided", outcome: "removed" },
      {
        subject: "We removed what you reported",
        body: "We removed the image you asked about from dialed.run.",
        foot: "Questions? Reply to this email or write to hello@dialed.run.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "removal_request_decided",
        outcome: "declined",
        reason: "it is a photo of shoes",
      },
      {
        subject: "We didn't remove what you reported",
        body: "We looked at your request and didn't remove anything. Reason: it is a photo of shoes. If it's a photo of you that you didn't agree to, write to desk@dialed.run and we'll look at it as an ordinary report.",
        foot: "Questions? Reply to this email or write to hello@dialed.run.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "removal_request_decided", outcome: "declined" },
      {
        subject: "We didn't remove what you reported",
        body: "We looked at your request and didn't remove anything. Reason: it isn't what the request described. If it's a photo of you that you didn't agree to, write to desk@dialed.run and we'll look at it as an ordinary report.",
        foot: "Questions? Reply to this email or write to hello@dialed.run.",
        footer: LEGAL,
      },
    ],
    [
      // Design 136: 2026-10-12 13:05 UTC, as epoch seconds.
      { kind: "removal_due", subject: "photo", dueAt: 1_791_810_300 },
      {
        subject: "Removal due by 2026-10-12 13:05 UTC",
        body: "Someone reported a photo as an intimate image shared without consent. It's hidden from everyone now. The law gives us 48 hours to decide.",
        button: { label: "Open Review", href: `${ORIGIN}/desk/review` },
        foot: "Sent to every operator, once per report that hides something.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "removal_due", subject: "entry", dueAt: 1_791_810_300 },
      {
        subject: "Removal due by 2026-10-12 13:05 UTC",
        body: "Someone reported a run's kit as an intimate image shared without consent. It's hidden from everyone now. The law gives us 48 hours to decide.",
        button: { label: "Open Review", href: `${ORIGIN}/desk/review` },
        foot: "Sent to every operator, once per report that hides something.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "account_closed", reason: "repeated harassment" },
      {
        subject: "Your dialed.run account is closed",
        body: "We closed your account. Reason: repeated harassment. A person made this decision. You can't log in, and your shared runs are gone from the feed.",
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "account_closed",
        reason: "repeated harassment",
        rule: "harassment",
      },
      {
        subject: "Your dialed.run account is closed",
        body: "We closed your account. Reason: repeated harassment. That breaks our community rules: don't harass anyone. A person made this decision. You can't log in, and your shared runs are gone from the feed.",
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    // Suspected CSAM (owner, 2026-10-24): no reason, no rule, no "who".
    [
      {
        kind: "account_closed",
        reason: "suspected CSAM",
        namesNoReason: true,
      },
      {
        subject: "Your dialed.run account is closed",
        body: "We closed your account for breaking the community rules. You can't log in, and your shared runs are gone from the feed.",
        foot: "Think we got it wrong? Reply to this email and a person will look again. You can also take it to a court.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "account_reopened", handle: "maya_runs" },
      {
        subject: "Your dialed.run account is open again",
        body: "We reopened @maya_runs. You can log in, and your runs are back as you shared them.",
        button: LOG_IN,
        foot: "Your username is still yours.",
        footer: LEGAL,
      },
    ],
    [
      // Owed by the build before round 29 #7, or before `hasUsername` was
      // carried (law 9: both fields are optional), so the foot stays.
      { kind: "account_reopened" },
      {
        subject: "Your dialed.run account is open again",
        body: "Your dialed.run account is open again. You can log in, and your runs are back as you shared them.",
        button: LOG_IN,
        foot: "Your username is still yours.",
        footer: LEGAL,
      },
    ],
    // A runner with no username has none to keep (owner, 2026-12-24).
    [
      { kind: "account_reopened", hasUsername: false },
      {
        subject: "Your dialed.run account is open again",
        body: "Your dialed.run account is open again. You can log in, and your runs are back as you shared them.",
        button: LOG_IN,
        footer: LEGAL,
      },
    ],
    [
      { kind: "invite", code: "DIAL-7K3P-2QXM" },
      {
        subject: "Your dialed.run invite",
        body: "Here's your code: DIAL-7K3P-2QXM. It works once.",
        button: {
          label: "Create your account",
          href: `${ORIGIN}/join?code=DIAL-7K3P-2QXM`,
        },
        foot: "Sent because this address asked for access. Didn't ask? Ignore this; nothing happens.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "strava_disconnected" },
      {
        subject: "Strava is disconnected",
        body: "dialed.run is no longer connected to Strava, so run reminders have stopped.",
        button: { label: "Connect again", href: `${ORIGIN}/runs/strava` },
        foot: "Runs you already added stay.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "deletion_scheduled", day: "Sat, Oct 4" },
      {
        subject: "Your dialed.run account will be deleted on Sat, Oct 4",
        body: "You asked to delete your account. Everything in it will be deleted on Sat, Oct 4.",
        button: { label: "Keep my account", href: `${ORIGIN}/auth/login` },
        foot: "Didn't ask? Log in and keep it, then change your password.",
        footer: LEGAL,
      },
    ],
    // An account with no password (owner, 2026-12-24).
    [
      { kind: "deletion_scheduled", day: "Sat, Oct 4", hasPassword: false },
      {
        subject: "Your dialed.run account will be deleted on Sat, Oct 4",
        body: "You asked to delete your account. Everything in it will be deleted on Sat, Oct 4.",
        button: { label: "Keep my account", href: `${ORIGIN}/auth/login` },
        foot: "Didn't ask for this? Log in and keep it, then log out everywhere.",
        footer: LEGAL,
      },
    ],
    // Round 64 #374.4: a closed account's, through the Desk's link.
    [
      { kind: "deletion_scheduled", day: "Fri, Dec 4", closed: true },
      {
        subject: "Your dialed.run account will be deleted on Fri, Dec 4",
        body: "You asked to delete your account. Everything in it will be deleted on Fri, Dec 4.",
        foot: "If this wasn't you, reply to this email before Fri, Dec 4.",
        footer: LEGAL,
      },
    ],
    // Round 64 #374.1, and a runner closed before they picked a handle.
    [
      {
        kind: "deletion_link",
        url: `${ORIGIN}/account/deletion?token=t`,
        until: "Fri, Dec 4",
        handle: "runner_1290",
      },
      {
        subject: "Delete your closed dialed.run account",
        body: "Your account @runner_1290 is closed. If you want it deleted too, use this link. Your runs, closet, kits, verdicts and photos go 7 days after you confirm.",
        button: {
          label: "Delete my account",
          href: `${ORIGIN}/account/deletion?token=t`,
        },
        foot: "The link works once, until Fri, Dec 4. If you'd rather keep the account closed, ignore this email and nothing happens.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "deletion_link",
        url: `${ORIGIN}/account/deletion?token=t`,
        until: "Fri, Dec 4",
      },
      {
        subject: "Delete your closed dialed.run account",
        body: "Your account is closed. If you want it deleted too, use this link. Your runs, closet, kits, verdicts and photos go 7 days after you confirm.",
        button: {
          label: "Delete my account",
          href: `${ORIGIN}/account/deletion?token=t`,
        },
        foot: "The link works once, until Fri, Dec 4. If you'd rather keep the account closed, ignore this email and nothing happens.",
        footer: LEGAL,
      },
    ],
    // The owner's words (2026-12-13).
    [
      { kind: "api_token_link", url: `${ORIGIN}/account/tokens?link=t` },
      {
        subject: "Your link to create a read token",
        body: "You asked to create a read token. This link lets you create one, once, within the hour.",
        button: {
          label: "Create a read token",
          href: `${ORIGIN}/account/tokens?link=t`,
        },
        foot: "If you didn't ask, ignore this email. No token is created without it.",
        footer: LEGAL,
      },
    ],
    // An account with no password signs out everywhere instead.
    [
      {
        kind: "api_token_created",
        tokenId: "t1",
        name: "Blog",
        scope: "everything",
        createdAt: "Fri Jan 15, 08:00 UTC",
        hasPassword: false,
      },
      {
        subject: "A read token was created on your account",
        body: "A read token was created on your account. If that was you, there's nothing to do.",
        lines: [
          "Name: “Blog”",
          "Reads: Everything",
          "Created: Fri Jan 15, 08:00 UTC",
          "Expires: Never",
        ],
        button: {
          label: "This wasn’t me — revoke it",
          href: `${ORIGIN}/account/tokens?revoke=t1`,
        },
        foot: "It asks before it revokes the token. Then log out everywhere.",
        footer: LEGAL,
      },
    ],
    // Round 64 #374.2.
    [
      { kind: "account_closed_age", day: "Fri, Dec 4", handle: "runner_1290" },
      {
        subject: "Your dialed.run account is closed",
        body: "We closed @runner_1290 because dialed.run is for runners 18 and over. Your runs, closet, kits, verdicts and photos will be deleted on Fri, Dec 4.",
        foot: "If we got your age wrong, reply to this email before then.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "account_closed_age", day: "Fri, Dec 4" },
      {
        subject: "Your dialed.run account is closed",
        body: "We closed your account because dialed.run is for runners 18 and over. Your runs, closet, kits, verdicts and photos will be deleted on Fri, Dec 4.",
        foot: "If we got your age wrong, reply to this email before then.",
        footer: LEGAL,
      },
    ],
    [
      { kind: "export_ready", token: "0123456789abcdef0123456789abcdef" },
      {
        subject: "Your dialed.run export is ready",
        body: "Your runs, closet, kits, verdicts and photos are in one ZIP.",
        button: {
          label: "Download export",
          href: `${ORIGIN}/account/export/0123456789abcdef0123456789abcdef`,
        },
        foot: "The link works for 7 days, only while you're logged in.",
        footer: LEGAL,
      },
    ],
    [
      {
        kind: "digest",
        day: "Tue Sep 16",
        waiting: 4,
        oldestHours: 19,
        screenerUnfinished: 1,
        bansThisWeek: 0,
      },
      {
        subject: "Tue Sep 16 — 4 waiting, 1 photo needs eyes",
        body: "4 waiting for a decision. The oldest has waited 19 hours. 1 photo the screener couldn't finish. It's hidden until someone looks. 0 bans this week.",
        button: { label: "Open the Desk", href: `${ORIGIN}/desk` },
        foot: "Sent every morning, even when every number is zero. If it stops arriving, something is broken.",
        footer: LEGAL,
      },
    ],
  ])("says what round 26 draws for %o", (template, expected) => {
    expect(
      emailContent(template, { origin: ORIGIN, unsubscribe: UNSUBSCRIBE }),
    ).toStrictEqual(expected);
  });

  it("names the app's own host in the takedown receipt's footer (D-99)", () => {
    const receipt = emailContent(
      {
        kind: "removal_request_received",
        dueAt: 1_791_810_300,
        isHidden: false,
      },
      { origin: "https://app.dialed.run" },
    );
    expect(receipt.foot).toBe(
      "Sent because someone asked at app.dialed.run/takedown with this address.",
    );
  });

  it("escapes the invite's code in its link", () => {
    expect(
      emailContent({ kind: "invite", code: "A&B C" }, { origin: ORIGIN })
        .button,
    ).toStrictEqual({
      label: "Create your account",
      href: `${ORIGIN}/join?code=A%26B%20C`,
    });
  });

  it("says the digest's zero day in its own words, and counts in the plural", () => {
    const zero = emailContent(
      {
        kind: "digest",
        day: "Wed Sep 17",
        waiting: 0,
        screenerUnfinished: 0,
        bansThisWeek: 1,
      },
      { origin: ORIGIN },
    );
    expect(zero.subject).toBe("Wed Sep 17 — Nothing waiting. Nothing failed.");
    expect(zero.body).toBe(
      "0 waiting for a decision. 0 photos the screener couldn't finish. 1 ban this week.",
    );
    const many = emailContent(
      {
        kind: "digest",
        day: "Thu Sep 18",
        waiting: 2,
        oldestHours: 1,
        screenerUnfinished: 2,
        bansThisWeek: 3,
      },
      { origin: ORIGIN },
    );
    expect(many.subject).toBe("Thu Sep 18 — 2 waiting, 2 photos need eyes");
    expect(many.body).toBe(
      "2 waiting for a decision. The oldest has waited 1 hour. 2 photos the screener couldn't finish. They're hidden until someone looks. 3 bans this week.",
    );
    // Reports alone are still a day with something waiting.
    expect(
      emailContent(
        {
          kind: "digest",
          day: "Fri Sep 19",
          waiting: 1,
          oldestHours: 0,
          screenerUnfinished: 0,
          bansThisWeek: 0,
        },
        { origin: ORIGIN },
      ).subject,
    ).toBe("Fri Sep 19 — 1 waiting, 0 photos need eyes");
    // …and so is an unfinished photo alone.
    expect(
      emailContent(
        {
          kind: "digest",
          day: "Sat Sep 20",
          waiting: 0,
          screenerUnfinished: 1,
          bansThisWeek: 0,
        },
        { origin: ORIGIN },
      ).subject,
    ).toBe("Sat Sep 20 — 0 waiting, 1 photo needs eyes");
  });

  it("adds Gave up's one line, and its count to the subject, only above zero (R-119)", () => {
    const base = {
      kind: "digest",
      day: "Wed Sep 17",
      waiting: 0,
      screenerUnfinished: 0,
      bansThisWeek: 0,
    } as const;
    const one = emailContent({ ...base, gaveUp: 1 }, { origin: ORIGIN });
    expect(one.subject).toBe(
      "Wed Sep 17 — 0 waiting, 0 photos need eyes, 1 gave up",
    );
    expect(one.body).toBe(
      "0 waiting for a decision. 0 photos the screener couldn't finish. 0 bans this week. 1 job the system gave up on. It's on the Desk's Today.",
    );
    const three = emailContent(
      { ...base, waiting: 2, gaveUp: 3 },
      { origin: ORIGIN },
    );
    expect(three.subject).toBe(
      "Wed Sep 17 — 2 waiting, 0 photos need eyes, 3 gave up",
    );
    expect(three.body).toMatch(
      / 3 jobs the system gave up on\. They're on the Desk's Today\.$/u,
    );
    // At zero, and from a deploy that never wrote the field: the zero day.
    for (const zero of [{ ...base, gaveUp: 0 }, base]) {
      const said = emailContent(zero, { origin: ORIGIN });
      expect(said.subject).toBe(
        "Wed Sep 17 — Nothing waiting. Nothing failed.",
      );
      expect(said.body).not.toContain("gave up");
    }
  });

  it("adds the outbox's one line after Gave up's, only above zero, and leaves the subject (design 168)", () => {
    const base = {
      kind: "digest",
      day: "Wed Sep 17",
      waiting: 0,
      screenerUnfinished: 0,
      bansThisWeek: 0,
    } as const;
    const one = emailContent({ ...base, outboxBehind: 1 }, { origin: ORIGIN });
    expect(one.subject).toBe("Wed Sep 17 — Nothing waiting. Nothing failed.");
    expect(one.body).toBe(
      "0 waiting for a decision. 0 photos the screener couldn't finish. 0 bans this week. 1 queued job was still due after this morning's run. It's on the Desk's Today.",
    );
    expect(
      emailContent({ ...base, gaveUp: 2, outboxBehind: 12 }, { origin: ORIGIN })
        .body,
    ).toMatch(
      / They're on the Desk's Today\. 12 queued jobs were still due after this morning's run\. They're on the Desk's Today\.$/u,
    );
    // At zero, and from a deploy that never wrote the field.
    for (const zero of [{ ...base, outboxBehind: 0 }, base]) {
      expect(emailContent(zero, { origin: ORIGIN }).body).not.toContain(
        "queued",
      );
    }
  });

  it("counts every run the one-a-day reminder covers", () => {
    expect(
      emailContent(
        { kind: "run_reminder", landedAt: "6:58 AM", runs: 2 },
        { origin: ORIGIN, unsubscribe: UNSUBSCRIBE },
      ).body,
    ).toBe(
      "2 runs landed on Strava yesterday and today. Upload the files, then add what you wore.",
    );
  });

  it("sends a reminder with no signed link to the settings page instead", () => {
    const [stop] = emailContent(
      { kind: "run_reminder", landedAt: "6:58 AM", runs: 1 },
      { origin: ORIGIN },
    ).footer;
    expect(stop).toStrictEqual({
      label: "Stop run reminder emails",
      href: `${ORIGIN}/account/notifications`,
    });
  });
});

// Rendered when a test runs, not while the file is collected (#1844).
function reminder() {
  return renderEmail(
    { kind: "run_reminder", landedAt: "6:58 AM", runs: 1 },
    { origin: ORIGIN, unsubscribe: UNSUBSCRIBE },
  );
}

describe("renderEmail", () => {
  it("renders the subject and a plain-text body that says what the HTML says", () => {
    expect(reminder().subject).toBe("New run on Strava. Add it here.");
    // The inbox preview is not repeated in the text body.
    expect(reminder().text).toBe(
      [
        "[ dialed.run ]",
        "",
        "A run landed on Strava at 6:58 AM. Upload its file, then add what you wore.",
        "",
        `Add it [${ORIGIN}/runs/new]`,
        "",
        "We don't copy runs from Strava. The file comes from your watch or a Strava",
        "export.",
        "",
        "-".repeat(80),
        "",
        "You get this because Strava is connected.",
        "",
        "dialed.run · Stop run reminder emails",
        `[${UNSUBSCRIBE}] · Email`,
        `settings [${ORIGIN}/account/notifications] · Privacy policy`,
        `[${ORIGIN}/privacy] · Terms [${ORIGIN}/terms] · Copyright`,
        `[${ORIGIN}/copyright]`,
      ].join("\n"),
    );
  });

  it("is a whole HTML document, with the body as the inbox preview", () => {
    expect(
      reminder().html.startsWith('<!DOCTYPE html><html dir="ltr" lang="en">'),
    ).toBe(true);
    expect(reminder().html).toContain('data-skip-in-text="true">A run landed');
  });

  it("paints with the pinned palette, inline, where a client can read it", () => {
    for (const style of [
      "background-color:#f4f3ef;color:#0b0b0e;font-family:Archivo, Helvetica, Arial, sans-serif;margin:0;padding:24px 0",
      "max-width:480px;background-color:#ffffff;padding:24px",
      "font-size:14px;line-height:24px;font-family:&#x27;IBM Plex Mono&#x27;, Menlo, Consolas, monospace;margin:0 0 24px",
      '<span style="color:#ff2d8a">[</span> dialed<span style="color:#6e6e64">.run</span> <span style="color:#ff2d8a">]</span>',
      "font-size:16px;line-height:24px;margin:0 0 24px",
      "background-color:#ff2d8a;border-radius:999px;color:#0b0b0e;font-size:16px;font-weight:600;padding:12px 24px",
      "font-size:14px;line-height:20px;color:#4e4e44;margin:24px 0 0",
      "border-color:#dcdbd2;margin:24px 0",
      "font-size:12px;line-height:18px;color:#6e6e64;margin:0",
      'style="color:#4e4e44;text-decoration-line:none;text-decoration:underline"',
    ]) {
      expect(reminder().html, style).toContain(style);
    }
  });

  it("sets an email's lines one to a line, with a break between each and none before the first", () => {
    const made = renderEmail(
      {
        kind: "api_token_created",
        tokenId: "t1",
        name: "Build script",
        scope: "everything",
        createdAt: "Fri Jan 15, 08:00 UTC",
      },
      { origin: ORIGIN },
    );
    expect(made.html).toContain(
      "<span>Name: “Build script”</span><span><br/>Reads: Everything</span><span><br/>Created: Fri Jan 15, 08:00 UTC</span><span><br/>Expires: Never</span></p>",
    );
    expect(made.text).toContain(
      "do.\n\nName: “Build script”\nReads: Everything\nCreated: Fri Jan 15, 08:00 UTC\nExpires: Never\n\n",
    );
  });

  it("lists the reset's tokens that still work under their heading, each a link to its revoke (design 346)", () => {
    const template: EmailTemplate = {
      kind: "reset_password",
      url: `${ORIGIN}/account/reset?token=r`,
      tokens: [
        {
          tokenId: "01J0ABCDEFGHJKMNPQRSTVWXYZ",
          name: "BigLongRun build",
          scope: "shared_and_public",
          usedOn: "Oct 2",
        },
        { tokenId: "a b", name: "Blog", scope: "everything" },
      ],
    };
    expect(emailContent(template, { origin: ORIGIN }).list).toStrictEqual({
      heading: "Tokens that still work",
      lead: "These keep reading your runs. Revoke any you don’t know.",
      links: [
        {
          label:
            "Read token “BigLongRun build” · Shared and public only · used Oct 2",
          href: `${ORIGIN}/account/tokens?revoke=01J0ABCDEFGHJKMNPQRSTVWXYZ`,
        },
        {
          label: "Read token “Blog” · Everything · used never",
          href: `${ORIGIN}/account/tokens?revoke=a%20b`,
        },
      ],
      after: "Revoke them in Settings › Account › API tokens.",
    });
    const made = renderEmail(template, { origin: ORIGIN });
    // After the foot, a heading in the body's weight, the lead, the links
    // one to a line with no break before the first, and the closing line.
    expect(made.html).toContain(
      `<p style="font-size:16px;line-height:24px;font-weight:600;margin:24px 0 8px;margin-top:24px;margin-right:0;margin-bottom:8px;margin-left:0">Tokens that still work</p>`,
    );
    expect(made.html).toContain(
      `<span><a href="${ORIGIN}/account/tokens?revoke=01J0ABCDEFGHJKMNPQRSTVWXYZ" style="color:#0b0b0e;text-decoration-line:none;text-decoration:underline" target="_blank">Read token “BigLongRun build” · Shared and public only · used Oct 2</a></span><span><br/><a`,
    );
    expect(made.text).toContain(
      [
        "changes.",
        "",
        "Tokens that still work",
        "",
        "These keep reading your runs. Revoke any you don’t know.",
        "",
      ].join("\n"),
    );
    expect(made.text).toContain(
      "Revoke them in Settings › Account › API tokens.\n\n",
    );
  });

  it("gives a reset with no tokens no list", () => {
    for (const tokens of [undefined, []]) {
      const made = renderEmail(
        {
          kind: "reset_password",
          url: `${ORIGIN}/account/reset?token=r`,
          ...(tokens !== undefined && { tokens }),
        },
        { origin: ORIGIN },
      );
      expect(made.text).not.toContain("Tokens that still work");
      expect(made.html).not.toContain("margin:24px 0 8px");
    }
  });

  it("gives the reason line to the optional email only", () => {
    const verify = renderEmail(
      { kind: "verify_email", url: `${ORIGIN}/account/verify?token=t` },
      { origin: ORIGIN },
    );
    expect(verify.text).not.toContain("You get this because");
    expect(
      verify.text.endsWith(
        [
          `dialed.run · Privacy policy [${ORIGIN}/privacy] · Terms`,
          `[${ORIGIN}/terms] · Copyright [${ORIGIN}/copyright]`,
        ].join("\n"),
      ),
    ).toBe(true);
    // A template with no reason renders no reason paragraph at all — not an
    // empty one. Both the (absent) reason line and the real footer line
    // share FOOTER_STYLE, so a stray empty paragraph would show up as a
    // second copy of its inline style in the HTML.
    const footerStyle =
      "font-size:12px;line-height:18px;color:#6e6e64;margin:0";
    expect(verify.html.split(footerStyle).length - 1, verify.html).toBe(1);
    // The reminder genuinely has a reason, so it carries two.
    expect(reminder().html.split(footerStyle).length - 1).toBe(2);
  });

  it("sets no appeal deadline and promises no second moderator (round 27)", () => {
    // The owner's call: an appeal has no deadline, and there is one
    // moderator, so neither notice may say otherwise.
    const notices = [
      emailContent(
        { kind: "account_closed", reason: "spam" },
        { origin: ORIGIN, unsubscribe: UNSUBSCRIBE },
      ),
      emailContent(
        { kind: "content_removed", subject: "photo", reason: "spam" },
        { origin: ORIGIN, unsubscribe: UNSUBSCRIBE },
      ),
    ];
    for (const notice of notices) {
      const words = `${notice.body} ${notice.foot ?? ""}`;
      expect(words).not.toMatch(/\bdays?\b|\bwithin\b|different moderator/iu);
    }
  });

  it("draws no foot where there is nothing to say (a reopen with no username)", () => {
    const told = renderEmail({ kind: "account_reopened" }, { origin: ORIGIN });
    const untold = renderEmail(
      { kind: "account_reopened", hasUsername: false },
      { origin: ORIGIN },
    );
    // One paragraph fewer, not an empty one.
    expect(told.html.split("<p").length - untold.html.split("<p").length).toBe(
      1,
    );
    expect(told.text).toContain("Your username is still yours.");
    expect(untold.text).not.toContain("username");
  });

  it("draws no button where the board draws none (the ban email)", () => {
    const closed = renderEmail(
      { kind: "account_closed", reason: "spam" },
      { origin: ORIGIN },
    );
    expect(closed.html).not.toContain("background-color:#ff2d8a");
    expect(closed.text).not.toContain(`${ORIGIN}/auth/login`);
    expect(reminder().html).toContain("background-color:#ff2d8a");
  });
});
