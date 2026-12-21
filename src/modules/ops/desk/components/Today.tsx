import { Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { JSX, ReactNode } from "react";

import type { GaveUpKind } from "../../../../lib/contracts/gave-up";
import { outboxBehindSentence } from "../../../../lib/copy";
import {
  longDayLabel,
  monthDayLabel,
  spanLabel,
  spanSaid,
  timeOfDay,
} from "../../../../lib/dates";
import { whileFresh } from "../../../../lib/seen-revision";
import {
  Bracketed,
  ControlFailureBand,
  FormStatus,
  Mono,
  PendingLabel,
  inFlight,
  Spoken,
  useControlAction,
} from "../../../../ui";
import type { CeilingReading, HoldCause } from "../../../safety/limits";
import type { DeskToday, SkippedOperator } from "../desk";
import { DeskShell } from "./DeskShell";
import type { GaveUpJob } from "../gave-up";

/**
 * Today (Operator Screens D0): "the digest, rendered. Same three numbers,
 * same order. Nothing on this page is a chart." The numbers come from
 * `todayCounts`, the query the daily digest reads too (D5), so the page
 * and the digest cannot disagree.
 *
 * Under them, Gave up (D-87; round 29 B·2, D6's rows): the jobs the system
 * stopped retrying. Gave up is its own section, not a number, and its
 * count is the rail's on Today. R47·125 adds a fourth number the digest
 * does not carry: flagged accounts, linking to D8's Flagged filter.
 *
 * Hi-viz marks a number that needs a person, and only when it is above
 * zero; bans are a record, not a task, so they are never hi-viz.
 */

const HOUR_SECONDS = 3600;

/**
How many Gave up rows show before "Show all" (round 29 B·2: "the two newest").
*/
const FIRST_SHOWN = 2;

/**
 * One of Today's four numbers (R55·196): a --panel card with the numeral in
 * TYPE.display, its label in TYPE.body and a MONO.xs caption. Hi-viz marks
 * a number that needs a person, and only above zero.
 */
function Stat({
  count,
  needsPerson,
  children,
  note,
  isNoteLoud = false,
}: Readonly<{
  count: number;
  needsPerson: boolean;
  children: ReactNode;
  note: ReactNode;
  /**
  The caption is hi-viz too while the number is (HIDDEN UNTIL YOU LOOK).
  */
  isNoteLoud?: boolean;
}>) {
  const isLoud = needsPerson && count > 0;
  return (
    <li className="relative flex flex-col gap-2 rounded-card border border-hairline bg-panel p-5">
      <span
        className={`font-display text-display ${isLoud ? "text-hiviz-text" : "text-ink"}`}
      >
        {count}
      </span>
      <span className="text-body">{children}</span>
      <Mono
        step="xs"
        className={isNoteLoud && isLoud ? "text-hiviz-text" : "text-muted"}
      >
        {note}
      </Mono>
    </li>
  );
}

/**
 * When a job last failed: the time alone on the Desk's own day ("04:12"),
 * the date with it on any other ("Sep 15 22:40"). UTC, as the date at the
 * top of the page is.
 */
/**
 * Gave up's tally, "[3 jobs · oldest 45m]" in hi-viz, said "3 jobs,
 * oldest 45 minutes" (#1124, owner 2026-12-03). The drawn tally stays one
 * `Bracketed`, hidden whole beside the one said text node.
 */
function GaveUpTally({
  count,
  oldestAt,
  asOf,
}: Readonly<{
  count: number;
  oldestAt: number | undefined;
  asOf: number;
}>): JSX.Element {
  const jobs = `${String(count)} ${count === 1 ? "job" : "jobs"}`;
  const age = oldestAt === undefined ? undefined : asOf - oldestAt;
  const drawn = (
    <Bracketed step="sm" className="text-hiviz-text">
      {age === undefined ? jobs : `${jobs} · oldest ${spanLabel(age)}`}
    </Bracketed>
  );
  if (age === undefined) return drawn;
  return (
    <span>
      <span aria-hidden="true">{drawn}</span>
      <span className="sr-only">{`${jobs}, oldest ${spanSaid(age)}`}</span>
    </span>
  );
}

/**
 * The waiting card's caption (R55·196): NOTHING WAITING at zero,
 * otherwise the oldest's wait in whole hours, "OLDEST · 19H", said
 * "oldest 19 hours" (#1124, owner 2026-12-03).
 */
function waitingNote(oldestAt: number | undefined, asOf: number): JSX.Element {
  if (oldestAt === undefined) return <>Nothing waiting</>;
  const hours = Math.floor((asOf - oldestAt) / HOUR_SECONDS);
  return (
    <Spoken
      shown={`Oldest · ${String(hours)}h`}
      said={`oldest ${String(hours)} ${hours === 1 ? "hour" : "hours"}`}
    />
  );
}

/**
 * The flagged card's caption (R55·196): NONE FLAGGED at zero, otherwise
 * how long the longest-flagged account has waited, "OLDEST · 2D".
 */
export function flaggedNote(
  oldestAt: number | undefined,
  asOf: number,
): JSX.Element {
  if (oldestAt === undefined) return <>None flagged</>;
  const age = asOf - oldestAt;
  // #1124 (owner, 2026-12-03): "2d" said as words.
  return (
    <Spoken
      shown={`Oldest · ${spanLabel(age)}`}
      said={`oldest ${spanSaid(age)}`}
    />
  );
}

export function lastTryOf(at: number, asOf: number): string {
  const time = timeOfDay(at);
  const isToday = monthDayLabel(at) === monthDayLabel(asOf);
  return isToday ? time : `${monthDayLabel(at)} ${time}`;
}

/**
 * What each job is called in its row's caption. "Conditions" is the UI
 * lexicon's word for weather.
 */
function kindLabel(): Readonly<Record<GaveUpKind, string>> {
  return {
    enrichment: "Enrichment",
    weather: "Conditions",
    import: "Import",
    reminder: "Reminder",
  };
}

/**
The board's two control treatments: a pill for a retry, bare text for Drop.
*/
function pill() {
  return "cursor-pointer rounded-pill border border-hairline-2 px-4 py-2 text-ink";
}
function pillUnavailable() {
  return "cursor-default rounded-pill border border-hairline px-4 py-2 text-muted";
}
// No side padding: wrapped under the pills on a phone, Drop's word starts
// on the row's edge, not 8 in (#1137 DESK-06). `target` keeps its 44.
function bare() {
  return "cursor-pointer py-2 text-muted";
}

type Retry = (input: {
  data: { id: string; step: "again" | "extract"; tries: number };
}) => Promise<unknown>;
type Drop = (input: {
  data: { id: string; tries: number };
}) => Promise<unknown>;

/**
 * One press on a row: which row and which control, so its label breathes
 * and its band shows under that row only, and the tries the row showed
 * as it was pressed.
 */
interface Press {
  readonly id: string;
  readonly control: "again" | "extract" | "drop";
  readonly tries: number;
}

function JobControl({
  label,
  pendingLabel,
  pending,
  className,
  unavailable = false,
  onPress,
}: Readonly<{
  label: string;
  pendingLabel: string;
  pending: boolean;
  className: string;
  unavailable?: boolean;
  onPress: () => void;
}>) {
  const busy = inFlight(pending);
  return (
    <button
      type="button"
      className={`target ${className}`}
      {...busy}
      aria-disabled={unavailable || busy["aria-disabled"]}
      onClick={() => {
        if (!unavailable) onPress();
      }}
    >
      <Mono step="sm">
        <PendingLabel
          label={label}
          pendingLabel={pendingLabel}
          pending={pending}
          // Bare text (Drop) sits flush with the row's left edge, so the
          // wider [Dropping] layer must not centre it away; a pill centres
          // (#627 G-21).
          align={className === bare() ? "start" : "center"}
        />
      </Mono>
    </button>
  );
}

interface JobRowProps {
  readonly job: GaveUpJob;
  readonly asOf: number;
  /**
  The press still waiting on the server, on whichever row: none at rest.
  */
  readonly inFlight: Press | undefined;
  readonly band: ReactNode;
  readonly onPress: (control: Press["control"]) => void;
}

function JobRow({ job, asOf, inFlight, band, onPress }: JobRowProps) {
  const isPending = (control: Press["control"]) =>
    inFlight?.id === job.id && inFlight.control === control;
  const tries = job.tries === 1 ? "1 try" : `${String(job.tries)} tries`;
  const isEnrichment = job.kind === "enrichment";
  return (
    <li className="flex flex-col gap-3 border-t border-hairline py-4">
      <span className="flex items-baseline gap-4">
        <Mono step="xs" className="text-hiviz-text">
          {kindLabel()[job.kind]}
        </Mono>
        <Mono step="xs" className="text-muted">
          <Spoken
            shown={`${spanLabel(asOf - job.firstFailedAt)} ago`}
            said={`${spanSaid(asOf - job.firstFailedAt)} ago`}
          />
        </Mono>
      </span>
      <span className="flex flex-col gap-1">
        <span className="font-semibold">{job.doing}</span>
        <span className="text-quiet">{job.reason}</span>
        <Mono step="xs" className="text-muted">
          {`${tries} · last ${lastTryOf(job.lastFailedAt, asOf)}`}
        </Mono>
        {job.rawError === undefined ? undefined : (
          // Review's fold mark, the text ▸ in the label's colour, not the
          // browser's triangle; its 44 target overlaps the gaps around it,
          // so a row with it is spaced like one without (G-21).
          <details className="group">
            <summary className="target -my-3 flex cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden">
              <Mono step="xs" className="text-muted">
                {"Raw error "}
                <span aria-hidden="true" className="group-open:hidden">
                  ▸
                </span>
                <span aria-hidden="true" className="hidden group-open:inline">
                  ▾
                </span>
              </Mono>
            </summary>
            <Mono step="md" className="text-quiet">
              {job.rawError}
            </Mono>
          </details>
        )}
      </span>
      <span className="flex flex-wrap gap-2">
        <JobControl
          label={isEnrichment ? "Re-fetch page" : "Retry"}
          pendingLabel={isEnrichment ? "Re-fetching" : "Retrying"}
          pending={isPending("again")}
          className={pill()}
          onPress={() => {
            onPress("again");
          }}
        />
        {isEnrichment ? (
          <JobControl
            label="Re-run extraction"
            pendingLabel="Re-running"
            pending={isPending("extract")}
            className={job.hasStoredPage ? pill() : pillUnavailable()}
            unavailable={!job.hasStoredPage}
            onPress={() => {
              onPress("extract");
            }}
          />
        ) : undefined}
        <JobControl
          label="Drop"
          pendingLabel="Dropping"
          pending={isPending("drop")}
          className={bare()}
          onPress={() => {
            onPress("drop");
          }}
        />
      </span>
      {band}
    </li>
  );
}

/**
 * Gave up, under Today's three numbers (round 29 B·2): the two newest
 * jobs, then "+ N more · Show all", which expands in place. At zero the
 * section is one line. A retry or a drop waits for the server (never
 * optimistic, round 23 #9) and then reloads the page's data, which is
 * what takes the row away.
 *
 * A press carries the tries its row shows, so the server can hold it to
 * the failure the operator read. One it refuses reads the page again
 * (`whileFresh`), so the next press of the row carries what it then
 * shows.
 */
interface GaveUpProps {
  readonly jobs: readonly GaveUpJob[];
  readonly count: number;
  readonly oldestAt: number | undefined;
  readonly asOf: number;
  readonly retry: Retry;
  readonly drop: Drop;
  readonly onChanged: () => Promise<void>;
}

function GaveUp({
  jobs,
  count,
  oldestAt,
  asOf,
  retry,
  drop,
  onChanged,
}: GaveUpProps) {
  const [isExpanded, setExpanded] = useState(false);
  const [pressed, setPressed] = useState<Press>();
  const action = useControlAction<[Press]>({
    kicker: "Still here",
    action: async ({ id, control, tries }) => {
      await whileFresh(
        () =>
          control === "drop"
            ? drop({ data: { id, tries } })
            : retry({ data: { id, step: control, tries } }),
        () => {
          void onChanged();
        },
      );
      await onChanged();
    },
  });

  const shown = isExpanded ? jobs : jobs.slice(0, FIRST_SHOWN);
  const more = count - shown.length;
  return (
    <section aria-labelledby="desk-gave-up" className="flex flex-col gap-3">
      <span className="flex items-baseline gap-4">
        <h2
          id="desk-gave-up"
          className="m-0 font-display text-heading uppercase"
        >
          Gave up
        </h2>
        {count === 0 ? undefined : (
          <GaveUpTally count={count} oldestAt={oldestAt} asOf={asOf} />
        )}
      </span>
      <FormStatus>{action.status}</FormStatus>
      {count === 0 ? (
        <p className="m-0 text-muted">Nothing gave up.</p>
      ) : (
        // The list carries its own closing rule, full width, whether or not
        // Show all follows it (N3-14).
        <ul
          role="list"
          className="m-0 flex list-none flex-col border-b border-hairline p-0"
        >
          {shown.map((job) => (
            <JobRow
              key={job.id}
              job={job}
              asOf={asOf}
              inFlight={action.pending ? pressed : undefined}
              band={
                pressed?.id === job.id ? (
                  <ControlFailureBand
                    failure={action.failure}
                    onRetry={action.retry}
                    retryRef={action.retryRef}
                  />
                ) : undefined
              }
              onPress={(control) => {
                const press = { id: job.id, control, tries: job.tries };
                setPressed(press);
                void action.run(press);
              }}
            />
          ))}
        </ul>
      )}
      {!isExpanded && more > 0 ? (
        <button
          type="button"
          className="target cursor-pointer self-start text-muted"
          onClick={() => {
            setExpanded(true);
          }}
        >
          <Mono step="sm">{`+ ${String(more)} more · Show all`}</Mono>
        </button>
      ) : undefined}
    </section>
  );
}

/**
 * A line under Today's numbers that needs a person: a hi-viz mono kicker
 * over one plain sentence, and no button. OPS-11's skipped operator and
 * design 164's tripped breaker share it.
 */
function TodayNotice({
  part,
  kicker,
  children,
}: Readonly<{ part: string; kicker: string; children: string }>): JSX.Element {
  return (
    <p data-part={part} className="m-0 flex flex-col gap-1">
      <Mono step="xs" className="text-hiviz-text">
        {kicker}
      </Mono>
      <span className="text-body">{children}</span>
    </p>
  );
}

/**
 * OPS-11: this morning's digest skipped an operator whose address is not
 * confirmed, said where they will look when the email does not come. One
 * line per operator, named by @handle with the address masked (round 38
 * #62b), between the three numbers and Gave up, on the day it happened
 * (`deskToday` decides). Hi-viz kicker, because confirming the address
 * needs a person; no button, because that happens in the operator's own
 * Settings › Account.
 */
function DigestUnconfirmed({
  operator,
}: Readonly<{ operator: SkippedOperator }>): JSX.Element {
  // An operator with no runner profile has no handle to be named by.
  const whom =
    operator.handle === undefined ? "an operator" : `@${operator.handle}`;
  return (
    <TodayNotice part="digest-unconfirmed" kicker="Digest not emailed">
      {`Today's digest wasn't sent to ${whom}. Their email address, ${operator.address}, isn't confirmed.`}
    </TodayNotice>
  );
}

/**
 * Design 164: a hold breaker at its ceiling this hour, said where the
 * operator looks first. What stopped and what happens instead, per cause;
 * it clears itself as the hour drains, so there is nothing to press. An
 * undesigned surface (design-deltas item 95), composed as OPS-11's is.
 */
function breakerSays(): Readonly<Record<HoldCause, (count: string) => string>> {
  return {
    fingerprint: (count) =>
      `${count} uploads matched removed images in the last hour, the most held in one hour. New matches are screened like any photo until the hour clears.`,
    classifier: (count) =>
      `The screener hid ${count} photos in the last hour, the most it hides in one hour. New flags stay visible only to their owners until the hour clears.`,
    reports: (count) =>
      `Reports hid ${count} posts in the last hour, the most they hide in one hour. New ones go to Review without being hidden until the hour clears.`,
  };
}

function BreakerOver({
  reading,
}: Readonly<{ reading: CeilingReading }>): JSX.Element {
  return (
    <TodayNotice part="breaker-over" kicker="Holds paused">
      {breakerSays()[reading.cause](String(reading.count))}
    </TodayNotice>
  );
}

/**
 * Design 168: queued jobs the morning's drain could not reach, by the
 * skipped-digest line's shape, under Today's three numbers and only above
 * zero — D5's numbers stay three. The wait is in whole hours, as "Oldest ·
 * 19h" and the digest's Sentry line count it. Hi-viz, because a backlog
 * that outlives a drain needs a person to look at why.
 */
function RunningBehind({
  rows,
  oldestAt,
  asOf,
}: Readonly<{
  rows: number;
  oldestAt: number | undefined;
  asOf: number;
}>): JSX.Element | undefined {
  if (rows === 0) return undefined;
  const wait =
    oldestAt === undefined
      ? ""
      : ` The oldest has waited ${String(Math.floor((asOf - oldestAt) / HOUR_SECONDS))}h.`;
  return (
    <p data-part="running-behind" className="m-0 flex flex-col gap-1">
      <Mono step="xs" className="text-hiviz-text">
        Running behind
      </Mono>
      <span className="text-body">
        {`${outboxBehindSentence(rows)}${wait}`}
      </span>
    </p>
  );
}

export function Today({
  today,
  gaveUp,
  retry,
  drop,
  onChanged,
}: Readonly<{
  today: DeskToday;
  gaveUp: readonly GaveUpJob[];
  retry: Retry;
  drop: Drop;
  /**
  Reloads the page's data after a retry or a drop.
  */
  onChanged: () => Promise<void>;
}>) {
  const { counts, asOf } = today;
  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="desk-today" className="flex flex-col gap-8">
        <h1 id="desk-today" className="font-display text-title uppercase">
          {/* The board draws the date alone; heard alone, a heading that
              is only a date says nothing of what the page is (R-179).
              `normal-case`, so the capitals do not spell the word out. */}
          <span className="sr-only normal-case">Today, </span>
          {longDayLabel(asOf)}
        </h1>
        <ul
          role="list"
          aria-label="Today"
          className="m-0 grid list-none grid-cols-2 gap-3 p-0"
        >
          <Stat
            count={counts.waiting}
            needsPerson
            note={waitingNote(counts.oldestWaitingAt, asOf)}
          >
            waiting for a decision
          </Stat>
          <Stat
            count={counts.screenerUnfinished}
            needsPerson
            note="Hidden until you look"
            isNoteLoud
          >
            {counts.screenerUnfinished === 1 ? "photo" : "photos"} the screener
            couldn't finish
          </Stat>
          <Stat
            count={counts.bansThisWeek}
            needsPerson={false}
            note={`${String(counts.bansAllTime)} all time`}
          >
            {counts.bansThisWeek === 1 ? "ban" : "bans"} this week
          </Stat>
          {/* R47·125: after the others, shown at 0. R55·196: the whole
              card opens Runners → Flagged, its link stretched over it. */}
          <Stat
            count={counts.flaggedAccounts}
            needsPerson
            note={flaggedNote(counts.oldestFlaggedAt, asOf)}
          >
            <Link
              to="/desk/runners"
              search={{ filter: "flagged" }}
              // A 44 target that takes no height (R2-DESK-10): padding
              // against an equal negative margin (R55·180), so the label
              // sits on its neighbours' line; `after:` still stretches it
              // over the card.
              className="target inline-block -my-3 py-3 text-ink underline underline-offset-4 after:absolute after:inset-0"
            >
              flagged {counts.flaggedAccounts === 1 ? "account" : "accounts"}
            </Link>
          </Stat>
        </ul>
        {today.breakers.map((reading) => (
          <BreakerOver key={reading.cause} reading={reading} />
        ))}
        {today.skipped.map((operator) => (
          <DigestUnconfirmed key={operator.userId} operator={operator} />
        ))}
        <RunningBehind
          rows={counts.outboxBehind}
          oldestAt={counts.oldestBehindAt}
          asOf={asOf}
        />
      </section>
      <GaveUp
        jobs={gaveUp}
        count={counts.gaveUp}
        oldestAt={counts.oldestGaveUpAt}
        asOf={asOf}
        retry={retry}
        drop={drop}
        onChanged={onChanged}
      />
    </div>
  );
}

/**
 * The `/desk` page itself: Today inside the Desk's shell, reloading the
 * route's data after a retry or a drop. Here rather than in the route,
 * which may only wire (`server-functions-are-glue`).
 */
export function DeskTodayPage({
  today,
  gaveUp,
  retry,
  drop,
}: Readonly<{
  today: DeskToday;
  gaveUp: readonly GaveUpJob[];
  retry: Retry;
  drop: Drop;
}>) {
  const router = useRouter();
  return (
    <DeskShell current="today" today={today}>
      <Today
        today={today}
        gaveUp={gaveUp}
        retry={retry}
        drop={drop}
        onChanged={() => router.invalidate()}
      />
    </DeskShell>
  );
}
