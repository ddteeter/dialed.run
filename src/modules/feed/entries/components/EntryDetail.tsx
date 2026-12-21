import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { entryTagSchema } from "../../../../lib/contracts";
import type { Units } from "../../../../lib/contracts";
// Type only, so nothing of safety reaches the client bundle: the shape the
// route hands in is checked against the real component.
import type { NoticeBand as NoticeBandShape } from "../../../safety";
import { measuredLine, paceForms } from "../../../../lib/contracts/measures";
import {
  COLUMN,
  Bracketed,
  FormStatus,
  GarmentWords,
  GarminAttribution,
  Mono,
  PhoneBell,
  QUIET_PILL,
  Spoken,
  WeatherAttribution,
  VerdictChip,
  useReturnFocus,
} from "../../../../ui";
import { ProductLink } from "../../../../ui/ProductLink";
import { tagLabel } from "../chips";
import type { EntryTag } from "../chips";
import type { entryDetailForViewer } from "../entries";
import { runWhenLabel } from "../../posted";
import { isProvidersReading, stripConditions } from "../../conditions/strip";
import { ConditionsCell } from "../../conditions/components/ConditionsCell";
import { Handle, handleText } from "../../following/components/Handle";
import { HIDDEN_WHILE_WE_CHECK } from "./UnderReview";
import { OwnerAudience } from "./OwnerAudience";
import { ReportFoot } from "../../following/components/ReportFoot";
import { PhotoPager } from "./PhotoPager";
import type { DeletePhotoProps } from "./RetractEntry";
import { UsefulButton } from "./UsefulButton";
import type { SetUsefulFn } from "./useful-reaction";
import { BackToFeed } from "../../following/components/BackToFeed";
import { runZoneOf } from "../../../../lib/dates";

type Entry = NonNullable<Awaited<ReturnType<typeof entryDetailForViewer>>>;

/**
 * A per-item flag as D marks it at the row's end (round 22):
 * `[TOO MUCH]` / `[NOT ENOUGH]`; Fine shows nothing. The words only:
 * `Bracketed` draws the brackets and keeps them out of the name (D-150).
 */
function flagMark(): Readonly<Record<"too_much" | "not_enough", string>> {
  return {
    too_much: "Too much",
    not_enough: "Not enough",
  };
}

/**
 * One entry, in full — screen D, as round 22 draws it "when it isn't
 * full" ("D Sparse own entry", "D Someone else's entry").
 *
 * **Order:** photo pager, run strip, note, kit, tags, Useful, Report. The
 * run strip is the one part every entry has; everything else is present
 * or absent, never a placeholder.
 *
 * - **The owner's verdict prompt takes the badge's place** — directly under
 *   the strip where the badge would be read, square, `--dialed-tint` on a
 *   teal hairline, an ink button opening A3. Owner only, never on a shared
 *   post, and not a banner above the page.
 * - **Photos are a pager**, one at a time with a `1 / 2` counter; the grid
 *   is gone.
 * - **Report is a quiet foot link**, never in the header, whose slot is
 *   for back.
 */
export interface EntryDetailProps {
  entry: Entry;
  /**
  Who is looking — the heading is "Your run" for the author, their name for
  anyone else.
  */
  viewerId: string | undefined;
  /**
  The viewer's own units — every number on this screen is theirs.
  */
  units: Units;
  shouldPromptVerdict: boolean;
  /**
   * Back from Change pieces with the kit saved (Round 65 · 380): "Pieces
   * saved." under the kit and in the status region.
   */
  piecesSaved?: boolean | undefined;
  recordPrompted: (input: { data: { entryId: string } }) => Promise<unknown>;
  /**
  Each photo's delete, on the photo, for the owner only (round 27 #26).
  */
  deletePhoto: DeletePhotoProps["deletePhoto"];
  setUseful: SetUsefulFn;
  /**
   * W1's report control, composed by the route, because this module may
   * not import `modules/safety`: its barrel reaches D1, and a component
   * importing it puts the drizzle schema in the client bundle
   * (docs/architecture.md, "Composing across modules"). Lane 124 owns the
   * control; this screen owns where it sits. Useful and report wait for
   * a confirmed address (round 26 #11; D-113), and the server's refusal of
   * either opens the root's "Confirm your email first".
   */
  reportAffordance?: ReactNode;
  /**
   * The §4a notice band's shape (safety's `NoticeBand`), handed in for the
   * client bundle's sake, not because feed may not use safety: the only
   * way to reach the component from here is `modules/safety`'s barrel,
   * which reaches D1 and would put the drizzle schema in the client
   * bundle (docs/architecture.md, "Composing across modules"). The route
   * imports the component file directly and passes it down; this file
   * takes its type only. The words are this screen's — D's "HIDDEN WHILE
   * WE CHECK" (round 28 #6) — so only the frame crosses the boundary.
   */
  noticeBand: typeof NoticeBandShape;
}

