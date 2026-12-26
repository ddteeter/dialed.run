import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { ComponentProps, RefObject } from "react";

import type { Units } from "../../../../lib/contracts";
import {
  BracketHeadline,
  COLUMN,
  FormStatus,
  INK_PILL,
  Mono,
  PhoneBell,
  focusOnMount,
} from "../../../../ui";
import { FlushBand } from "./FlushBand";
import type { ConfirmBand } from "./FlushBand";
import { isProvidersReading } from "../../conditions/strip";
import type { FeedCursor, FeedItem } from "../feed";
import { isBacklogWorthOpening } from "../../route-decisions";
import type { CompactConditions as CompactConditionsResult } from "../../consensus/compact-conditions";
import {
  CompactConditions,
  useLateLine,
} from "../../consensus/components/CompactConditions";
import { ConditionsTab } from "../../consensus/components/ConditionsTab";
import { PostCard } from "./PostCard";
import { ShowMore, useFeedPages } from "./ShowMore";
import type { LoadFeedPage } from "./ShowMore";
import type { SetUsefulFn } from "../../entries/components/useful-reaction";

type FeedTab = "following" | "conditions";

/**
 * What the feed says when its runner lands on it from an entry they just
 * deleted (#1633 A3, owner 2026-12-08), the way D says "Pieces saved.".
 */
const ENTRY_DELETED = "Kit deleted.";

/**
 * Which tab the feed opens on (round 22): *"Zero follows lands on Your
 * conditions."* It is the one social surface that works on day one. Once
 * a runner follows anyone, Following is the default — even when it is
 * quiet, because an empty Following is a state they chose to be in.
 */
export function defaultFeedTab(followeeCount: number): FeedTab {
  return followeeCount === 0 ? "conditions" : "following";
}

/**
 * The tab's own mark when chosen: Following wears the action pink, Your
 * conditions the teal that means "matched" (round 22's E1/E2 frames).
 */
const ACTIVE_TAB: Readonly<Record<FeedTab, string>> = {
  following: "border-action",
  conditions: "border-teal",
};

const TAB_LABEL: Readonly<Record<FeedTab, string>> = {
  following: "Following",
  conditions: "Your conditions",
};

/**
 * The feed (screens E1 and E2-lite), and the two tabs it switches between.
 */
export interface FeedProps {
  items: FeedItem[];
  /**
  Where the page after the loader's starts, or nothing when it was the last.
  */
  nextCursor: FeedCursor | undefined;
  /**
  Asks for the page after a cursor: Show more's (#1355).
  */
  loadPage: LoadFeedPage;
  followeeCount: number;
  /**
  The loader's clock, so the server and the browser say the same "2h ago".
  */
  now: number;
  /**
  The viewer's own units — every number on this screen is theirs.
  */
  units: Units;
  /**
  How many runs are waiting on a verdict, which is what decides whether
  the queue is worth a link at all.
  */
  unjudgedCount: number;
  setUseful: SetUsefulFn;
  /**
  Everything Your conditions needs, handed through untouched — its own
  props, read off it, less the units and the region this screen passes.
  */
  conditions: Omit<
    ComponentProps<typeof ConditionsTab>,
    "units" | "announce" | "saying"
  >;
  /**
  Arrived from an entry its owner just deleted: "Kit deleted." in the
  screen's region (#1633 A3).
  */
  entryDeleted?: boolean | undefined;
  /**
  Round 26 #11's nag, composed by the route: `account`'s band, which draws
  nothing once the address is confirmed. It sits at the top of the screen,
  and its Resend speaks in the screen's region.
  */
  confirmBand: ConfirmBand | undefined;
  /**
  E1's compact line (FEED-9): the viewer's conditions matched, or nothing —
  no saved place, no reading there, too few runners. A promise the loader
  did not wait for (owner, 2026-11-30), let in only as R65·383 allows
  (`useLateLine`).
  */
  compact: Promise<CompactConditionsResult | undefined>;
}

