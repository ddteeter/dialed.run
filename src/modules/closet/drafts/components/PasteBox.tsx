import { useId, useState } from "react";
import type { JSX, ReactNode } from "react";

import {
  ControlFailureBand,
  FormErrorSummary,
  FormStatus,
  Mono,
  SubmitButton,
  TextAreaField,
  useFormSubmit,
  useIdempotencyKey,
} from "../../../../ui";
import { pasteDraftsInput, type PastePress } from "../inputs";
import { linesOf } from "../lines";
import type { PasteOutcome } from "../service";
import { readLinksLabel } from "../view";

/**
 * The button's words (390.4, 390.5): "Read links" over an empty box, and
 * the count of links once there are some, blanks and repeats skipped.
 */
export function readLabel(text: string): string {
  return readLinksLabel(linesOf(text).links.length);
}

/**
 * What a paste leaves in the box, each group under its own words (390.4,
 * and the owner's for the one 390 did not draw, 2026-12-01 and
 * 2026-12-02). A link past the runner's reads is a draft now (395.7), so
 * it leaves nothing here.
 */
function leftOverGroups(outcome: PasteOutcome) {
  return [
    {
      key: "not-links",
      lines: outcome.notLinks,
      heading: (
        <p className="m-0 text-small">
          We couldn&apos;t use these lines. Each one needs a full link, starting
          with https://.
        </p>
      ),
    },
    {
      key: "no-room",
      lines: outcome.noRoom,
      heading: (
        <>
          <p className="m-0 text-small font-semibold">These didn&apos;t fit.</p>
          <p className="m-0 text-small">
            We read 50 links at a time and keep up to 100 drafts. If you have
            100, add some to your closet or remove some first, then try these
            again.
          </p>
        </>
      ),
    },
  ].filter((group) => group.lines.length > 0);
}

function LeftOver({
  outcome,
}: Readonly<{ outcome: PasteOutcome | undefined }>): ReactNode {
  if (outcome === undefined) return undefined;
  return leftOverGroups(outcome).map((group) => (
    <div key={group.key} data-part={group.key} className="flex flex-col gap-1">
      {group.heading}
      <ul role="list" className="m-0 flex list-none flex-col gap-1 p-0">
        {group.lines.map((line) => (
          <li key={line} className="truncate text-quiet">
            <Mono step="md">{line}</Mono>
          </li>
        ))}
      </ul>
    </div>
  ));
}

/**
 * What the status says once a paste lands: the owner's "1 draft added."
 * and "N drafts added." (2026-12-01), and for a paste that drafted
 * nothing, every link already a draft, "No new drafts added."
 * (2026-12-24), since "0 drafts added" sounds like a failure.
 */
function draftsAdded(drafted: number): string {
  if (drafted === 0) return "No new drafts added.";
  return drafted === 1 ? "1 draft added." : `${String(drafted)} drafts added.`;
}

/**
 * The bulk paste's entry (Design 390.4 4a; P2.5's lead, 390.5): the
 * "Product links" box and its button. A paste drafts what it can read;
 * every line it could not take stays in the box, under why, for the
 * runner to fix or read again.
 *
 * **At 100 drafts the button is off** (owner, 2026-12-02): `aria-disabled`
 * with the sentence that says why as its description, never `disabled`,
 * and the press does nothing. The box stays editable.
 */
export function PasteBox({
  paste,
  onPasted,
  isFull,
  children,
}: Readonly<{
  paste: (press: PastePress) => Promise<PasteOutcome>;
  onPasted: (outcome: PasteOutcome) => void | Promise<void>;
  /**
  The runner holds `OPEN_DRAFTS_CAP` drafts already.
  */
  isFull: boolean;
  /**
  What sits between the heading and the box: P2.5's sentence.
  */
  children?: ReactNode;
}>): JSX.Element {
  const [text, setText] = useState("");
  const [outcome, setOutcome] = useState<PasteOutcome | undefined>();
  const fullId = useId();
  // One per press (law 8b; #1407): resent by Try again, and a new one once
  // a paste lands, since the box then takes the next.
  const { idempotencyKey, rotate } = useIdempotencyKey();
  const form = useFormSubmit({
    schema: pasteDraftsInput,
    action: (values) => paste(values),
    successMessage: (done) => draftsAdded(done.drafted),
    onSuccess: async (done) => {
      rotate();
      setOutcome(done);
      setText([...done.notLinks, ...done.noRoom].join("\n"));
      await onPasted(done);
    },
  });
  return (
    <form
      method="post"
      ref={form.formRef}
      noValidate
      data-part="paste-box"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!isFull) void form.submit({ text, idempotencyKey });
      }}
    >
      <FormStatus>{form.status}</FormStatus>
      <FormErrorSummary
        rows={form.summaryRows}
        onFocusField={form.focusField}
        summaryRef={form.summaryRef}
      />
      {children}
      <TextAreaField
        name="text"
        label="Product links"
        rows={8}
        placeholder="https://"
        hint="One link per line, up to 50."
        value={text}
        onChange={setText}
        field={form.field}
        error={form.fieldErrors.text}
      />
      <LeftOver outcome={outcome} />
      <ControlFailureBand
        failure={
          form.failure && {
            kicker: "Nothing read",
            message: form.failure.message,
          }
        }
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      <SubmitButton
        label={readLabel(text)}
        pendingLabel="Reading"
        pending={form.pending}
        tone="ink"
        off={isFull ? { describedBy: fullId } : undefined}
      />
      {isFull && (
        <p id={fullId} className="m-0 text-small">
          You have 100 drafts. Add or remove some first.
        </p>
      )}
    </form>
  );
}
