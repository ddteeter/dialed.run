import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { entryTagSchema } from "../../../../lib/contracts";
import type { Units } from "../../../../lib/contracts";
// Type only: the shape the route hands in is checked against the real
// component.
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
const FLAG_MARK: Readonly<Record<"too_much" | "not_enough", string>> = {
  too_much: "Too much",
  not_enough: "Not enough",
};

/**
 * One entry, in full: screen D. The run strip is the one part every entry
 * has; everything else is present or absent, never a placeholder.
 *
 * The owner's verdict prompt takes the badge's place, under the strip.
 * Report is a quiet foot link, never in the header, whose slot is for back.
 */
export interface EntryDetailProps {
  /**
  The loader's clock: a run of another year shows its year.
  */
  now: number;
  entry: Entry;
  /**
  Who is looking — the heading is "Your run" for the author, the author's
  @handle for anyone else.
  */
  viewerId: string | undefined;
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
   * W1's report control, composed by the route so this screen knows nothing
   * of reports. This screen owns only where it sits.
   */
  reportAffordance?: ReactNode;
  /**
   * Safety's `NoticeBand`, handed in by the route. The words are this
   * screen's (`HIDDEN_WHILE_WE_CHECK`).
   */
  noticeBand: typeof NoticeBandShape;
}

/**
 * Whether the page is asking for the entry's verdict. Showing the prompt
 * spends it, so the page read again (a photo deleted, a preloaded page
 * catching up) says it is not owed: it stays for this visit all the same,
 * until the verdict is there (#2276).
 */
function useShouldAsk(
  entry: Readonly<Pick<Entry, "id" | "verdict">>,
  isOwed: boolean,
): boolean {
  const [askedOn, setAskedOn] = useState<string | undefined>();
  if (isOwed && askedOn !== entry.id) setAskedOn(entry.id);
  return askedOn === entry.id && entry.verdict === undefined;
}

export function EntryDetail(props: Readonly<EntryDetailProps>) {
  const {
    entry,
    viewerId,
    shouldPromptVerdict,
    recordPrompted,
    setUseful,
    units,
    now,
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
  // "Kit deleted." is).
  const isPiecesSaved = props.piecesSaved === true;
  useEffect(() => {
    if (isPiecesSaved) setStatus(PIECES_SAVED);
  }, [isPiecesSaved]);
  // "Prompt once on next open, then never again" (packet A3): the prompt
  // showing at all — not the runner acting on it — spends the budget.
  useEffect(() => {
    if (shouldPromptVerdict) void recordPrompted({ data: { entryId } });
  }, [shouldPromptVerdict, entryId, recordPrompted]);

  const isAsking = useShouldAsk(entry, shouldPromptVerdict);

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
          setStatus(PHOTO_DELETED);
        }}
        onNoneLeft={heading.restore}
      />

      <RunStrip entry={entry} units={units} now={now} showBadge={!isAsking} />

      {isAsking ? (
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

      {/* On your own entry with no tags, only Change pieces comes between
          the kit and YOURS: Useful and Report are other runners'
          (R58·284). */}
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

const PIECES_SAVED = "Pieces saved.";

/**
 * A photo's delete, said in the screen's region: the photo's sheet, and
 * its own region, leave with the photo (#1633 A3, owner 2026-12-08).
 */
const PHOTO_DELETED = "Photo deleted.";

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
        // Said once, by the status region, so hidden from screen readers
        // here.
        <p aria-hidden="true" className="m-0 text-small text-label">
          {PIECES_SAVED}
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
    const parsed = entryTagSchema().safeParse(tag);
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
  now,
  showBadge,
}: Readonly<{
  entry: Entry;
  units: Units;
  now: number;
  showBadge: boolean;
}>) {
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
            now,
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
 * The kit as a ruled list, not chips, so a flag can sit at the row's end
 * and a wrapped name never runs into the next piece.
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
                named, marked `[GENERIC]`. */}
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
                  {FLAG_MARK[item.flag]}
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