export function EntryDetail(props: Readonly<EntryDetailProps>) {
  const {
    entry,
    viewerId,
    shouldPromptVerdict,
    recordPrompted,
    setUseful,
    units,
    reportAffordance,
    noticeBand: NoticeBand,
    deletePhoto,
  } = props;
  // `entry.id` rather than an `entryId` prop beside it: two sources for one
  // fact is how a route comes to disagree with itself.
  const entryId = entry.id;
  const [status, setStatus] = useState("");
  // "Pieces saved." once the region is on the page: a region that mounts
  // already saying something is not heard (#1633 A3, as the feed's
  // "Entry deleted." is).
  const isPiecesSaved = props.piecesSaved === true;
  useEffect(() => {
    if (isPiecesSaved) setStatus(piecesSaved());
  }, [isPiecesSaved]);
  // "Prompt once on next open, then never again" (packet A3): the prompt
  // showing at all — not the runner acting on it — spends the budget.
  useEffect(() => {
    if (shouldPromptVerdict) void recordPrompted({ data: { entryId } });
  }, [shouldPromptVerdict, entryId, recordPrompted]);

  const isOwn = viewerId === entry.userId;
  const tags = tagsOf(entry.tags);
  // Where focus lands once the last photo is deleted (#1633 A3): the h1,
  // now if it is on the page, or as it mounts. The delete that held focus
  // left with its photo, so without it focus fell to the page.
  const heading = useReturnFocus();

  return (
    <div className={`${COLUMN} flex flex-col gap-4 px-5 pt-6 wide:px-0`}>
      <div className="flex items-center gap-3">
        <BackToFeed />
        {/* Someone else's is drawn "@handle" and heard "@handle's run", so
            it is not their profile's h1 again (#1633 A54, owner
            2026-12-08). Focusable from script only: where focus lands
            once the last photo is deleted (#1633 A3). */}
        <h1
          ref={heading.ref}
          tabIndex={-1}
          className="m-0 min-w-0 flex-1 font-display text-heading wrap-anywhere"
        >
          {isOwn ? (
            "Your run"
          ) : (
            // Said whole, not as a tail: an out-of-flow tail is read as
            // a word of its own, "@handle ’s run".
            <>
              <span aria-hidden="true">
                <Handle username={entry.authorUsername} />
              </span>
              <span className="sr-only">{`${handleText(entry.authorUsername)}’s run`}</span>
            </>
          )}
        </h1>
        <PhoneBell />
      </div>
      <GarminAttribution deviceName={entry.deviceName} />

      {/* The author's own entry under review: the band at the top, and
          no tag here (round 28 #6). Nobody else ever reaches it. */}
      {entry.underReview ? (
        <NoticeBand {...HIDDEN_WHILE_WE_CHECK} />
      ) : undefined}

      {/* D's owner meta (round 41 #86a): who the kit is for, after the
          review band, which is "the band at the top". */}
      {isOwn ? (
        <OwnerAudience
          entryId={entryId}
          audience={entry.audience}
          onStatus={setStatus}
        />
      ) : undefined}

      <PhotoPager
        photoKeys={entry.photoKeys}
        deletePhoto={isOwn ? deletePhoto : undefined}
        onPhotoDeleted={() => {
          setStatus(photoDeleted());
        }}
        onNoneLeft={heading.restore}
      />

      <RunStrip entry={entry} units={units} showBadge={!shouldPromptVerdict} />

      {shouldPromptVerdict ? (
        <Link
          data-part="verdict-prompt"
          to="/feed/verdict/$entryId"
          params={{ entryId }}
          className="group target flex flex-col items-start gap-3 rounded-none border border-teal bg-dialed-tint p-4 text-ink no-underline"
        >
          <span className="text-body font-semibold">
            You didn&rsquo;t log a verdict for this run. Add one?
          </span>
          {/* The pill is the link's button: it tints when the link is hovered or pressed (#450). */}
          <span className="rounded-pill bg-ink px-5 py-3 text-body font-bold text-ground group-hover:bg-ink-hover group-active:bg-ink-hover">
            Did it work?
          </span>
        </Link>
      ) : undefined}

      {/* YOURS follows the kit on your own entry with no tags: Useful
          and Report are other runners' (R58·284). */}
      <Kit items={entry.items} isYoursNext={isOwn && tags.length === 0} />

      {/* The screen's region, where "Pieces saved." is drawn: after the
          kit it is about, so reading down it is heard there and not
          before the h1 (#1639 A11, owner 2026-12-08). */}
      <FormStatus>{status}</FormStatus>

      {isOwn ? (
        <KitFoot entryId={entryId} isSaved={props.piecesSaved === true} />
      ) : undefined}

      <Tags tags={tags} />

      {/* Not on your own run (round 22, "D Sparse own entry"): Useful is
          what other runners say about it. So is Report. */}
      {isOwn ? undefined : (
        <UsefulButton
          entryId={entryId}
          usefulCount={entry.usefulCount}
          viewerHasReacted={entry.viewerHasReacted}
          setUseful={setUseful}
          onStatus={setStatus}
        />
      )}

      <ReportFoot>{isOwn ? undefined : reportAffordance}</ReportFoot>
    </div>
  );
}