export function Feed(props: Readonly<FeedProps>) {
  const {
    items,
    followeeCount,
    now,
    units,
    unjudgedCount,
    setUseful,
    conditions,
    confirmBand,
  } = props;
  // The runner's own choice wins; until they make one, the default follows
  // the data. Held as a choice rather than as the tab, because a loader
  // can refresh under a mounted screen — a stale page first, the fresh one
  // after — and a tab fixed at first render would keep the stale answer.
  const [chosen, setTab] = useState<FeedTab | undefined>();
  const tab = chosen ?? defaultFeedTab(followeeCount);
  // One status region for the screen (Accessibility Contract rule 08),
  // whichever tab is showing: the confirm band's Resend, each card's
  // Useful, Show more and the city form all report their sentence here.
  const [status, setStatus] = useState("");
  useNotice(props.entryDeleted === true ? ENTRY_DELETED : "", setStatus);
  // The toggle that takes focus when E1's foot button switches the view
  // (#1784): the button is unmounted with Following, and the toggle stays
  // and says where the runner now is, "Your conditions, pressed".
  const [landing, setLanding] = useState<FeedTab | undefined>();
  // What was said was about the tab the runner is leaving, and a toggle
  // they press themselves has the focus already.
  const showTab = (next: FeedTab) => {
    setTab(next);
    setStatus("");
    setLanding(undefined);
  };
  // Held here rather than in the tab, so switching tabs keeps what this
  // load decided about the late line (R65·383).
  const list = useRef<HTMLDivElement>(null);
  const line = useLateLine(props.compact, list);

  return (
    // `mx-auto` below 720 only, for DS3's reason: a reflowed column is
    // "left-aligned inside the page measure, not centred, so it lines up
    // with the wide screens' primary column".
    <div className={`${COLUMN} flex flex-col gap-6 px-5 pt-6 wide:px-0`}>
      <FlushBand>{confirmBand?.(setStatus)}</FlushBand>
      <div className="flex items-center gap-3">
        {/* TYPE.title in the page's own case (R58·286). */}
        <h1 className="mr-auto font-display text-title">Feed</h1>
        <Link
          to="/feed/search"
          className="target inline-flex items-center text-body font-semibold text-cold-text"
        >
          Find a runner
        </Link>
        <PhoneBell />
      </div>
      {isBacklogWorthOpening(unjudgedCount) ? (
        // DS2's own entry point — "reached from 'Clear the queue ›' on X".
        // Below two runs there is no queue to clear: the S1 prompt opens
        // A3 in the panel, like the phone.
        <Link
          to="/runs/backlog"
          className="target flex items-center justify-between gap-3 rounded-none bg-notice inset-ring-1 inset-ring-notice-rule px-4 py-3 text-body text-ink no-underline"
        >
          <span>
            <Mono step="sm">{unjudgedCount}</Mono> runs still need a verdict
          </span>
          <span className="font-semibold text-cold-text">
            Add verdicts <span aria-hidden="true">&rsaquo;</span>
          </span>
        </Link>
      ) : undefined}
      {/* `gap-2`, not `gap-1`: rule 03's other half is 8px between
          adjacent hit areas, and these two are now 44 tall and touching. */}
      <div
        data-part="feed-tabs"
        className="flex gap-2 border-b border-hairline"
      >
        {(["following", "conditions"] as const).map((value) => (
          <button
            key={value}
            ref={landing === value ? focusOnMount : undefined}
            type="button"
            onClick={() => {
              showTab(value);
            }}
            // A view switch, not a page: `aria-pressed` says which one is
            // showing, where `aria-current="page"` claimed a navigation.
            aria-pressed={tab === value}
            // The 90ms colour flip is the tab switch's other half
            // (design/motion.js). The indicator itself does not slide
            // here: these two labels are different widths, so a sliding
            // rule needs either equal columns or a runtime measurement,
            // and the first is a composition change — queued as a design
            // delta rather than invented.
            className={
              tab === value
                ? `tab-label target border-b-2 ${ACTIVE_TAB[value]} px-3 py-2 font-semibold`
                : "tab-label target border-b-2 border-transparent px-3 py-2 text-label"
            }
          >
            {TAB_LABEL[value]}
          </button>
        ))}
      </div>
      <FormStatus>{status}</FormStatus>
      {tab === "following" ? (
        <FollowingTab
          line={line}
          list={list}
          page={{
            items,
            nextCursor: props.nextCursor,
            loadPage: props.loadPage,
          }}
          followeeCount={followeeCount}
          now={now}
          units={units}
          setUseful={setUseful}
          onStatus={setStatus}
          onConditions={() => {
            showTab("conditions");
            setLanding("conditions");
          }}
        />
      ) : (
        <ConditionsTab
          {...conditions}
          units={units}
          announce={setStatus}
          saying={status}
        />
      )}
    </div>
  );
}

