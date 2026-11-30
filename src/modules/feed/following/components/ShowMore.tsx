import { useEffect, useState } from "react";

import {
  ControlFailureBand,
  inFlight,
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
  return { items: current.items, cursor: current.cursor, control };
}

/**
 * Show more, after the last card while an older page exists, and its
 * failure band under it. The label breathes as "Showing more" while the
 * page loads (round 13: the rest verb in -ing). No board draws it yet
 * (#1371), so it is the secondary pill, as placeholders are.
 */
export function ShowMore({ pages }: Readonly<{ pages: FeedPages }>) {
  const { cursor, control } = pages;
  if (cursor === undefined) return;
  return (
    <div data-part="show-more" className="flex flex-col items-start gap-3">
      <button
        type="button"
        {...inFlight(control.pending)}
        onClick={() => {
          void control.run(cursor);
        }}
        className={`target ${SECONDARY_PILL}`}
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
