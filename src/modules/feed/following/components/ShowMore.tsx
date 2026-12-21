import { useEffect, useState } from "react";

import {
  ControlFailureBand,
  inFlight,
  MONO_CLASS,
  PendingLabel,
  SECONDARY_PILL,
  useControlAction,
} from "../../../../ui";
import type { ControlAction } from "../../../../ui";
import type { FeedCursor, FeedItem, FeedPage } from "../feed";

/**
 * Asks for the Following feed's page after a cursor: the route's
 * `followingFeedQuery`, typed by the part of its shape this screen uses.
 */
export type LoadFeedPage = (input: {
  data: { cursor: FeedCursor };
}) => Promise<Pick<FeedPage, "items" | "nextCursor">>;

/**
 * The cards on screen, and the cursor after the last of them. `first` is
 * the loader's page they grew from.
 */
interface Pages {
  readonly first: readonly FeedItem[];
  readonly items: readonly FeedItem[];
  readonly cursor: FeedCursor | undefined;
}

function startingAt(
  first: readonly FeedItem[],
  cursor: FeedCursor | undefined,
): Pages {
  return { first, items: first, cursor };
}

export interface FeedPages {
  readonly items: readonly FeedItem[];
  readonly cursor: FeedCursor | undefined;
  /**
  Show more has appended a page: a feed with no more to show has an end
  to mark, where a one-page feed has none (R65·384).
  */
  readonly isPaged: boolean;
  readonly control: ControlAction<[FeedCursor]>;
}

/**
 * The Following feed past its first page (#1355; owner, 2026-11-30: a
 * button at the end, not infinite scroll).
 *
 * Each press asks for the page after the last card and appends it. The
 * cursor is a keyset (`created_at`, `id`), so a page never repeats a card
 * however many kits are posted meanwhile.
 *
 * **A new first page starts again.** A loader can refresh under a mounted
 * screen, and its first page then ends on a different card: pages
 * appended after the old one would skip the cards between the two. So
 * the appended pages go, and so does a page that lands after the refresh
 * for a cursor no longer on screen.
 *
 * A failure is round 23 item 9's, as for every control outside a form:
 * the band names what is still true, and its sentence goes to the
 * screen's one status region through `onStatus`.
 */
export function useFeedPages({
  items,
  nextCursor,
  loadPage,
  onStatus,
}: Readonly<{
  items: readonly FeedItem[];
  nextCursor: FeedCursor | undefined;
  loadPage: LoadFeedPage;
  onStatus: (status: string) => void;
}>): FeedPages {
  const [pages, setPages] = useState(() => startingAt(items, nextCursor));
  let current = pages;
  if (pages.first !== items) {
    current = startingAt(items, nextCursor);
    setPages(current);
  }
  const control = useControlAction<[FeedCursor]>({
    action: async (cursor) => {
      const next = await loadPage({ data: { cursor } });
      setPages((was) =>
        was.cursor === cursor
          ? {
              first: was.first,
              items: [...was.items, ...next.items],
              cursor: next.nextCursor,
            }
          : was,
      );
    },
    kicker: "Couldn't load more",
  });
  const { status } = control;
  useEffect(() => {
    onStatus(status);
  }, [status, onStatus]);
  return {
    items: current.items,
    cursor: current.cursor,
    // An append always builds a new array, so the first page is the
    // list only until Show more has answered once.
    isPaged: current.items !== current.first,
    control,
  };
}

/**
 * Show more's place after the last card (R65·384, docs/design-deltas/
 * round-65.md, wave 22 docs pass): after the posts' last 8px tint band,
 * 24 above and 40 below, inside the 20 gutters a post keeps.
 */
function footClass() {
  const classes = "flex flex-col gap-3 px-5 pt-6 pb-10 wide:px-0";
  return classes;
}

/**
 * The end of the feed takes the pill's place once Show more has reached
 * the last page (R65·384, the owner's words, 2026-11-30): MONO.xs in the
 * quiet ink, centred, so the feed ends rather than stops.
 */
function endClass() {
  const classes = `m-0 text-center text-quiet ${MONO_CLASS.xs}`;
  return classes;
}

/**
 * The pill: SECONDARY_PILL, full width on a phone as R65·384 draws it,
 * hugging its label at 720 and wider per R54·167.2, and centred there
 * (R66·391). The hug is a width, so the column would leave it at the
 * start; `self-center` moves the pill alone, and the failure band under
 * it keeps the column's whole width, which centres it under the pill
 * too, as it is under every control (D-216).
 */
function pillClass() {
  const classes = `target ${SECONDARY_PILL} wide:self-center`;
  return classes;
}

/**
 * Focus stays where the runner pressed (R65·384). The press that reaches
 * the last page takes the pill away, which drops its focus to the page;
 * the line in its place takes it instead. Focus a runner moved elsewhere
 * while the page loaded stays where they put it. React 19 hands a ref
 * `null` as the line goes.
 */
function keepDroppedFocus(end: HTMLParagraphElement | null): void {
  if (document.activeElement === document.body) end?.focus();
}

/**
 * Show more, after the last card while an older page exists, and its
 * failure band under it; past the last page, the feed's end. The label
 * breathes as "Showing more" while the page loads (round 13: the rest
 * verb in -ing).
 *
 * The pill is full width on a phone, and hugs its label, centred, at 720
 * and wider (`pillClass()`, R66·391). A failure is the band every control
 * uses (D-216, the owner's later call on #1355), not the single line the
 * board draws.
 */
export function ShowMore({ pages }: Readonly<{ pages: FeedPages }>) {
  const { cursor, isPaged, control } = pages;
  if (cursor === undefined) {
    if (!isPaged) return;
    return (
      <div data-part="feed-end" className={footClass()}>
        <p ref={keepDroppedFocus} tabIndex={-1} className={endClass()}>
          That's everyone you follow
        </p>
      </div>
    );
  }
  return (
    <div data-part="show-more" className={footClass()}>
      <button
        type="button"
        {...inFlight(control.pending)}
        onClick={() => {
          void control.run(cursor);
        }}
        className={pillClass()}
      >
        <PendingLabel
          label="Show more"
          pendingLabel="Showing more"
          pending={control.pending}
        />
      </button>
      <ControlFailureBand
        failure={control.failure}
        onRetry={control.retry}
        retryRef={control.retryRef}
      />
    </div>
  );
}
