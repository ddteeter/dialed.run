import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { JSX, ReactNode } from "react";

import {
  ControlFailureBand,
  Dotted,
  FormStatus,
  GarmentWords,
  HiVizChip,
  Mono,
  PendingLabel,
  inFlight,
  INK_PILL,
  useControlAction,
} from "../../../../ui";
import { viewerClockDayLabel, type ViewerZone } from "../../../../lib/dates";
import { nowSeconds } from "../../../../lib/now";
import type { PastePress } from "../inputs";
import { OPEN_DRAFTS_CAP } from "../lines";
import type { DraftList, DraftRow, PasteOutcome } from "../service";
import {
  addEveryFilled,
  addFilledLabel,
  countLine,
  draftsHeading,
  draftsPollMs,
  readLinksLabel,
  rowName,
  STATE_TAGS,
  subLine,
  tagOf,
  waitingDrafts,
  type DraftTag,
} from "../view";
import { PasteBox } from "./PasteBox";

/**
"Add N filled pieces", and "Read N links" under the drafts: the ink pill, at the 44px target.
*/
function inkPillClass() {
  const classes = `target ${INK_PILL}`;
  return classes;
}

/**
 * The tags that are words on the page: teal done, pink to act, each in
 * the cut of its colour that clears contrast as text on paper
 * (`--dialed-text`, `--cold-text`; pink as a surface is `--action`). The
 * hi-viz ones, [READING] and NO READS LEFT, which wait on a page or on
 * the runner's reads, sit on the hi-viz chip instead (395.3).
 */
const TAG_TEXT = {
  filled: "text-dialed-text",
  "needs-you": "text-cold-text",
} as const satisfies Partial<Record<DraftTag, string>>;

export interface BulkPasteProps {
  /**
  The drafts the page loaded with.
  */
  readonly initial: DraftList;
  readonly paste: (press: PastePress) => Promise<PasteOutcome>;
  readonly list: () => Promise<DraftList>;
  readonly addFilled: () => Promise<{ added: number; remaining: number }>;
  /**
  "Read N links" under the NO READS LEFT drafts.
  */
  readonly readWaiting: () => Promise<unknown>;
  /**
  P2.5's sentence above the box (390.5); the closet's page has none.
  */
  readonly intro?: ReactNode;
  /**
  The page was reached by removing a draft (392): "Draft removed."
  */
  readonly removed?: boolean | undefined;
  /**
  How many drafts there are, whenever that changes: P2.5's Skip reads Next once there is one (394).
  */
  readonly onDrafts?: ((count: number) => void) | undefined;
}

/**
 * Bulk paste (Design 390.4, 390.5): the box, and the drafts it made.
 *
 * TanStack Query, scoped to this one fragment, is what keeps the list
 * current: a draft's read finishes on the server after the page renders,
 * which a route loader cannot serve (CLAUDE.md client-state rule). It
 * asks again only while a draft is READING.
 */
export function BulkPaste(props: BulkPasteProps): JSX.Element {
  // `gcTime: Infinity` leaves no garbage-collection timer behind on
  // unmount (UploadForm says why).
  const [client] = useState(
    () =>
      new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <Drafting {...props} />
    </QueryClientProvider>
  );
}

function Drafting({
  initial,
  paste,
  list,
  addFilled,
  readWaiting,
  intro,
  removed,
  onDrafts,
}: BulkPasteProps): JSX.Element {
  const drafts = useLoadedDrafts(initial, list);
  const { drafts: rows, viewer } = drafts.data;
  const refresh = async () => {
    await drafts.refetch();
  };
  useEffect(() => {
    onDrafts?.(rows.length);
  }, [onDrafts, rows.length]);
  return (
    <div className="flex flex-col gap-6">
      {removed === true && <RemovedStatus />}
      <PasteBox
        paste={paste}
        onPasted={refresh}
        isFull={rows.length >= OPEN_DRAFTS_CAP}
      >
        {intro}
      </PasteBox>
      <DraftsList
        rows={rows}
        viewer={viewer}
        addFilled={addFilled}
        readWaiting={readWaiting}
        refresh={refresh}
      />
    </div>
  );
}

/**
 * The drafts, from the loader's and then the list's. The loader's are
 * fresh: asked again only by the poll while a draft is READING, and after
 * a paste or an add, never on mount. **A newer loader's drafts replace
 * them**: returning to the page, the router can render the drafts it
 * holds from an earlier visit while it loads them again, and the query
 * takes the reload's when it lands, rather than keeping the first it
 * was given.
 */
function useLoadedDrafts(initial: DraftList, list: BulkPasteProps["list"]) {
  const client = useQueryClient();
  // The key is written at both ends rather than shared, so the test of a
  // reload fails if they ever differ; one shared constant could change
  // and leave this fragment's one query looking just the same.
  useEffect(() => {
    client.setQueryData(["drafts"], initial);
  }, [client, initial]);
  return useQuery({
    queryKey: ["drafts"],
    queryFn: list,
    initialData: initial,
    staleTime: Infinity,
    refetchInterval: (query) => draftsPollMs(query.state.data),
  });
}

/**
 * "Draft removed." (392), in a status region drawn only on a page reached
 * by removing a draft, so an ordinary visit, and P2.5, carry no second
 * region. Written after mount rather than rendered with it: a status
 * region announces what changes in it, and a sentence that arrives with
 * the region itself is never read out.
 */