/**
The save's confirmation, on the screen and in its status region.
*/
function piecesSaved() {
  return "Pieces saved.";
}

/**
 * A photo's delete, said in the screen's region: the photo's sheet, and
 * its own region, leave with the photo (#1633 A3, owner 2026-12-08).
 */
function photoDeleted() {
  return "Photo deleted.";
}

/**
 * The owner's way to change the kit's pieces, at the foot of its list
 * (Round 65 · 380, #1258): a QUIET_PILL opening A2 with them pressed.
 * Back from a save, "Pieces saved." sits above it.
 */
function KitFoot({
  entryId,
  isSaved,
}: Readonly<{ entryId: string; isSaved: boolean }>) {
  return (
    <div data-part="kit-foot" className="flex flex-col gap-3">
      {isSaved ? (
        // Said once, by the status region; the visible line is hidden from
        // screen readers so it is not read twice (as Round 65 · 384's
        // failure line is).
        <p aria-hidden="true" className="m-0 text-small text-label">
          {piecesSaved()}
        </p>
      ) : undefined}
      <Link
        to="/feed/pieces/$entryId"
        params={{ entryId }}
        className={`target ${QUIET_PILL}`}
      >
        Change pieces
      </Link>
    </div>
  );
}

/**
 * The entry's tags in A3's words, read-only. A stored string is one of
 * A3's tags only once it parses as one; anything else is dropped rather
 * than shown as a word nobody chose.
 */
function tagsOf(stored: readonly string[]): EntryTag[] {
  return stored.flatMap((tag) => {
    const parsed = entryTagSchema.safeParse(tag);
    return parsed.success ? parsed.data : [];
  });
}

/**
 * The run itself — when, how far, how fast, the verdict, the conditions.
 * The one part every entry has. With no conditions the line is absent
 * (or `Indoor`); with no verdict the badge is.
 */
