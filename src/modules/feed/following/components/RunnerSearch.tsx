import { Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";

import {
  COLUMN,
  Drawn,
  FailureBand,
  FormStatus,
  Mono,
  PendingLabel,
  PhoneBell,
} from "../../../../ui";
import { normalizeUsername } from "../../../../lib/contracts";
import { monthYearLabel } from "../../../../lib/dates";
import { counted } from "../../../../lib/counted";
import { lookupFailure } from "../../lookup-failure";
import { BOUND_SEPARATOR } from "../../posted";
import type { SearchResult } from "../search";
import { Avatar } from "./Avatar";
import { Handle, handleText } from "./Handle";
import { FollowBand, FollowPill, useFollowToggle } from "./Follow";
import type { FollowAction, UnfollowAction } from "./Follow";

/**
 * Find a runner — round 22's item 15 ruling, until round 23 draws it.
 *
 * - **Row: avatar, display name, Follow pill inline.** No city: search is
 *   the one place a stranger sees you, so they see least.
 * - **While typing, results sit under the field and the field's trailing
 *   label breathes** — `[ Searching ]`, the brackets the waiting device.
 * - **None: "No runner found for @x."** — only after a search has happened,
 *   never at rest, where it would accuse the runner of having no friends
 *   before they typed.
 * - At desk it is the 620 column (the route's `max-w-column`), not the
 *   panel.
 *
 * The search runs on input rather than on a button: a prefix match on an
 * indexed column is cheap, and a button between a runner and a friend's
 * name is a step for nothing. A slower answer to an older prefix is
 * dropped rather than shown over the newer one.
 */
const SEARCHING = "Searching";

/**
 * The handle as the search read it (`normalizeUsername`, the server's own
 * rule): a runner who typed the "@" a handle is shown with was told "No
 * runner called @@maya." (#2293).
 */
function noRunnerCalled(prefix: string): string {
  return `No runner found for @${normalizeUsername(prefix)}.`;
}

/**
 * The drawn "No runner found for @x.", hidden from a reader while the region
 * is saying it, so it is heard once (#1123, the owner's rule of
 * 2026-12-03). The region moves on to "Searching" while this still shows,
 * and the paragraph is heard again then.
 */
function NoRunnerCalled({
  prefix,
  region,
}: Readonly<{ prefix: string; region: string }>) {
  const sentence = noRunnerCalled(prefix);
  return (
    <p className="m-0 text-body text-quiet">
      <Drawn isHeard={region === sentence}>{sentence}</Drawn>
    </p>
  );
}

/**
 * What the screen's status region says when a search answers: the drawn
 * sentence when there is nobody, a count otherwise — the results sit
 * under the field and a reader in it would not otherwise know they came.
 */
function searchOutcome(prefix: string, count: number): string {
  if (count === 0) return noRunnerCalled(prefix);
  return count === 1 ? "1 runner found." : `${String(count)} runners found.`;
}

export function RunnerSearch({
  search,
  follow,
  unfollow,
}: Readonly<{
  search: (input: { data: { prefix: string } }) => Promise<SearchResult[]>;
  follow: FollowAction;
  unfollow: UnfollowAction;
}>) {
  const [prefix, setPrefix] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searched, setSearched] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  // Two voices, one region (rule 08): a row's follow, and the search. A
  // row reports "" on mount, so one shared value would be wiped by the
  // very results it announced; the follow speaks over the search instead.
  const [status, setStatus] = useState("");
  const [said, setSaid] = useState("");
  const [failed, setFailed] = useState<string | undefined>();
  // The prefix of the search whose answer the screen should show.
  const latest = useRef<string>(undefined);

  async function runSearch(value: string) {
    setPrefix(value);
    const trimmed = value.trim();
    latest.current = trimmed;
    if (trimmed.length === 0) {
      setResults([]);
      setSearched(undefined);
      setPending(false);
      setSaid("");
      return;
    }
    setPending(true);
    setFailed(undefined);
    // The breathing label is drawn for the eye; this is the reader's.
    setSaid(SEARCHING);
    try {
      const found = await search({ data: { prefix: trimmed } });
      if (latest.current !== trimmed) return;
      setResults(found);
      setSearched(trimmed);
      setSaid(searchOutcome(trimmed, found.length));
    } catch (error: unknown) {
      // A read that failed, not an empty answer: say so, and offer the
      // same search again rather than "No runner found for".
      if (latest.current !== trimmed) return;
      setResults([]);
      setSearched(undefined);
      setFailed(lookupFailure(error));
      // The band says why; the region stops saying "Searching".
      setSaid("");
    }
    setPending(false);
  }

  const region = status === "" ? said : status;
  return (
    <div className={`${COLUMN} flex flex-col gap-6 px-5 pt-6 wide:px-0`}>
      {/* A 44px row, centred as Feed's title row is: the two titles sit
          on one line, so the way in and back does not jump (P2b-12). */}
      <div className="flex min-h-11 items-center justify-between gap-3">
        {/* TYPE.title in the page's own case (R58·286). */}
        <h1 className="m-0 font-display text-title">Find a runner</h1>
        <PhoneBell />
      </div>
      <div className="field-box flex min-h-12 items-center gap-3 rounded-field border border-hairline bg-ground px-4">
        <input
          type="search"
          aria-label="Search by username"
          placeholder="Search by username"
          value={prefix}
          onChange={(event) => {
            void runSearch(event.target.value);
          }}
          className="min-w-0 flex-1 self-stretch border-none bg-transparent"
        />
        {/* The field's trailing label: the brackets breathe while a search
            is out, and there is nothing there otherwise — not even its
            width, which held the input short of the field's edge (E2-05). */}
        {pending ? (
          <span aria-hidden="true">
            <Mono step="xs" className="text-label">
              <PendingLabel
                pending
                isReserved={false}
                label="Searching"
                pendingLabel="Searching"
              />
            </Mono>
          </span>
        ) : undefined}
      </div>
      {/* The screen's region, where its answer is drawn: under the field
          it answers, so reading down, the result is heard after the
          search, not before the h1 (#1639 A11, owner 2026-12-08). */}
      <FormStatus>{region}</FormStatus>
      {failed === undefined ? undefined : (
        <FailureBand
          kicker="Didn't load"
          message={failed}
          onRetry={() => {
            void runSearch(prefix);
          }}
        />
      )}
      {searched === undefined || results.length > 0 ? undefined : (
        <NoRunnerCalled prefix={searched} region={region} />
      )}
      {/* Only with something in it: an empty list is announced as "list,
          0 items" to a reader for whom nothing has happened yet. */}
      {results.length === 0 ? undefined : (
        <ul role="list" className="m-0 flex list-none flex-col p-0">
          {results.map((result) => (
            <ResultRow
              key={result.userId}
              result={result}
              follow={follow}
              unfollow={unfollow}
              onStatus={setStatus}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * "41 runs · since Oct 2026" (the mono step's CSS sets the caps), the
 * count alone with no date, or "No shared runs yet" with none shared, as
 * the profile says it (the owner, 2026-12-24).
 */
/**
 * A phrase that never breaks inside: beside the Follow pill a phone's
 * line holds about 22 mono characters, and "since Nov 2026" wrapped with
 * the year alone (R2-FEED-06). Bound, it moves to the next line whole.
 */
function bound(phrase: string): string {
  return phrase.replaceAll(" ", "\u{A0}");
}

function sharedLine(result: SearchResult): string {
  if (result.sharedRuns === 0) return "No shared runs yet";
  const runs = counted(result.sharedRuns, "run", "runs");
  if (result.sharedSince === undefined) return runs;
  const since = bound(`since ${monthYearLabel(result.sharedSince)}`);
  return `${runs}${BOUND_SEPARATOR}${since}`;
}

function ResultRow({
  result,
  follow,
  unfollow,
  onStatus,
}: Readonly<{
  result: SearchResult;
  follow: FollowAction;
  unfollow: UnfollowAction;
  onStatus: (status: string) => void;
}>) {
  const toggle = useFollowToggle({
    runner: { userId: result.userId, name: handleText(result.username) },
    followedAt: result.followedAt,
    follow,
    unfollow,
    onStatus,
  });
  const handleId = useId();
  return (
    <li className="flex flex-col gap-3 border-b border-hairline py-3">
      <div className="flex items-center gap-3">
        <Avatar name={result.username} size="small" />
        <span className="flex min-w-0 flex-1 flex-col">
          <Link
            id={handleId}
            to="/feed/u/$handle"
            params={{ handle: result.username }}
            className="target flex items-center text-body text-ink no-underline"
          >
            <Handle username={result.username} />
          </Link>
          {/* R55·217: a second line that tells one prefix match from the
              next, the shared runs and since when. Outside the link, so
              the link is named by the handle alone. */}
          <Mono step="xs" className="text-muted">
            {sharedLine(result)}
          </Mono>
        </span>
        {/* Whose pill it is, from the handle drawn beside it (D-187). */}
        <FollowPill toggle={toggle} where="row" describedBy={handleId} />
      </div>
      {/* Under the whole row, never squeezed beside the pill (§4a). */}
      <FollowBand toggle={toggle} />
    </li>
  );
}
