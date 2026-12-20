/**
 * The only sender (seam 2 of docs/tasks/125-129): every email the app
 * sends goes through `deliverEmail`, and only this module holds the
 * `EMAIL` binding.
 */
import { eq } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import { z } from "zod";

import { user } from "../../db/schema-auth";
import { env } from "../../env";
import { APPEAL_ADDRESS, CONTACT_ADDRESS } from "../../lib/contracts/contact";
import {
  requiresConfirmedAddress,
  preferenceFor,
  type EmailKind,
  type EmailPayload,
  type EmailRecipient,
} from "../../lib/contracts/email";
import { textUpTo } from "../../lib/sized";
import { checkReceipt } from "../ops/limits";
import type { EmailReceipt } from "../ops/outbox";
import { isEmailWanted } from "./preferences";
import { renderEmail } from "./render";
import { unsubscribeUrl } from "./unsubscribe";

type Db = ReturnType<typeof drizzle>;

/**
 * Who every email is from — round 26's "FROM dialed.run
 * <hello@dialed.run>". The address's domain has to be onboarded to
 * Cloudflare Email Sending before anything leaves (the deployment plan's).
 */
export const EMAIL_FROM = { name: "dialed.run", email: CONTACT_ADDRESS };

/**
 * The emails whose reply should not go to the From address: the
 * moderation notices, whose reply is an appeal (decision D-73 — "Reply to
 * this email to appeal"), so it goes to the inbox D4 and the terms name
 * for appeals. Every other email's reply goes to the From address, which
 * needs nothing set.
 *
 * Sent as the Workers API's `replyTo` field: Cloudflare refuses a
 * `Reply-To` in `headers` with `E_HEADER_USE_API_FIELD`
 * (https://developers.cloudflare.com/email-service/reference/headers/).
 */
const REPLY_TO: Partial<Record<EmailKind, string>> = {
  content_removed: APPEAL_ADDRESS,
  account_closed: APPEAL_ADDRESS,
  account_reopened: APPEAL_ADDRESS,
  // Round 64: a reply asks the Desk for a new link, or says the age was wrong.
  deletion_link: APPEAL_ADDRESS,
  account_closed_age: APPEAL_ADDRESS,
};

/**
 * What sending needs from the platform, as one parameter so a test hands
 * in a fake binding and an origin rather than reaching the real ones.
 */
export interface EmailDeps {
  readonly send: (message: EmailMessageBuilder) => Promise<unknown>;
  /**
  The app's public origin, which every link in an email starts with.
  */
  readonly origin: string;
  /**
   * The secret the unsubscribe link is signed with (`UNSUBSCRIBE_SECRET`).
   * Absent, no link can be built, so no optional email goes.
   */
  readonly secret: string | undefined;
}

/**
 * The real binding and vars. `bindings` is a parameter so the one decision
 * here — no origin, no send — can be tested; a test cannot unset a var
 * inside the isolate.
 */
export function emailDepsFromEnv(
  bindings: Readonly<{
    EMAIL: { send: EmailDeps["send"] };
    BETTER_AUTH_URL?: string | undefined;
    UNSUBSCRIBE_SECRET?: string | undefined;
  }> = env,
): EmailDeps {
  const origin = bindings.BETTER_AUTH_URL;
  // A link with no origin goes nowhere; better to fail the send, which
  // is reported and retried, than to mail a runner a relative URL.
  // `/api/health` names the missing var too.
  if (origin === undefined) throw new Error("BETTER_AUTH_URL is not set");
  return {
    send: (message) => bindings.EMAIL.send(message),
    origin,
    secret: bindings.UNSUBSCRIBE_SECRET,
  };
}

/**
 * Where an email goes. A runner is looked up now rather than when the
 * email was owed, so an address changed in between is the one written to.
 * `isVerified` is the discriminant: only a confirmed runner carries the id
 * optional mail needs.
 */
type Recipient =
  | {
      readonly isVerified: true;
      readonly userId: string;
      readonly address: string;
    }
  | { readonly isVerified: false; readonly address: string };

async function recipientOf(
  db: Db,
  to: EmailRecipient,
): Promise<Recipient | undefined> {
  if ("address" in to) return { isVerified: false, address: to.address };
  const [row] = await db
    .select({ email: user.email, isVerified: user.emailVerified })
    .from(user)
    .where(eq(user.id, to.userId))
    .limit(1);
  if (row === undefined) return undefined;
  return row.isVerified
    ? { isVerified: true, userId: to.userId, address: row.email }
    : { isVerified: false, address: row.email };
}

/**
 * The unsubscribe link for an optional email (none for a transactional
 * one), or `"skip"` when the optional email must not go.
 *
 * Optional mail goes only to a runner with a confirmed address who has not
 * switched it off: an unconfirmed address may not be theirs (round 26 #11
 * — "anything that trusts the address waits").
 */
async function optionalMail(
  db: Db,
  recipient: Recipient,
  payload: EmailPayload,
  deps: EmailDeps,
): Promise<"skip" | { readonly unsubscribe?: string }> {
  // `{}` rather than `{ unsubscribe: undefined }`: the caller only ever
  // destructures the key, and the two are indistinguishable at every read —
  // an explicit `undefined` value here was a mutant no input could kill.
  const preference = preferenceFor(payload.template.kind);
  if (preference === undefined) return {};
  if (
    !recipient.isVerified ||
    // No secret, no link — and optional mail without its unsubscribe link
    // does not go (fail closed; `/api/health` names the secret).
    deps.secret === undefined ||
    deps.secret === "" ||
    !(await isEmailWanted(db, recipient.userId, preference))
  )
    return "skip";
  return {
    unsubscribe: await unsubscribeUrl(
      deps.origin,
      deps.secret,
      recipient.userId,
      preference,
    ),
  };
}

