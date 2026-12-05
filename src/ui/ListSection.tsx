import type { JSX, ReactNode } from "react";

import { Bracketed } from "./Bracketed";
import { Mono } from "./Mono";
import { Spoken } from "./Spoken";

/**
 * A titled list that is absent rather than empty.
 *
 * `OwnProfile` wrote this three times — temperature coverage, most worn,
 * recent entries — and `EntryDetail` a fourth, for the kit. Every one was
 * the same `length === 0 ? undefined :` guard around the same heading and
 * the same `<ul>`, differing only in the title and what a row looks like.
 * `semantic` mode reports three of the four pairings.
 *
 * **Absent, not empty, and that is the behaviour worth keeping.** These sit
 * in a `flex flex-col gap-*` column, so a section that rendered an empty
 * `<ul>` would still take a gap with it — a blank band under a heading for
 * a profile that has nothing to show yet. Returning `undefined` is what
 * makes a new account's profile close up rather than gap out.
 *
 * The row is a render prop rather than a `rows` array because each caller's
 * `<li>` carries its own key and its own shape; handing them a `key` to
 * apply would be one more thing four call sites could get wrong.
 *
 * **`whenEmpty` is the other half, and the reason this lives in `ui/`.**
 * On a profile, nothing-to-show should close up. On W2's blocked list and
 * the review queue the empty state IS the screen — "Nobody. That's
 * normal." is the artboard's own point — so those pass a node and get it
 * rendered instead of the list. Two behaviours, one primitive: the
 * alternative was a second component in `modules/safety` that a clone
 * detector would rightly call a copy of this one.
 */
export function ListSection<TItem>({
  title,
  said,
  items,
  count,
  whenEmpty,
  hasCards = false,
  isRuled = false,
  children,
}: Readonly<{
  title: string;
  /**
   * The title as a screen reader should hear it, when the drawn one holds
   * a mark that is not a word (#1126: "Quarantine · 3", said "Quarantine,
   * 3"). Not with `count`, whose title is already one bracketed string.
   */
  said?: string | undefined;
  items: readonly TItem[];
  /**
   * Shows `[N title]` above the list in bracket notation — the measured-
   * value tell (docs/product.md §Brand). Both surfaces whose empty state
   * is the point also want the count, and writing it at each call site is
   * what made them read as copies of one another.
   */
  count?: boolean;
  /**
   * What to show instead of the list when there is nothing in it. Omitted,
   * the section renders nothing at all.
   */
  whenEmpty?: ReactNode;
  /**
   * The rows are cards that stand alone, 12 apart (SPACE[3]), as the
   * Desk's Review rows are (R55·197), rather than lines 4 apart.
   */
  hasCards?: boolean;
  /**
   * The rows are ruled, a hairline above the first and each row drawing
   * its own below, touching (R55·210's run rows), rather than 4 apart.
   */
  isRuled?: boolean;
  /**
  Renders one row, `<li key=…>` and all.
  */
  children: (item: TItem) => ReactNode;
}>): JSX.Element | undefined {
  const heading =
    count === true ? (
      <h2>
        {/* One string, not `{count} {title}`: React renders that as three
            text nodes, and Chromium drops the space between them from the
            heading's accessible name ("7waiting"), though it draws it. */}
        <Bracketed>{`${String(items.length)} ${title}`}</Bracketed>
      </h2>
    ) : (
      <Kicker title={title} said={said} />
    );

  if (items.length === 0) {
    if (whenEmpty === undefined) return undefined;
    return (
      <div className="flex flex-col gap-2">
        {heading}
        {whenEmpty}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {heading}
      <ul
        role="list"
        className={`m-0 flex list-none flex-col p-0 ${listGap(hasCards, isRuled)}`}
      >
        {items.map((item) => children(item))}
      </ul>
    </div>
  );
}

/**
 * How far apart a section's rows sit: cards 12 apart, ruled rows touching
 * under one hairline, plain lines 4 apart.
 */
function listGap(hasCards: boolean, isRuled: boolean): string {
  if (hasCards) return "gap-3";
  if (isRuled) return "border-t border-hairline";
  return "gap-1";
}

/**
 * The plain heading: the title in muted mono, as every section kicker is
 * (in the ground's own ink it read brighter than the field labels beneath
 * it, #627 G-13), drawn one way and said another when `said` is given.
 */
function Kicker({
  title,
  said,
}: Readonly<{ title: string; said: string | undefined }>): JSX.Element {
  return (
    <h2>
      <Mono step="xs" className="text-muted">
        {said === undefined ? title : <Spoken shown={title} said={said} />}
      </Mono>
    </h2>
  );
}
