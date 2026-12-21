import { useCallback, useState, type JSX, type ReactNode } from "react";

import { Mono, Spoken } from "../../../../ui";

/**
 * Where a posted photo sits, and what it shows while it loads or when it
 * does not (R55·206, 207).
 *
 * - **Loading**: the slot is `--photo` at the photo's ratio, so the card
 *   keeps its height and nothing jumps.
 * - **Failed**: it stays `--photo`, takes the system's one hatch
 *   (`.photo-hatch`) and MONO.xs "Photo didn't load" at the bottom left.
 *   The `img` is hidden, so there is no browser icon or outline, and
 *   `overlay` (the `1 / N` counter) hides with it.
 *
 * Ratios are 207's: 4:5 on the card and D, square on the public tile.
 *
 * **A photo can fail before React is listening.** The server sends the
 * `img`, the browser fetches it at once, and an error that lands before
 * hydration fires no `onError`. So on mount, an element that has already
 * finished with nothing to show is asked again: setting `src` re-runs the
 * fetch, and its `error` now reaches the handler. A photo that loaded has
 * a width and is left alone.
 */
export type PhotoShape = "portrait" | "square";

// Whole strings, so the unknown-class lint and Tailwind both see them.
function shapeClass() {
  const classes: Readonly<Record<PhotoShape, string>> = {
    portrait: "aspect-4/5",
    square: "aspect-square",
  };
  return classes;
}

export function PhotoSlot({
  src,
  alt = "",
  shape,
  overlay,
  children,
  className = "",
  part = "photo",
}: Readonly<{
  src: string;
  /**
   * What the photo says. Nothing on a card, whose link already says the
   * run; "Photo 1 of 2" in D's pager, whose list items were otherwise
   * empty (#1633 A23, owner 2026-12-08), and "Photo 1 of 2 didn't load"
   * there once it fails.
   */
  alt?: string | undefined;
  shape: PhotoShape;
  /**
   * Drawn on the photo, and hidden while it has failed: the counter.
   */
  overlay?: ReactNode;
  /**
   * Drawn on the photo whether or not it loaded: the owner's delete.
   */
  children?: ReactNode;
  className?: string;
  /**
   * The slot's `data-part`: the boards' "photo" on the card, and
   * "photo-slot" in D's pager, whose row is already "photo".
   */
  part?: "photo" | "photo-slot";
}>): JSX.Element {
  const [isFailed, setFailed] = useState(false);
  // Once per element and source, not per render: asking again re-runs
  // the fetch.
  const askAgainIfFailedEarly = useCallback(
    (img: HTMLImageElement | null): void => {
      // `complete` with no width: the fetch ended before hydration, badly
      // (or, in a test DOM, never ran). Ask again, now that we listen.
      if (img === null || !img.complete || img.naturalWidth !== 0) return;
      img.setAttribute("src", src);
    },
    [src],
  );

  return (
    <span
      data-part={part}
      data-state={isFailed ? "failed" : "shown"}
      className={`relative block overflow-hidden rounded-card ${shapeClass()[shape]} ${
        isFailed ? "photo-hatch" : "bg-photo"
      } ${className}`}
    >
      <img
        ref={askAgainIfFailedEarly}
        src={src}
        alt={alt}
        hidden={isFailed}
        onError={() => {
          setFailed(true);
        }}
        className="size-full object-cover"
      />
      {isFailed ? (
        <>
          {/* Drawn, not said: a card's photo is decorative (`alt=""`), so
              a reader is not told about one they were never going to
              hear. */}
          <span
            aria-hidden="true"
            className="absolute bottom-3 left-3 text-muted"
          >
            <Mono step="xs">Photo didn&apos;t load</Mono>
          </span>
          {/* A photo that says itself says it failed, with its place: the
              img and its alt are hidden with it (#1633 A23, owner
              2026-12-08). */}
          {alt === "" ? undefined : (
            <span className="sr-only">{`${alt} didn't load`}</span>
          )}
        </>
      ) : (
        overlay
      )}
      {children}
    </span>
  );
}

/**
 * A photo's place among several, bottom right in ink on a `--ground`
 * chip: the same on the card, D and the public tile (R55·207). Absent for
 * a lone photo (round 35 #53c).
 *
 * **Said "Photo 1 of 2"** (owner, 2026-12-03, #1124), where "1 / 2" was
 * read "1 slash 2". In a list of the photos (D's pager, `/kit`'s) the
 * list's own position already says it, so there it is drawn only.
 */
export function PhotoCounter({
  index,
  count,
  isListed = false,
}: Readonly<{
  index: number;
  count: number;
  isListed?: boolean | undefined;
}>): JSX.Element | undefined {
  if (count < 2) return;
  const place = String(index + 1);
  return (
    <span
      data-part="photo-counter"
      aria-hidden={isListed ? true : undefined}
      className="absolute right-3 bottom-3 rounded-pill bg-ground px-2 py-1 text-ink"
    >
      <Mono step="xs">
        {isListed ? (
          `${place} / ${String(count)}`
        ) : (
          <Spoken
            shown={`${place} / ${String(count)}`}
            said={`Photo ${place} of ${String(count)}`}
          />
        )}
      </Mono>
    </span>
  );
}
