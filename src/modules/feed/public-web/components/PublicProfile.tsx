import { Link } from "@tanstack/react-router";
import type { JSX } from "react";

import {
  GarmentWords,
  Mono,
  Spoken,
  VerdictChip,
  WeatherAttribution,
} from "../../../../ui";
import type { RotationPiece } from "../../../closet";
import {
  moreKits,
  type PublicKitRow,
  type PublicProfile,
} from "../public-profile-shape";

import {
  Invite,
  PieceSection,
  RunnerFrame,
  type OpenWebPageProps,
} from "./PublicFrame";

/**
 * The open web's profile (round 41 #86d) and its not-public twin (#86f):
 * `/@handle`, for anyone, signed in or not, in the frame every public page
 * wears (`PublicFrame`).
 *
 * Kits first, then the rotation — beside them at the desk (DS1's rail),
 * after them on the phone — and the invite closing the page for the
 * signed out. No follow, no counts but the kits', and a piece never links
 * to its runs.
 */

/**
 * `/@handle` for a public profile. `origin` is where the page lives, for
 * the link Report this profile hands `/takedown`.
 */
export function PublicProfilePage({
  profile,
  ...frame
}: OpenWebPageProps<{ profile: PublicProfile }>): JSX.Element {
  return (
    <RunnerFrame
      {...frame}
      page={{ handle: profile.handle }}
      handle={profile.handle}
      headingClassName={handleClass(profile.handle)}
      rail={
        isRotationShown(profile.rotation) ? (
          <Rotation rotation={profile.rotation} />
        ) : undefined
      }
      closing={(isSignedIn) => (isSignedIn ? undefined : <Invite />)}
    >
      {() => <Kits profile={profile} />}
    </RunnerFrame>
  );
}

/**
 * R55·218a: past 17 characters the handle steps down from TYPE.display to
 * TYPE.title, and breaks only after an underscore (`RunnerFrame`'s
 * `<wbr>`), never inside a word.
 */
const LONG_HANDLE = 17;

function handleClass(handle: string): string {
  return handle.length > LONG_HANDLE
    ? "m-0 font-display text-title"
    : "m-0 font-display text-display";
}

/**
 * Whether the page has a Rotation: the closet is shown and at least one
 * group has something in it. All empty is no Rotation, as the closet off
 * is (round 42 #91), with no gap where it would be.
 */
function isRotationShown(
  rotation: PublicProfile["rotation"],
): rotation is NonNullable<PublicProfile["rotation"]> {
  return (
    rotation !== undefined &&
    [rotation.inUse, rotation.shoes, rotation.retired].some(
      (group) => group.length > 0,
    )
  );
}

/**
 * Kits {N}: the first three (or all of them, under "Show {N} more"), a
 * link and no script, so each list is its own cached URL. The credit
 * follows when any row shows Visual Crossing's reading (D-144).
 */
function Kits({ profile }: Readonly<{ profile: PublicProfile }>) {
  // Written out whole, so each can be read as one class list.
  const listClass =
    "m-0 flex list-none flex-col p-0 desk:grid desk:grid-cols-3 desk:gap-3";
  const moreClass =
    "target inline-flex items-center self-start text-small text-ink underline underline-offset-4";
  const more = moreKits(profile);
  const isCredited = profile.kits.some(
    (row) => row.conditions?.isProviders === true,
  );
  return (
    <section data-part="kits" className="flex flex-col gap-3">
      {/* The count at the row's right, as both boards draw it (A-15). */}
      <h2 className="m-0 flex items-baseline justify-between gap-2 font-display text-heading">
        Kits
        <Mono step="md" className="text-muted">
          {String(profile.kitCount)}
        </Mono>
      </h2>
      {profile.kits.length === 0 ? (
        <p className="m-0 text-body text-quiet">No public kits yet.</p>
      ) : (
        <ul role="list" className={listClass}>
          {profile.kits.map((row) => (
            <KitRow key={row.entryId} row={row} />
          ))}
        </ul>
      )}
      {more > 0 ? (
        <Link
          to="/@{$handle}"
          params={{ handle: profile.handle }}
          search={{ all: true }}
          reloadDocument
          className={moreClass}
        >
          {`Show ${String(more)} more`}
        </Link>
      ) : undefined}
      {isCredited ? <WeatherAttribution /> : undefined}
    </section>
  );
}

/**
 * One kit, opening its own `/k` page: the tile, the conditions with
 * the measured word teal, the day and distance in mono, the verdict's
 * chip in its hue.
 */
