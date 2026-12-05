import { useEffect, useRef, useState } from "react";

import { PagerArrows, pagerKeys, ScrollRegion } from "../../../../ui";

import { PhotoCounter, PhotoSlot } from "./PhotoSlot";
import { DeletePhoto } from "./RetractEntry";
import type { DeletePhotoProps } from "./RetractEntry";

/**
 * The photos, one at a time: a scroll-snapping row a thumb swipes, each
 * photo at 4:5 with its own `1 / 2` bottom right from two photos, and its
 * delete top right when the viewer owns it. Absent with no photos.
 *
 * At desk (R55·207) the photo is capped at 560 tall and centred on
 * `--photo` in the column, and the shared `PagerArrows` sit inside its
 * edges; ← and → turn the page wherever focus is in the pager. The arrows
 * and the keys move the row, and the row's own scroll (a swipe, a
 * trackpad) moves the index back, so the two never disagree.
 *
 * D's, and `/k`'s since design 163 step 8, so its own file: `/k` must not
 * reach D's screen to draw it. `srcOf` is where a key is served: the
 * app's own photo route on D, and the public bucket's URL as it stands on
 * `/k`.
 */
const PAGER_LABELS = { previous: "Previous photo", next: "Next photo" };

/**
 * The row's item nearest its scroll position: the page being shown. The
 * row is the region; its photos are the list's items inside it.
 */
function nearestPage(row: HTMLElement): number {
  const offsets = [...row.querySelectorAll(":scope > ul > li")].map((item) =>
    item instanceof HTMLElement ? item.offsetLeft : Infinity,
  );
  const distances = offsets.map((left) => Math.abs(left - row.scrollLeft));
  return distances.indexOf(Math.min(...distances));
}

export function PhotoPager({
  photoKeys,
  deletePhoto,
  srcOf = (key) => `/feed/photo/${key}`,
}: Readonly<{
  photoKeys: readonly string[];
  deletePhoto: DeletePhotoProps["deletePhoto"] | undefined;
  srcOf?: (key: string) => string;
}>) {
  const [index, setIndex] = useState(0);
  const groupRef = useRef<HTMLDivElement>(null);
  // Set by a press or a key, so only a turn the runner asked for moves the
  // row: a swipe already has the row where it is.
  const isTurningRef = useRef(false);
  const count = photoKeys.length;

  function show(page: number): void {
    isTurningRef.current = true;
    setIndex(page);
  }

  /**
   * The shown photo's own ref brings it into view once, after the turn
   * has rendered. Instant, not smooth: the Motion Doctrine has no scroll
   * motion.
   */
  function scrollWhenShown(page: number) {
    return (item: HTMLLIElement | null): void => {
      if (item === null || page !== index || !isTurningRef.current) return;
      isTurningRef.current = false;
      item.scrollIntoView({ block: "nearest", inline: "start" });
    };
  }

  // ← and → wherever focus is inside the pager: on the arrows, or on an
  // owner's delete. A native listener, because the group is not a widget
  // of its own; its controls are the real buttons inside it.
  const onKey = pagerKeys(index, count, show);
  useEffect(() => {
    const group = groupRef.current;
    if (group === null) return;
    group.addEventListener("keydown", onKey);
    return () => {
      group.removeEventListener("keydown", onKey);
    };
  });

  if (count === 0) return;

  return (
    <div
      data-part="photo-pager"
      // A named group, so the photos and their arrows read as one thing.
      ref={groupRef}
      role="group"
      aria-label="Photos"
      className="relative"
    >
      {/* Over the shown photo's own box (560 tall at 4:5, centred), so
          the arrows sit inside its edges; only the arrows take a press.
          Before the row in Tab order: an owner's Delete on the last photo
          scrolls the row there when Tab reaches it, and Next leaves at
          the last page, so after the row Tab would never reach it. */}
      <div className="pointer-events-none absolute inset-y-0 left-1/2 z-10 aspect-4/5 -translate-x-1/2 *:pointer-events-auto">
        <PagerArrows
          index={index}
          count={count}
          onIndex={show}
          from="desk"
          labels={PAGER_LABELS}
        />
      </div>
      {/* A region a keyboard reaches (D-189, #694): with two photos the
          row scrolls, and a viewer who doesn't own the entry has nothing
          in it to press, so the row itself takes focus. */}
      <ScrollRegion
        label={`Photos, ${String(count)}`}
        part="photo"
        onScroll={(event) => {
          setIndex(nearestPage(event.currentTarget));
        }}
        className="snap-x snap-mandatory overflow-x-auto"
      >
        <ul role="list" className="m-0 flex list-none gap-2 p-0">
          {photoKeys.map((key, page) => (
            <li
              key={key}
              ref={scrollWhenShown(page)}
              className="w-full shrink-0 snap-start desk:flex desk:h-140 desk:justify-center desk:rounded-card desk:bg-photo"
            >
              <PhotoSlot
                src={srcOf(key)}
                shape="portrait"
                part="photo-slot"
                className="w-full desk:h-full desk:w-auto"
                overlay={<PhotoCounter index={page} count={count} isListed />}
              >
                {deletePhoto === undefined ? undefined : (
                  <DeletePhoto
                    photoKey={key}
                    index={page}
                    deletePhoto={deletePhoto}
                  />
                )}
              </PhotoSlot>
            </li>
          ))}
        </ul>
      </ScrollRegion>
    </div>
  );
}
