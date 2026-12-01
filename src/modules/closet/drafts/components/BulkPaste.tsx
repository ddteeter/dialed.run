import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { JSX, ReactNode } from "react";

import {
  ControlFailureBand,
  FormStatus,
  Mono,
  PendingLabel,
  inFlight,
  INK_PILL,
  useControlAction,
} from "../../../../ui";
import type { DraftRow, PasteOutcome } from "../service";
import {
  addEveryFilled,
  addFilledLabel,
  countLine,
  draftsHeading,
  draftsPollMs,
  rowName,
  STATE_TAGS,
  subLine,
} from "../view";
import { PasteBox } from "./PasteBox";

/**
"Add N filled pieces": the ink pill, at the 44px target.
*/
const ADD_FILLED_CLASS = `target ${INK_PILL}`;

/**
Each state's tag colour as text: teal done, hi-viz waiting, pink to act.
*/
const TAG_CLASS: Readonly<Record<DraftRow["state"], string>> = {
  filled: "text-dialed-text",
  reading: "text-hiviz-text",
  "needs-you": "text-action",
};

export interface BulkPasteProps {
  /**
  The drafts the page loaded with.
  */
  readonly initial: readonly DraftRow[];
  readonly paste: (text: string) => Promise<PasteOutcome>;
  readonly list: () => Promise<DraftRow[]>;
  readonly addFilled: () => Promise<{ added: number; remaining: number }>;
  /**
  P2.5's sentence above the box (390.5); the closet's page has none.
  */
  readonly intro?: ReactNode;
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
  intro,
}: BulkPasteProps): JSX.Element {
  const drafts = useQuery({
    queryKey: ["drafts"],
    queryFn: list,
    initialData: [...initial],
    // The loader's drafts are fresh: asked again only by the poll while a
    // draft is READING, and after a paste or an add, never on mount.
    staleTime: Infinity,
    refetchInterval: (query) => draftsPollMs(query.state.data ?? []),
  });
  const rows = drafts.data;
  return (
    <div className="flex flex-col gap-6">
      <PasteBox
        paste={paste}
        onPasted={async () => {
          await drafts.refetch();
        }}
      >
        {intro}
      </PasteBox>
      <DraftsList
        rows={rows}
        addFilled={addFilled}
        refresh={async () => {
          await drafts.refetch();
        }}
      />
    </div>
  );
}

/**
The list itself (390.4 4b): absent until there is a draft.
*/
function DraftsList({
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
  if (rows.length === 0) return undefined;
  return (
    <section aria-labelledby="drafts-heading" className="flex flex-col gap-4">
      <FormStatus>{adding.status}</FormStatus>
      <div className="flex flex-col gap-1">
        <h2 id="drafts-heading" className="m-0 font-display text-title">
          {draftsHeading(rows.length)}
        </h2>
        <Mono step="xs">{countLine(rows)}</Mono>
      </div>
      <ul className="m-0 flex list-none flex-col gap-px border border-hairline bg-hairline p-0">
        {rows.map((row) => (
          <li key={row.id} className="bg-panel">
            <DraftLine row={row} />
          </li>
        ))}
      </ul>
      <ControlFailureBand
        failure={adding.failure}
        onRetry={adding.retry}
        retryRef={adding.retryRef}
      />
      {filled > 0 && (
        <button
          type="button"
          className={ADD_FILLED_CLASS}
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
      {rows.some((row) => row.state === "reading") && (
        <p className="m-0 text-small text-quiet">
          Drafts still reading stay here, and keep reading if you leave.
        </p>
      )}
    </section>
  );
}

/**
One draft: its name, its sub-line and its state, opening F filled.
*/
function DraftLine({ row }: Readonly<{ row: DraftRow }>): JSX.Element {
  return (
    <Link
      to="/closet/drafts/$draftId"
      params={{ draftId: row.id }}
      className="target grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3"
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-body font-semibold">{rowName(row)}</span>
        <span className="truncate text-quiet">
          <Mono step="xs">{subLine(row)}</Mono>
        </span>
      </span>
      <span className={TAG_CLASS[row.state]}>
        <Mono step="xs">{STATE_TAGS[row.state]}</Mono>
      </span>
    </Link>
  );
}
