import { useEffect } from "react";
import type { JSX, ReactNode } from "react";

import { Mono, PendingLabel } from "../../../ui";

/**
 * A field the link filled (Design 390.2): FROM LINK in MONO.xs at its
 * label's right, and the box's edge in teal, until the runner changes it.
 * The edge is the teal that is text's (`--dialed-text`, which clears
 * contrast on paper), on the field's box but not on a failing one, whose
 * ink edge is the error's mark. A field with no box (the type's chips, a
 * checkbox) carries the tag alone.
 *
 * The wrapper is drawn whether the field is tagged or not, so a tag going
 * never remounts the control and the runner's focus stays put. With no
 * link, the field alone.
 */
export function FromLink({
  isActive,
  isTagged,
  children,
}: Readonly<{
  isActive: boolean;
  isTagged: boolean;
  children: ReactNode;
}>): JSX.Element {
  if (!isActive) return <>{children}</>;
  return (
    <div
      data-part="link-field"
      data-state={isTagged ? "from-link" : undefined}
      className={isTagged ? TAGGED_CLASS : UNTAGGED_CLASS}
    >
      {isTagged ? (
        <Mono step="xs" className="absolute top-0 right-0 text-dialed-text">
          From link
        </Mono>
      ) : undefined}
      {children}
    </div>
  );
}

const UNTAGGED_CLASS = "relative flex flex-col";
const TAGGED_CLASS =
  "relative flex flex-col [&_.field-box:not([data-invalid])]:border-dialed-text";

/**
 * F's hi-viz words (Design 395.3): on paper hi-viz cannot be text, so
 * they sit on an ink chip, an ink block (`data-ground="ink"`) as A1's
 * conditions block is, where `--hiviz-text` is hi-viz. On a dark page
 * they are hi-viz on the page already, so there the chip draws no fill
 * and takes no room, and dark stays as built.
 */
const HIVIZ_CHIP_CLASS =
  "bg-ground px-2 py-1 text-hiviz-text dark:bg-transparent dark:p-0";

function HiVizWords({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <span data-part="hiviz-chip" data-ground="ink" className={HIVIZ_CHIP_CLASS}>
      <Mono step="xs">{children}</Mono>
    </span>
  );
}

/**
 * The link row's [READING] while the page is read (390.2): the pending
 * verb in its breathing brackets, as `PendingLabel` draws every one, in
 * MONO.xs beside the link's box, on its chip (395.3).
 */
export function ReadingMark(): JSX.Element {
  return (
    <span data-part="reading" className="flex items-center">
      <HiVizWords>
        <PendingLabel
          label=""
          pendingLabel="Reading"
          pending
          isReserved={false}
        />
      </HiVizWords>
    </span>
  );
}

/**
The miss band's words (Design 390.3, owner-approved).
*/
export const READ_MISSED = {
  kicker: "Couldn't read the page",
  sentence: "Fill in the rest yourself. The link stays on the piece.",
} as const;

/**
 * The band when the runner is out of reads (a guess for Design 395, the
 * owner's words, 2026-12-01): the page was never asked for, so not 390.3's
 * "Couldn't read the page", and `at` is when their reads come back
 * (`viewerClockDayLabel`).
 */
export function noReadsLeft(at: string): BandWords {
  return {
    kicker: "No reads left",
    sentence: `You can read this link at ${at}, or fill in the rest yourself.`,
  };
}

interface BandWords {
  kicker: string;
  sentence: string;
}

/**
 * One band above F's fields when the link filled nothing and will not
 * (390.3): the read missed (`READ_MISSED`), or the runner is out of reads
 * (`noReadsLeft`). Not a failure of anything the runner did, so not the
 * failure band: no role, no retry (a read is not asked again), and the
 * form's status region says it as it appears, with focus left where it is.
 */
export function ReadMissBand({
  words,
  announce,
}: Readonly<{
  words: BandWords;
  /**
  The form's one status region (`form.announce`).
  */
  announce: (sentence: string) => void;
}>): JSX.Element {
  const said = `${words.kicker}. ${words.sentence}`;
  useEffect(() => {
    announce(said);
  }, [announce, said]);
  return (
    <div
      data-part="read-missed"
      className="flex flex-col items-start gap-3 border border-ink p-4"
    >
      <HiVizWords>{words.kicker}</HiVizWords>
      <span className="text-body">{words.sentence}</span>
    </div>
  );
}
