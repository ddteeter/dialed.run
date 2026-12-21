import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { JSX } from "react";

import {
  ACCESS_CONFIRM_HOURS,
  ACCESS_NOTE_COUNT_FROM,
  ACCESS_NOTE_MAX,
  regionCopy,
} from "../../../../lib/contracts/access";
import { requestAccessSchema } from "../../../../lib/contracts";
import { TURNSTILE_ACTIONS } from "../../../../lib/turnstile-actions";
import {
  FormElement,
  Icon,
  Mono,
  TextField,
  useFormSubmit,
  useIdempotencyKey,
  useTurnstileToken,
} from "../../../../ui";
import type { FieldProps } from "../../../../ui";
import {
  SignedOutPanel,
  SignedOutReceipt,
} from "../../../../ui/SignedOutPanel";
import { TurnstileFormEnd } from "../../../../ui/TurnstileFormEnd";
import type { AccessRequestResult } from "../access";

/**
The board's inline link: ink, bold, underlined — never pink.
*/
function inlineLinkClass() {
  const classes = "font-bold text-ink underline underline-offset-4";
  return classes;
}

/**
 * Au5's receipt (round 26 #20): "You're on the list", the same for a new,
 * a repeated and a registered address — it reveals nothing. Shown once
 * the ask's confirm link is opened (`AccessConfirm`).
 *
 * From a blocked state (owner, 2026-10-18; design-deltas item 69) the
 * request is kept all the same, and the receipt says only that sign-up is
 * not open there yet: no "Create an account", which would be refused.
 */
export function OnTheList({
  email,
  isFromBlockedRegion,
}: Readonly<{ email: string; isFromBlockedRegion: boolean }>): JSX.Element {
  if (isFromBlockedRegion) {
    return (
      <SignedOutReceipt kicker="On the list" title="You're on the list">
        <p className="m-0 text-body">{regionCopy().waitlist}</p>
      </SignedOutReceipt>
    );
  }
  return (
    <SignedOutReceipt kicker="On the list" title="You're on the list">
      <p className="m-0 text-body">
        When there&apos;s room, we&apos;ll email a code to{" "}
        <strong>{email}</strong>. There&apos;s nothing else to do until then.
      </p>
      <p className="m-0 pt-4 text-body text-quiet">
        Have a code after all?{" "}
        <Link
          data-target="inline"
          to="/auth/signup"
          className={inlineLinkClass()}
        >
          Create an account
        </Link>
      </p>
    </SignedOutReceipt>
  );
}

/**
 * What the form answers once it is sent (owner, 2026-11-21): the ask
 * waits on the link sent to the address, and counts once it is opened.
 * The same for every address, so it reveals nothing. Au4's frame, with
 * R62·357's two sentences.
 */
function CheckYourEmail({ email }: Readonly<{ email: string }>): JSX.Element {
  return (
    <SignedOutPanel heading="Check your email">
      <div data-part="check-email" className="flex flex-col gap-5">
        <p className="m-0 text-lead">
          We sent a link to <strong>{email}</strong>. Open it to hold your place
          on the list. It lasts {ACCESS_CONFIRM_HOURS} hours.
        </p>
      </div>
    </SignedOutPanel>
  );
}

/**
 * Round 28 #9's back link: the pack's `back` glyph and the destination's
 * name, above the heading — never "‹".
 */
function BackToSignUp(): JSX.Element {
  return (
    <Link
      to="/auth/signup"
      className="target inline-flex items-center gap-1 self-start font-semibold text-quiet no-underline"
    >
      <Icon name="back" size={20} />
      Create an account
    </Link>
  );
}

/**
The id the note's field points its description at.
*/
export function noteCounterId() {
  return "note-counter";
}

/**
The counter's words: a count, as round 28 #9 draws it.
*/
function counted(length: number): string {
  return `${String(length)} / ${String(ACCESS_NOTE_MAX)}`;
}

/**
 * What a change of the note's length announces (round 29 #8): only the
 * moment it reaches 120 and the moment it passes 140, so a screen reader
 * does not hear every keystroke. Crossing, not landing: a paste that jumps
 * past either mark says so too, and typing on beyond it says nothing.
 */