function RunStrip({
  entry,
  units,
  showBadge,
}: Readonly<{ entry: Entry; units: Units; showBadge: boolean }>) {
  const conditions = stripConditions(entry.conditions, entry.indoor, units);
  const pace = paceForms(entry.durationS, entry.distanceM, units.distance);
  return (
    <div
      data-part="run-strip"
      className="flex flex-col gap-2 border-b border-hairline pb-4"
    >
      <Mono step="xs" className="text-muted">
        <Spoken
          {...runWhenLabel(
            entry.startedAt,
            runZoneOf(entry.conditions?.timeZone, entry.runnerZone),
          )}
        />
      </Mono>
      <div className="flex flex-wrap items-baseline gap-3">
        {/* Drawn as "8.2mi", said "8.2 miles" (round 52 #158). */}
        <Mono step="lg">
          <Spoken
            {...measuredLine(
              [[{ kind: "distance", distanceM: entry.distanceM }]],
              units,
            )}
          />
        </Mono>
        {pace === undefined ? undefined : (
          <Mono className="text-quiet">
            <Spoken {...pace} />
          </Mono>
        )}
        {showBadge ? (
          <VerdictChip verdict={entry.verdict} part="verdict-badge" />
        ) : undefined}
      </div>
      {conditions === undefined ? undefined : (
        <ConditionsCell cell={conditions} />
      )}
      {isProvidersReading(entry.conditions) ? (
        <WeatherAttribution />
      ) : undefined}
    </div>
  );
}

/**
 * The tags on the bar-track fill (`--tint`), so they read as words rather
 * than as something to tap. Absent with none.
 */
function Tags({ tags }: Readonly<{ tags: readonly EntryTag[] }>) {
  if (tags.length === 0) return;
  return (
    <ul
      role="list"
      data-part="tags"
      aria-label="Tags"
      className="m-0 flex list-none flex-wrap gap-2 p-0"
    >
      {tags.map((tag) => (
        <li key={tag} className="rounded-pill bg-tint px-2 py-1 text-quiet">
          <Mono step="xs">{tagLabel(tag)}</Mono>
        </li>
      ))}
    </ul>
  );
}

/**
 * The kit as a list, not chips, so a flag can sit at the row's end.
 * Absent when nothing was worn.
 *
 * R55·212: the public kit's row. A hairline between pieces and round the
 * list, so a wrapped name can never run into the next piece, and the type
 * word in MONO.xs at the right. The board's 1.35 leading is not a step
 * (`design/tokens.js` has none), so the name keeps TYPE.body's own.
 */
/**
 * The kit list's rules: a hairline over and under, except that it drops
 * its closing rule when YOURS follows it, whose own rule stays (R58·284):
 * two rules 16 apart said one thing twice.
 */
const KIT_LIST_CLASS = {
  closed:
    "m-0 flex list-none flex-col divide-y divide-hairline border-y border-hairline p-0",
  open: "m-0 flex list-none flex-col divide-y divide-hairline border-t border-hairline p-0",
} as const;

function Kit({
  items,
  isYoursNext,
}: Readonly<{ items: Entry["items"]; isYoursNext: boolean }>) {
  if (items.length === 0) return;
  return (
    <div data-part="kit" className="flex flex-col gap-2">
      {/* A heading, drawn as the label it was: D has only its h1, and the
          kit is what moving by heading should reach (#1127). */}
      <h2 className="m-0 text-muted">
        <Mono step="xs">Kit</Mono>
      </h2>
      <ul
        role="list"
        className={isYoursNext ? KIT_LIST_CLASS.open : KIT_LIST_CLASS.closed}
      >
        {items.map((item) => (
          <li
            key={item.itemId}
            className="flex items-baseline justify-between gap-3 py-2 text-body"
          >
            {/* No brand is what generic means here: a piece nobody has
                named — the tap-list's "L/S crew" — which D marks
                `[GENERIC]` (round 22), as the closet's own label does
                (`garmentLabel`: brand and name, unless there is no brand). */}
            {item.brand === undefined ? (
              <span className="flex min-w-0 items-baseline gap-2">
                <ProductLink
                  url={item.url}
                  garmentId={item.itemId}
                  label={item.name}
                />
                <Bracketed step="xs" className="text-label">
                  Generic
                </Bracketed>
              </span>
            ) : (
              <span className="min-w-0">
                <ProductLink
                  url={item.url}
                  garmentId={item.itemId}
                  label={`${item.brand} ${item.name}`}
                />
              </span>
            )}
            <span className="flex shrink-0 items-baseline gap-2">
              {item.flag === undefined ? undefined : (
                <Bracketed step="xs" className="font-semibold text-ink">
                  {flagMark()[item.flag]}
                </Bracketed>
              )}
              {item.kind === undefined ? undefined : (
                <Mono step="xs" className="text-muted">
                  <GarmentWords drawn={item.kind} />
                </Mono>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