function RemovedStatus(): JSX.Element {
  const [said, setSaid] = useState("");
  // After every render, which settles once it is said.
  useEffect(() => {
    setSaid("Draft removed.");
  });
  return <FormStatus>{said}</FormStatus>;
}

/**
The list itself (390.4 4b): absent until there is a draft.
*/
function DraftsList({
  rows,
  viewer,
  addFilled,
  readWaiting,
  refresh,
}: Readonly<{
  rows: readonly DraftRow[];
  viewer: ViewerZone;
  addFilled: BulkPasteProps["addFilled"];
  readWaiting: BulkPasteProps["readWaiting"];
  refresh: () => Promise<void>;
}>): ReactNode {
  if (rows.length === 0) return undefined;
  return (
    <section aria-labelledby="drafts-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="drafts-heading" className="m-0 font-display text-title">
          {draftsHeading(rows.length)}
        </h2>
        <Mono step="xs">
          <Dotted parts={countLine(rows)} />
        </Mono>
      </div>
      <ul
        role="list"
        className="m-0 flex list-none flex-col gap-px border border-hairline bg-hairline p-0"
      >
        {rows.map((row) => (
          <li key={row.id} className="bg-panel">
            <DraftLine row={row} />
          </li>
        ))}
      </ul>
      <AddFilled rows={rows} addFilled={addFilled} refresh={refresh} />
      <WaitingReads
        rows={rows}
        viewer={viewer}
        readWaiting={readWaiting}
        refresh={refresh}
      />
      {rows.some((row) => row.state === "reading") && (
        <p className="m-0 text-small text-quiet">
          Drafts still reading stay here, and keep reading if you leave.
        </p>
      )}
    </section>
  );
}

/**
"Add N filled pieces" (390.4), while there is a FILLED draft.
*/
function AddFilled({
  rows,
  addFilled,
  refresh,
}: Readonly<{
  rows: readonly DraftRow[];
  addFilled: BulkPasteProps["addFilled"];
  refresh: () => Promise<void>;
}>): ReactNode {
  const filled = rows.filter((row) => row.state === "filled").length;
  const adding = useControlAction({
    kicker: "Not all added",
    action: () => addEveryFilled(addFilled),
    onSuccess: refresh,
  });
  return (
    <>
      <FormStatus>{adding.status}</FormStatus>
      <ControlFailureBand
        failure={adding.failure}
        onRetry={adding.retry}
        retryRef={adding.retryRef}
      />
      {filled > 0 && (
        <button
          type="button"
          className={inkPillClass()}
          {...inFlight(adding.pending)}
          onClick={() => {
            void adding.run();
          }}
        >
          <PendingLabel
            label={addFilledLabel(filled)}
            pendingLabel="Adding"
            pending={adding.pending}
          />
        </button>
      )}
    </>
  );
}

/**
 * Under the NO READS LEFT drafts (395.7; Design 398, #1460, a guess until
 * Round 68, in the box's look): until the runner's reads come back, when
 * they will (owner, 2026-12-01); after, "Read N links", which reads them
 * only on the press (owner, 2026-12-02).
 */
function WaitingReads({
  rows,
  viewer,
  readWaiting,
  refresh,
}: Readonly<{
  rows: readonly DraftRow[];
  viewer: ViewerZone;
  readWaiting: BulkPasteProps["readWaiting"];
  refresh: () => Promise<void>;
}>): ReactNode {
  const reading = useControlAction({
    kicker: "Nothing read",
    action: readWaiting,
    onSuccess: refresh,
  });
  const waiting = waitingDrafts(rows);
  if (waiting === undefined) return undefined;
  const now = nowSeconds();
  if (now < waiting.until) {
    return (
      <p className="m-0 text-small" data-part="reads-back">
        You can read these at {viewerClockDayLabel(waiting.until, viewer, now)},
        or add them by hand.
      </p>
    );
  }
  return (
    <>
      <ControlFailureBand
        failure={reading.failure}
        onRetry={reading.retry}
        retryRef={reading.retryRef}
      />
      <button
        type="button"
        className={inkPillClass()}
        {...inFlight(reading.pending)}
        onClick={() => {
          void reading.run();
        }}
      >
        <PendingLabel
          label={readLinksLabel(waiting.count)}
          pendingLabel="Reading"
          pending={reading.pending}
        />
      </button>
    </>
  );
}

/**
One draft: its name, its sub-line and its tag, opening F filled.
*/
function DraftLine({ row }: Readonly<{ row: DraftRow }>): JSX.Element {
  const tag = tagOf(row);
  const sub = subLine(row);
  return (
    <Link
      to="/closet/drafts/$draftId"
      params={{ draftId: row.id }}
      className="target grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3"
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-body font-semibold">{rowName(row)}</span>
        {sub !== undefined && (
          <span className="truncate text-quiet">
            <Mono step="xs">
              <GarmentWords drawn={sub} />
            </Mono>
          </span>
        )}
      </span>
      <TagMark tag={tag} />
    </Link>
  );
}

/**
A row's tag, in its colour (390.4) or on its chip (395.3).
*/
function TagMark({ tag }: Readonly<{ tag: DraftTag }>): JSX.Element {
  if (tag === "reading" || tag === "no-reads") {
    return <HiVizChip>{STATE_TAGS[tag]}</HiVizChip>;
  }
  return (
    <span className={TAG_TEXT[tag]}>
      <Mono step="xs">{STATE_TAGS[tag]}</Mono>
    </span>
  );
}