/**
 * The longest a sent message's id is kept: past the 998 characters a
 * header line may be (RFC 5322).
 */
const MESSAGE_ID_MAX = 1024;

/**
 * The sender's answer, as far as anything here reads it. The binding
 * types it; a fake or a future binding may not, so it is parsed. An
 * answer that does not parse is a sent email with no id to record.
 */
const sendResultSchema = z.object({
  messageId: textUpTo(MESSAGE_ID_MAX),
});

type Sent =
  | { readonly status: "sent"; readonly messageId: string | undefined }
  | { readonly status: "skipped" };

/**
 * What the sender throws when it will not send to this address (SA-L22,
 * design 244). Cloudflare's send throws an `Error` with a `code`; these two
 * are the codes one address can earn on its own: it is on the suppression
 * list (it bounced, or its owner marked our mail as spam), or validation
 * refuses the message to it. An owed email refused this way has an end
 * (`ops/outbox`). Every other code is the deployment's or the moment's (a
 * binding or plan that allows no such recipient, a limit, a failed
 * delivery) and is thrown on, to be retried.
 * https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
 * (read 2026-11-18)
 */
const refusedSendSchema = z.object({
  code: z.enum(["E_RECIPIENT_SUPPRESSED", "E_VALIDATION_ERROR"]),
});

interface RefusedSend {
  readonly status: "refused";
  readonly code: string;
}

async function send(
  db: Db,
  payload: EmailPayload,
  deps: EmailDeps,
): Promise<Sent> {
  const recipient = await recipientOf(db, payload.to);
  if (recipient === undefined) return { status: "skipped" };
  // A runner's own notice waits for an address they proved (SA-M28); a
  // typed address is never a runner's, so this reads the payload's `to`.
  const isRunnersUnconfirmed = "userId" in payload.to && !recipient.isVerified;
  if (isRunnersUnconfirmed && requiresConfirmedAddress(payload.template.kind)) {
    return { status: "skipped" };
  }
  const optional = await optionalMail(db, recipient, payload, deps);
  if (optional === "skip") return { status: "skipped" };
  const { unsubscribe } = optional;
  const email = renderEmail(payload.template, {
    origin: deps.origin,
    unsubscribe,
  });
  // Cloudflare accepts only an allowlist of headers (the threading,
  // `List-*`, display and `Auto-Submitted` families) plus any `X-` header,
  // and refuses the rest with `E_HEADER_NOT_ALLOWED`. It generates
  // `Message-ID`, `Date` and the other platform headers itself and refuses
  // those too; `From`, `To`, `Subject` and `Reply-To` must use their API
  // fields (`E_HEADER_USE_API_FIELD`). So nothing here can make a retried
  // send collapse into the first: Cloudflare mints each one's Message-ID.
  // https://developers.cloudflare.com/email-service/reference/headers/
  const replyTo = REPLY_TO[payload.template.kind];
  const result = sendResultSchema.safeParse(
    await deps.send({
      from: EMAIL_FROM,
      to: recipient.address,
      subject: email.subject,
      html: email.html,
      text: email.text,
      ...(replyTo !== undefined && { replyTo }),
      ...(unsubscribe !== undefined && {
        headers: {
          "List-Unsubscribe": `<${unsubscribe}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      }),
    }),
  );
  return {
    status: "sent",
    messageId: result.success ? result.data.messageId : undefined,
  };
}

/**
 * Render and send one email. `"skipped"` when there was nothing to send —
 * the runner is gone, or they do not want this kind — and a throw when the
 * send failed, so a caller sending now can say so.
 *
 * An optional email carries `List-Unsubscribe` with one-click (RFC 8058):
 * a mail client's own unsubscribe button POSTs the same signed link.
 *
 * `receipt` is what bounds it, as the email table's row says
 * (`countedBy`): checked, not spent. An owed email takes none here
 * (`deliverOwedEmail`): it was counted when its debt was built.
 */
export async function deliverEmail<E extends EmailPayload>(
  receipt: EmailReceipt<E["template"]["kind"]>,
  db: Db,
  payload: E,
  deps: EmailDeps = emailDepsFromEnv(),
): Promise<"sent" | "skipped"> {
  checkReceipt(receipt);
  const sent = await send(db, payload, deps);
  return sent.status;
}

/**
 * An owed email (the outbox's): answering the sender's `messageId`, which
 * the outbox records on the row — with `sent_at` — before deleting it.
 * That mark is the only duplicate protection an owed email has: the sender
 * takes no idempotency key and sets `Message-ID` itself.
 */
export async function deliverOwedEmail(
  db: Db,
  payload: EmailPayload,
  deps: EmailDeps = emailDepsFromEnv(),
): Promise<Sent | RefusedSend> {
  try {
    return await send(db, payload, deps);
  } catch (error) {
    const refused = refusedSendSchema.safeParse(error);
    if (!refused.success) throw error;
    return { status: "refused", code: refused.data.code };
  }
}