// fallow-ignore-next-line code-duplication -- a many-prop signature that matches runs/imports/components/ParsedCard.tsx only by destructuring one prop per line; one is the Following tab, the other a parsed run, and they share nothing to extract
function FollowingTab({
  line,
  list,
  page,
  followeeCount,
  now,
  units,
  setUseful,
  onStatus,
  onConditions,
}: Readonly<{
  /**
  E1's compact line, once `useLateLine` has let it in.
  */
  line: CompactConditionsResult | undefined;
  /**
  The list's element, for whether anything in it has focus.
  */
  list: RefObject<HTMLDivElement | null>;
  /**
  The loader's page, and how to ask for the ones after it.
  */
  page: {
    items: FeedItem[];
    nextCursor: FeedCursor | undefined;
    loadPage: LoadFeedPage;
  };
  followeeCount: number;
  now: number;
  units: Units;
  setUseful: SetUsefulFn;
  /**
  Says a card's or Show more's sentence in the screen's region.
  */
  onStatus: (status: string) => void;
  onConditions: () => void;
}>) {
  const pages = useFeedPages({ ...page, onStatus });
  const { items } = pages;
  // Visual Crossing's credit is heard once per feed (R-179): on the first
  // card with a provider's reading, and every later credit is drawn,
  // unheard. The compact line arrives late, so it never holds the heard
  // one while a card can; it keeps it only when no card has a reading.
  const firstCredited = items.findIndex((item) =>
    isProvidersReading(item.conditions),
  );

  if (items.length === 0) {
    return (
      <FollowingEmpty
        followsAnyone={followeeCount > 0}
        onConditions={onConditions}
      />
    );
  }
  return (
    <div ref={list} data-part="feed" className="flex flex-col gap-5">
      {line === undefined ? undefined : (
        <CompactConditions
          result={line}
          units={units}
          isCreditRepeated={firstCredited !== -1}
        />
      )}
      {/* R55·205: posts are split by an 8 --tint band, stronger than any
          rule inside one. On a phone the list steps out of the column's
          gutter and each post puts it back (PostCard's `px-5`), so the
          band meets the screen's edges. From 720 nothing bleeds past the
          620 (R59·319; #833 has Design confirm the list counts). Show
          more, or the feed's end, is the list's last row, so the last
          card's band sits above it too (R65·384). */}
      <div
        data-part="posts"
        className="-mx-5 flex flex-col divide-y-8 divide-tint wide:mx-0"
      >
        {items.map((item, index) => (
          <PostCard
            key={item.entryId}
            item={item}
            units={units}
            now={now}
            setUseful={setUseful}
            onStatus={onStatus}
            isCreditRepeated={index > firstCredited}
          />
        ))}
        <ShowMore pages={pages} />
      </div>
    </div>
  );
}

/**
 * What the screen opens saying ("Kit deleted.", #1633 A3), put in its
 * region once the region is on the page: one that mounts already saying
 * something is not heard. The reporters inside the screen say "" as they
 * mount; their effects run before this one, so none talks over it.
 */
function useNotice(notice: string, say: (status: string) => void): void {
  useEffect(() => {
    say(notice);
  }, [notice, say]);
}

/**
 * Following with nothing on it (round 22, "E1v1 Following empty").
 *
 * Reached by switching tabs with no follows, or when follows exist and
 * none has shared: then the lead goes, one line says so and *Find a
 * runner* stays (the owner, 2026-12-24, where the two lines repeated
 * each other).
 * The foot link switches tabs; it is not a second primary.
 */
function FollowingEmpty({
  followsAnyone,
  onConditions,
}: Readonly<{
  followsAnyone: boolean;
  onConditions: () => void;
}>) {
  return (
    <div
      data-part="feed"
      data-state="empty"
      className="flex flex-col items-start gap-4 pt-8"
    >
      <BracketHeadline>Nobody yet</BracketHeadline>
      {followsAnyone ? undefined : (
        <p className="m-0 text-lead">You don’t follow anyone yet.</p>
      )}
      <p className="m-0 text-body text-quiet">
        {followsAnyone
          ? "The runners you follow haven’t shared a run yet."
          : "Know a runner’s username? Find them and follow."}
      </p>
      <Link
        data-part="primary-action"
        to="/feed/search"
        className={`target ${INK_PILL} no-underline`}
      >
        Find a runner
      </Link>
      <p className="m-0 w-full border-t border-hairline pt-4 text-body text-quiet">
        Meanwhile:{" "}
        <button
          type="button"
          onClick={onConditions}
          className="target cursor-pointer border-none bg-transparent p-0 text-left text-body font-bold text-ink underline underline-offset-4"
        >
          what people wore in your conditions
        </button>
      </p>
    </div>
  );
}