function KitRow({ row }: Readonly<{ row: PublicKitRow }>) {
  // One grid, two arrangements (Round 41's boards, #633 A-15): on the phone
  // the tile, the two lines, and the chip at the row's end; at the desk the
  // tile across the top, the conditions with the chip at their right, then
  // the day and distance under both.
  const rowClass =
    "target grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-hairline py-2 text-ink no-underline desk:grid-cols-[minmax(0,1fr)_auto] desk:border-b-0";
  // A flex box, so the --tint tile (a span) is a sized item, not an inline
  // child whose size does not apply (R2-FEED-01).
  const tilePlaceClass = "flex row-span-2 desk:col-span-2 desk:row-span-1";
  const dayPlaceClass =
    "col-start-2 row-start-2 desk:col-span-2 desk:col-start-1 desk:row-start-3";
  // A flex box too (FEED-03): the pill inline would overflow its line by
  // its own py-1 and touch the tile above at the desk.
  const chipPlaceClass =
    "flex col-start-3 row-span-2 row-start-1 desk:col-start-2 desk:row-span-1 desk:row-start-2";
  return (
    <li>
      <Link
        to="/kit/$entryId"
        params={{ entryId: row.entryId }}
        reloadDocument
        className={rowClass}
      >
        <span className={tilePlaceClass}>
          <KitTile photo={row.photo} />
        </span>
        <RowConditions row={row} />
        <span className={dayPlaceClass}>
          <Mono step="xs" className="text-muted">
            {/* "6.2 miles" said, not "6.2 m i" (#1581), and the dot a
                comma (owner, 2026-12-10, #1639). */}
            <Spoken
              shown={`${row.day} · ${row.distance.value} ${row.distance.unit}`}
              said={`${row.day}, ${row.distance.value} ${row.distance.said.unit}`}
            />
          </Mono>
        </span>
        <span className={chipPlaceClass}>
          <VerdictChip verdict={row.verdict} />
        </span>
      </Link>
    </li>
  );
}

/**
 * A row's first line: its conditions, drawn for the eye and said in words
 * (round 52 #158); INDOOR for an indoor run with none, muted as G's row
 * says it (Round 62 · 361.4); otherwise nothing.
 */
function RowConditions({ row }: Readonly<{ row: PublicKitRow }>) {
  const placeClass =
    "col-start-2 row-start-1 text-body font-semibold desk:col-start-1 desk:row-start-2";
  if (row.conditions !== undefined) {
    return (
      <span className={placeClass}>
        <span aria-hidden="true">
          {row.conditions.feelsLike}{" "}
          <span className="text-dialed-text">{row.conditions.sky}</span>
        </span>
        <span className="sr-only">{row.conditions.said}</span>
      </span>
    );
  }
  return row.indoor === true ? (
    <span className={placeClass}>
      <span className="text-muted">Indoor</span>
    </span>
  ) : undefined;
}

/**
 * The kit's tile: its first photo as the public bucket serves it (D-153,
 * the one `/k` shows first), cropped to the tile, or the --tint tile when
 * it has none. Decorative either way: the row's own words name the kit.
 */
function KitTile({ photo }: Readonly<{ photo: string | undefined }>) {
  const tileClass =
    "size-16 shrink-0 rounded-tile bg-tint desk:aspect-square desk:size-auto desk:w-full";
  // The tile's box and corner, the photo cropped to it as D's pager crops.
  const photoClass =
    "size-16 shrink-0 rounded-tile bg-tint object-cover desk:aspect-square desk:size-auto desk:w-full";
  return photo === undefined ? (
    <span aria-hidden="true" data-part="kit-tile" className={tileClass} />
  ) : (
    <img src={photo} alt="" data-part="kit-tile" className={photoClass} />
  );
}

/**
 * The rotation, read-only: IN USE, SHOES and RETIRED, each with its count,
 * a group with nothing in it left out. Only what the closet says about a
 * piece — name and type, or mileage for shoes, in MONO caps ("412 MI",
 * round 42 #91) like every mono value on the page.
 */
function Rotation({
  rotation,
}: Readonly<{ rotation: NonNullable<PublicProfile["rotation"]> }>) {
  return (
    <section data-part="rotation" className="flex flex-col gap-4">
      <h2 className="m-0 font-display text-heading">Rotation</h2>
      <RotationGroup title="In use" pieces={rotation.inUse} />
      <RotationGroup title="Shoes" pieces={rotation.shoes} />
      <RotationGroup title="Retired" pieces={rotation.retired} isRetired />
    </section>
  );
}

// R55·218d: 44-tall ruled rows, the name truncating before the type word.
function pieceClass() {
  const classes =
    "flex min-h-target items-center justify-between gap-3 border-b border-hairline text-body text-ink";
  return classes;
}
// Retired: --quiet, and the name struck through, as D7 marks a revoked
// code. Only the name: the board leaves the mileage and the type clean,
// and a line through "50 MI" says the mileage is void (N2-19).
function retiredPieceClass() {
  const classes =
    "flex min-h-target items-center justify-between gap-3 border-b border-hairline text-body text-quiet";
  return classes;
}

/**
A piece's type in closet words, or a pair's mileage drawn and said.
*/
function PieceDetail({
  detail,
}: Readonly<{ detail: RotationPiece["detail"] }>): JSX.Element {
  return typeof detail === "string" ? (
    <GarmentWords drawn={detail} />
  ) : (
    <Spoken {...detail} />
  );
}

function RotationGroup({
  title,
  pieces,
  isRetired = false,
}: Readonly<{
  title: string;
  pieces: readonly RotationPiece[];
  isRetired?: boolean;
}>) {
  return (
    <PieceSection
      title={title}
      level={3}
      pieces={pieces}
      itemClassName={isRetired ? retiredPieceClass() : pieceClass()}
      // R55·218d: five a group, then "+ N more"; Retired folds to a line.
      fold={isRetired ? "all" : "after-five"}
      row={(piece) => (
        <>
          <span
            className={
              isRetired ? "min-w-0 truncate line-through" : "min-w-0 truncate"
            }
          >
            {piece.name}
          </span>
          <Mono step="xs" className="shrink-0 text-muted">
            <PieceDetail detail={piece.detail} />
          </Mono>
        </>
      )}
    />
  );
}
