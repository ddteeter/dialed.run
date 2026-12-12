/**
 * `POST /api/access-requests` (round 31, design 187, #367): the marketing
 * site's M5 form, posted cross-site to the app host. Public stays
 * invite-only (D-173), so this is the public way in.
 *
 * The request goes through `requestAccess`, the same call Au5 makes.
 * Turnstile, the per-visitor limit, the region gate (design 144), the
 * confirm link and the same-answer rule are all its, so this file adds no
 * rule of its own. It
 * reads a form, names the host the challenge was solved on, and turns
 * `requestAccess`'s answer into one of round 31's 303s.
 */
import type { PrimaryCoreDb } from "../../../env";
import { z } from "zod";

import { requestAccessSchema } from "../../../lib/contracts";
import {
  blockedRegionOf,
  turnstileTokenSchema,
} from "../../../lib/contracts/access";
import { MARKETING_HOST, MARKETING_INVITE_URL } from "../../../lib/marketing";
import type { EmailDeps } from "../../email";
import type { TurnstileAttempt, TurnstileVerdict } from "../../ops/edge";
import { turnstileAttempt } from "../../ops/edge";
import type { LimitsPosture } from "../../ops/limits";
import type { Background } from "../verification";
import { requestAccess } from "./access";

/**
 * M5's fields, form-encoded. The note is optional on the wire because M5
 * draws email alone, and round 31 leaves sending it to the marketing repo.
 * The token is Turnstile's own field name.
 */
function formSchema() {
  return requestAccessSchema().extend({
    note: requestAccessSchema().shape.note.default(""),
    // Longer than any token, or not text: no token, which the challenge
    // refuses.
    "cf-turnstile-response": turnstileTokenSchema.catch(undefined),
  });
}

/**
 * The error codes the marketing site's `/invite` draws: round 31's three,
 * and Round 51 · 154.2's `note_too_long`, with which `/invite` keeps both
 * fields and says "Keep it under {cap} characters." under the note.
 */
type InviteError =
  "turnstile" | "invalid_email" | "note_too_long" | "rate_limited";

export interface AccessEndpointDeps {
  /**
  The primary: its abuse limit gates the write (D-123, design 143).
  */
  readonly db: PrimaryCoreDb;
  readonly verify: (attempt: TurnstileAttempt) => Promise<TurnstileVerdict>;
  readonly posture: LimitsPosture;
  /**
  The confirm link's send, after the answer.
  */
  readonly mail: Readonly<{ deps: EmailDeps; background: Background }>;
}

function seeOther(location: string): Response {
  return new Response(undefined, { status: 303, headers: { location } });
}

function inviteError(code: InviteError): Response {
  return seeOther(`${MARKETING_INVITE_URL}?error=${code}`);
}

/**
 * The body as M5's fields, or the code that says why not. Only a note over
 * the cap beside an address that parses is `note_too_long` (Round 51 ·
 * 154.2); a body that isn't a form, a field that's a file and an address
 * that fails Au5's own schema are all `invalid_email`, which stays the
 * email's alone.
 */
async function formOf(
  request: Request,
): Promise<z.infer<ReturnType<typeof formSchema>> | InviteError> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return "invalid_email";
  }
  const parsed = formSchema().safeParse(Object.fromEntries(form));
  if (parsed.success) return parsed.data;
  return parsed.error.issues.every((issue) => isNoteTooLong(issue))
    ? "note_too_long"
    : "invalid_email";
}

/**
 * An issue that is a field over its cap. The note is the only field with
 * one, so with every issue this kind the address parsed and the note is
 * too long; a note that's a file is `invalid_type`, not this.
 */
function isNoteTooLong(issue: z.core.$ZodIssue): boolean {
  return issue.code === "too_big";
}

export async function receiveAccessRequest(
  request: Request,
  deps: AccessEndpointDeps,
): Promise<Response> {
  const form = await formOf(request);
  if (typeof form === "string") return inviteError(form);
  const result = await requestAccess(
    deps.db,
    {
      email: form.email,
      note: form.note,
      // The challenge is solved on the marketing site and posted here, so
      // the host it must name is the marketing site's, not this request's.
      attempt: {
        // The marketing form lives in another repo, and its action is not
        // named here: no action is expected (SA-L07).
        ...turnstileAttempt(form["cf-turnstile-response"], request, undefined),
        hostname: MARKETING_HOST,
      },
      posture: deps.posture,
      blockedRegion: blockedRegionOf(request),
      // M5 sends no key yet (#1462), so each of its requests is new.
      idempotencyKey: undefined,
    },
    deps.verify,
    deps.mail,
  );
  switch (result.status) {
    // Round 51 · 154.1 (#528): a request from a blocked state is taken
    // and gets the same answer, so the answer doesn't reveal the gate.
    // The ask waits on the link it sent; the sent page is the marketing
    // site's to show.
    case "sent": {
      return seeOther(`${MARKETING_INVITE_URL}/sent`);
    }
    case "refused": {
      return inviteError("turnstile");
    }
    case "limited": {
      return inviteError("rate_limited");
    }
  }
}
