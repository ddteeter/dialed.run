import { useId, useState } from "react";
import type { JSX } from "react";

import { Mono, Spoken } from "../../../../ui";
import type { WhyNotRow } from "../facts";
import { moreWords, SCREEN_WORDS } from "../words";

/**
 * How many why-nots show before the fold (Round 62, 365: "up to three").
 */
const SHOWN_FIRST = 3;

/**
 * One why-not's answer, in TYPE.small. It is always in the page and hidden
 * while its question is closed, so the question's `aria-controls` never
 * points at nothing.
 */
function Answer({
  id,
  isOpen,
  text,
}: Readonly<{ id: string; isOpen: boolean; text: string }>): JSX.Element {
  return (
    <p id={id} hidden={!isOpen} className="m-0 pb-3 text-small text-quiet">
      {text}
    </p>
  );
}

/**
 * One why-not: a real disclosure. The question is a button that says
 * whether it is open (`aria-expanded`) and names its answer
 * (`aria-controls`). The row is 44 high (`target`). The board's mark, +
 * closed and − open, is drawn in mono and not said: the state is the
 * button's.
 *
 * `onOpen` is told which row is open now: this one, or none when the open
 * row is pressed again. A row told it `takesFocus` (the first one "N more"
 * revealed) takes the focus as it is drawn, then says so through
 * `onFocused`, so it is given the focus once and never again.
 */
function WhyNotItem({
  row,
  takesFocus,
  onFocused,
  openId,
  onOpen,
}: Readonly<{
  row: WhyNotRow;
  takesFocus: boolean;
  onFocused: () => void;
  openId: string | undefined;
  onOpen: (pieceId: string | undefined) => void;
}>): JSX.Element {
  const isOpen = row.pieceId === openId;
  const answerId = useId();
  return (
    <li className="flex flex-col border-t border-hairline">
      <button
        type="button"
        ref={
          takesFocus
            ? (node) => {
                if (node === null) return;
                node.focus();
                onFocused();
              }
            : undefined
        }
        aria-expanded={isOpen}
        aria-controls={answerId}
        onClick={() => {
          onOpen(isOpen ? undefined : row.pieceId);
        }}
        className="target flex w-full cursor-pointer items-center justify-between gap-3 border-none bg-transparent p-0 text-left text-body font-semibold text-ink"
      >
        <span>{row.question}</span>
        <Mono step="md" className="font-normal">
          <span aria-hidden="true">{isOpen ? "−" : "+"}</span>
        </Mono>
      </button>
      <Answer id={answerId} isOpen={isOpen} text={row.answer} />
    </li>
  );
}

/**
 * "▸ N more": the why-nots past the third, behind one ruled, underlined
 * text button. The mark is the board's text mark, drawn and not said; the
 * words are said with their subject, "2 more why-nots", since "2 more" alone
 * names no thing (the owner, 2026-11-27).
 * Nothing when nothing is folded, since a control over an empty set lies.
 * The press hands on the first row it reveals.
 */
function MoreRows({
  folded,
  onUnfold,
}: Readonly<{
  folded: readonly WhyNotRow[];
  onUnfold: (first: WhyNotRow) => void;
}>): JSX.Element | undefined {
  const [first] = folded;
  return first === undefined ? undefined : (
    <button
      type="button"
      onClick={() => {
        onUnfold(first);
      }}
      className="target mt-2 flex cursor-pointer items-center gap-1 border-x-0 border-b-0 border-t border-hairline bg-transparent p-0 text-left text-small font-semibold text-ink underline underline-offset-4"
    >
      <span aria-hidden="true">▸</span>
      <Spoken {...moreWords(folded.length)} />
    </button>
  );
}

/**
 * B2's "Why not the X?" (Round 62, 365): the reasoning for what the Call
 * left out, kept available without turning the answer into a menu. Under
 * the MONO.xs caption, up to three disclosure rows in the order the rows
 * arrive (the closet's group order), one open at a time, and the rest
 * behind "▸ N more".
 *
 * The caption heads a group, so it is a heading (Accessibility Contract
 * 04). With no row there is no caption either.
 *
 * "N more" reveals the rest and goes: 365 draws no way back, and the
 * screen writes no word of its own for one. Focus moves to the first row
 * it revealed, so a keyboard is not left on a button that is gone. The
 * press names that row, and only that press moves focus: a row that comes
 * in later, at any place, takes none.
 */
export function WhyNots({
  rows,
}: Readonly<{ rows: readonly WhyNotRow[] }>): JSX.Element | undefined {
  const [openId, setOpenId] = useState<string>();
  const [isUnfolded, setIsUnfolded] = useState(false);
  const [focusId, setFocusId] = useState<string>();
  const shown = isUnfolded ? rows : rows.slice(0, SHOWN_FIRST);
  return rows.length === 0 ? undefined : (
    <section data-part="why-nots" className="flex flex-col">
      <h2 className="m-0 pb-2 font-normal">
        <Mono step="xs" className="text-label">
          {SCREEN_WORDS.whyNot}
        </Mono>
      </h2>
      {/* `gap-2` between the rows and `mt-2` over "N more": the
          Accessibility Contract's rule 03 puts 8px between adjacent hit
          areas, as the feed's tabs do. Round 62's board draws the rows
          flush (the owner, 2026-11-27). */}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((row) => (
          <WhyNotItem
            key={row.pieceId}
            row={row}
            takesFocus={row.pieceId === focusId}
            onFocused={() => {
              setFocusId(undefined);
            }}
            openId={openId}
            onOpen={setOpenId}
          />
        ))}
      </ul>
      <MoreRows
        folded={rows.slice(shown.length)}
        onUnfold={(first) => {
          setIsUnfolded(true);
          setFocusId(first.pieceId);
        }}
      />
    </section>
  );
}
