import type { JSX } from "react";
import { useCallback, useRef, useState } from "react";

import { ReportSheet, type ReportSubject } from "./ReportSheet";

/**
 * The foot link's words, from the round-22 frames: D's *"Report this
 * entry"* and H's *"Report or block @rk_miles"* — a profile is the one
 * subject W1 offers the block on, so its link says so.
 */
function reportLabel(subject: ReportSubject): string {
  return subject.type === "profile"
    ? `Report or block ${subject.label}`
    : "Report this entry";
}

/**
 * The "Report" control and the sheet it opens, as one thing a route can
 * hand to a screen it does not own.
 *
 * **Why this exists at all is a boundary, not a preference.** W1 belongs
 * on entries and profiles, which live in `modules/feed` — and
 * dependency-cruiser forbids one module's component deep-importing
 * another's, while the `modules/safety` barrel reaches D1 and would drag
 * drizzle into the client bundle if a component pulled it. So the route
 * composes this and passes it down as a node, and `EntryDetail` renders
 * whatever it is given without knowing what a report is.
 *
 * **The decisions live here rather than in the route**, because a route
 * may not branch (`server-functions-are-glue`) and a decision there is
 * one no test can reach. There are two: whether to offer reporting at
 * all, and whether to offer the block alongside it.
 *
 * **Report waits for a confirmed address** (round 26 #11; SAF-15, seam
 * 7). The link draws at full strength and opens W1 for everyone, and the
 * server decides: its refusal opens the root's "Confirm your email first"
 * (D-113) over a W1 left as it was — never "Report sent." A page's own
 * answer about the address is as old as its loader, so it is never what
 * decides.
 *
 * **It can be open on arrival** (`isAsked`, #2164): the page's address
 * asked for the sheet. Closing it unfiled is answered once
 * (`onAnswered`), so the page can take the ask off its address and a
 * reload shows the page. A report that was filed is not: a new address
 * loads the page again, and the entry, hidden from its reporter now, would
 * turn them away the moment they sent it.
 */
export function ReportAffordance({
  subject,
  viewerId,
  fileReport,
  blockRunner,
  isAsked = false,
  onAnswered,
}: Readonly<{
  subject: ReportSubject;
  /**
  Absent when signed out.
  */
  viewerId?: string | undefined;
  fileReport: Parameters<typeof ReportSheet>[0]["fileReport"];
  /**
   * A profile's "Block without reporting" (R55·214); absent on an entry.
   */
  blockRunner?: Parameters<typeof ReportSheet>[0]["blockRunner"];
  /**
  Whether the page's address asked for the sheet.
  */
  isAsked?: boolean | undefined;
  /**
  The asked-for sheet was closed with nothing filed.
  */
  onAnswered?: (() => void) | undefined;
}>): JSX.Element | undefined {
  const [isOpen, setIsOpen] = useState(isAsked);
  const owedRef = useRef(isAsked);
  // New on every close, so each one moves focus. A sent report closes
  // twice: once from the form, with the sheet still over the page and the
  // link unable to take focus, and once when the sheet has shut.
  const [lastClose, setLastClose] = useState<object>();
  const linkRef = useCallback(
    (node: HTMLButtonElement | null) => {
      // The page stays where it was, rather than scrolling to its foot.
      if (lastClose !== undefined) node?.focus({ preventScroll: true });
    },
    [lastClose],
  );
  // Flips on every opening, and keys the sheet by it: every report starts
  // from an empty sheet, so ✕ really is "discard" (round 22, item 21)
  // rather than "hide what you had chosen until next time". A flip is
  // enough — the key only has to differ from the last opening's. A count
  // could run either way unobserved, and a flip with a starting value
  // could start from either; this one starts unset.
  const [generation, setGeneration] = useState<boolean>();

  // Signed out, or looking at your own: no report control. Reporting your
  // own entry does nothing, and offering it reads as a bug — while a
  // signed-out reporter has no identity for the distinct-reporter count
  // to be counted against, which is the rule the whole threshold rests on.
  //
  // No `authorId !== undefined` in front of the second arm. `viewerId` is
  // known defined by the first, so an absent author can never equal it —
  // the extra check was a condition no input could make false on its own.
  if (viewerId === undefined || subject.authorId === viewerId) return undefined;

  function close(): void {
    if (owedRef.current) {
      owedRef.current = false;
      onAnswered?.();
    }
    setIsOpen(false);
    // A sheet the link opened gives focus back to it. One open on arrival
    // has nowhere to give it back to, so the link gets it either way.
    setLastClose({});
  }

  return (
    <>
      {/* A text link at the foot of D and H (round 22, items 10, 12 and
          21): small, --label, underlined — never a button-shaped thing a
          reader might take for part of the entry. */}
      <button
        ref={linkRef}
        type="button"
        className="target cursor-pointer self-start border-none bg-transparent p-0 py-3 text-small text-label underline underline-offset-4"
        onClick={() => {
          setGeneration((previous) => previous !== true);
          setIsOpen(true);
        }}
      >
        {reportLabel(subject)}
      </button>
      <ReportSheet
        key={String(generation)}
        open={isOpen}
        // `ReportSheet` calls `onFiled` and then `onClose` on success, so
        // the closing is `close`'s alone, and `onFiled` only settles the
        // ask. A screen that wants to refresh after a report takes that up
        // with `ReportSheet` directly.
        onClose={close}
        subject={subject}
        // A block needs somebody to block. An entry report names the
        // entry, not its author, so the checkbox is offered only where
        // the subject IS a person — the same rule `fileReport` enforces
        // on the write side.
        canBlock={subject.type === "profile" && subject.authorId !== undefined}
        fileReport={fileReport}
        blockRunner={blockRunner}
        onFiled={() => {
          owedRef.current = false;
        }}
      />
    </>
  );
}