export function noteAnnouncement(
  before: number,
  after: number,
): string | undefined {
  const isReaching =
    before < ACCESS_NOTE_COUNT_FROM && after >= ACCESS_NOTE_COUNT_FROM;
  const isPassing = before <= ACCESS_NOTE_MAX && after > ACCESS_NOTE_MAX;
  return isReaching || isPassing ? counted(after) : undefined;
}

/**
 * The note's counter, from 120 of its 140 characters (round 28 #9; round
 * 29 #8): right-aligned under the field, a count so mono, `--muted` and
 * no hue while it is only near the limit — getting near isn't a failure —
 * and ink, semibold, once past it. Not a live region: the field's
 * `aria-describedby` names it, and the form's one status region says it
 * at 120 and 141 (`noteAnnouncement`).
 */
export function NoteCounter({
  length,
}: Readonly<{ length: number }>): JSX.Element | undefined {
  if (length < ACCESS_NOTE_COUNT_FROM) return undefined;
  const tone =
    length > ACCESS_NOTE_MAX ? "font-semibold text-ink" : "text-muted";
  return (
    <span id={noteCounterId()} className="self-end">
      <Mono step="xs" className={tone}>
        {counted(length)}
      </Mono>
    </span>
  );
}

/**
 * The note's field props, its description naming the counter while the
 * counter shows — after the field's own message, when it has one.
 */
export function withCounter(props: FieldProps, length: number): FieldProps {
  if (length < ACCESS_NOTE_COUNT_FROM) return props;
  const described = props["aria-describedby"];
  return {
    ...props,
    "aria-describedby":
      described === undefined
        ? noteCounterId()
        : `${described} ${noteCounterId()}`,
  };
}

/**
 * Au5 · Request access (task 126, ACC-5; round 26 #20, round 28 #9): an
 * email and a one-line optional note, Turnstile directly above the
 * primary (round 27 #12), and the one receipt. One key for the mount
 * (law 8b, #1280): a retry after a lost answer keeps one ask and sends
 * one link. The form is gone once it is sent, so the key never rotates.
 */
export function RequestAccess({
  siteKey,
  request,
}: Readonly<{
  siteKey: string | undefined;
  request: (input: {
    data: {
      email: string;
      note: string;
      idempotencyKey: string;
      turnstileToken?: string | undefined;
    };
  }) => Promise<AccessRequestResult>;
}>): JSX.Element {
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  // A token works once: each request takes it, and the widget answers again.
  const turnstile = useTurnstileToken();
  const { idempotencyKey } = useIdempotencyKey();
  const [outcome, setOutcome] = useState<AccessRequestResult>();
  const form = useFormSubmit({
    schema: requestAccessSchema(),
    action: (values) =>
      request({
        data: { ...values, idempotencyKey, turnstileToken: turnstile.take() },
      }),
    successMessage: "Request sent.",
    labels: { email: "Email", note: "Note · optional" },
    onSuccess: setOutcome,
  });

  if (outcome?.status === "sent") return <CheckYourEmail email={email} />;
  return (
    <SignedOutPanel heading="Request access" notice={<BackToSignUp />}>
      <FormElement
        form={form}
        dataPart="form"
        onSubmit={() => {
          void form.submit({ email, note });
        }}
      >
        <p className="m-0 text-body">
          We&apos;re letting runners in a few at a time. Leave your email and
          we&apos;ll send a code when there&apos;s room.
        </p>
        <TextField
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          field={form.field}
          error={form.fieldErrors.email}
        />
        <div className="flex flex-col gap-2">
          <TextField
            name="note"
            label="Note · optional"
            hint="Where you run, or who sent you. One line."
            value={note}
            onChange={(next) => {
              const said = noteAnnouncement(note.length, next.length);
              if (said !== undefined) form.announce(said);
              setNote(next);
            }}
            field={(name, id) => withCounter(form.field(name, id), note.length)}
            error={form.fieldErrors.note}
          />
          <NoteCounter length={note.length} />
        </div>
        <TurnstileFormEnd
          form={form}
          refusal={outcome}
          onRetryRefusal={() => {
            void form.submit({ email, note });
          }}
          siteKey={siteKey}
          action={TURNSTILE_ACTIONS.requestAccess}
          turnstile={turnstile}
          label="Send request"
          pendingLabel="Sending"
        />
      </FormElement>
    </SignedOutPanel>
  );
}
