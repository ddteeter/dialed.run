import { useState } from "react";
import type { JSX, ReactNode } from "react";

import {
  ControlFailureBand,
  FormErrorSummary,
  FormStatus,
  Mono,
  SubmitButton,
  TextAreaField,
  useFormSubmit,
} from "../../../../ui";
import { viewerClockDayLabel } from "../../../../lib/dates";
import { nowSeconds } from "../../../../lib/now";
import { pasteDraftsInput } from "../inputs";
import { linesOf } from "../lines";
import type { PasteAnswer } from "../service";

/**
 * The button's words (390.4, 390.5): "Read links" over an empty box, and
 * the count of links once there are some, blanks and repeats skipped.
 */
export function readLabel(text: string): string {
  const count = linesOf(text).links.length;
  if (count === 0) return "Read links";
  return count === 1 ? "Read 1 link" : `Read ${String(count)} links`;
}

/**
 * What a paste leaves in the box, each group under its own words (390.4,
 * and the owner's for the two 390 did not draw, 2026-12-01).
 */
function leftOverGroups(outcome: PasteAnswer) {
  const noReads = outcome.noReadsLeft;
  return [
    {
      key: "not-links",
      lines: outcome.notLinks,
      heading: <p className="m-0 text-small">These lines aren&apos;t links.</p>,
    },
    {
      key: "no-reads",
      lines: noReads?.lines ?? [],
      // The reads are a 24-hour window from the first, so the time is the
      // window's end on the runner's clock (owner, 2026-12-01, on #1421).
      heading: noReads && (
        <>
          <Mono step="xs">No reads left</Mono>
          <p className="m-0 text-small">
            You can read these at{" "}
            {viewerClockDayLabel(noReads.until, outcome.viewer, nowSeconds())},
            or add them by hand.
          </p>
        </>
      ),
    },
    {
      key: "no-room",
      lines: outcome.noRoom,
      heading: (
        <>
          <p className="m-0 text-small font-semibold">These didn&apos;t fit.</p>
          <p className="m-0 text-small">
            Up to 50 a paste, and 100 drafts at once. Add or clear some, then
            read these.
          </p>
        </>
      ),
    },
  ].filter((group) => group.lines.length > 0);
}

function LeftOver({
  outcome,
}: Readonly<{ outcome: PasteAnswer | undefined }>): ReactNode {
  if (outcome === undefined) return undefined;
  return leftOverGroups(outcome).map((group) => (
    <div key={group.key} data-part={group.key} className="flex flex-col gap-1">
      {group.heading}
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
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
 * The bulk paste's entry (Design 390.4 4a; P2.5's lead, 390.5): the
 * "Product links" box and its button. A paste drafts what it can read;
 * every line it could not take stays in the box, under why, for the
 * runner to fix or read again.
 */
export function PasteBox({
  paste,
  onPasted,
  children,
}: Readonly<{
  paste: (text: string) => Promise<PasteAnswer>;
  onPasted: (outcome: PasteAnswer) => void | Promise<void>;
  /**
  What sits between the heading and the box: P2.5's sentence.
  */
  children?: ReactNode;
}>): JSX.Element {
  const [text, setText] = useState("");
  const [outcome, setOutcome] = useState<PasteAnswer | undefined>();
  const form = useFormSubmit({
    schema: pasteDraftsInput,
    action: (values) => paste(values.text),
    successMessage: (done) =>
      done.drafted === 1
        ? "1 draft added."
        : `${String(done.drafted)} drafts added.`,
    onSuccess: async (done) => {
      setOutcome(done);
      setText(
        [
          ...done.notLinks,
          ...(done.noReadsLeft?.lines ?? []),
          ...done.noRoom,
        ].join("\n"),
      );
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
        void form.submit({ text });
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
      />
    </form>
  );
}
