import { counted } from "../../../../lib/counted";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { JSX } from "react";
import { z } from "zod";

import { DELETION_GRACE_S } from "../../../../lib/contracts/garments";
import { monthDayLabel, proseDayLabel } from "../../../../lib/dates";
import { keysOf } from "../../../../lib/narrow";
import { textUpTo } from "../../../../lib/sized";
import {
  Bracketed,
  ControlFailureBand,
  DeskDetail,
  DeskPaneName,
  FormStatus,
  Mono,
  QUIET_PILL,
  TextField,
  inFlight,
  useControlAction,
  useFormSubmit,
  DeskForm,
  PickOne,
} from "../../../../ui";
import {
  CLOSURE_HAIRLINES,
  closureRuleLabels,
  closureRuleSchema,
  closureRules,
  renameReasonSchema,
  renameReasons,
  type ClosureRule,
  type RenameReason,
} from "../../rules/contracts";
import { banUserInput, forceRenameInput } from "../../inputs";
import type { RenameOutcome } from "../rename";
import type {
  DeskRunner,
  RunnerCounts,
  RunnerState,
  RunnersFilter,
} from "../runners";
import { ClosedAccountPanel } from "./ClosedAccountPanel";
import { NotRenamedBand } from "./NotRenamedBand";
import { useFocusWhen } from "../../components/use-focus-when";

/**
 * Desk · Runners, "D8" (round 27 #22). A search and four filters over a
 * table of every account; a row click selects, and the selected runner's
 * right column holds the flag when one is open (D-161, R47·124), Rename
 * (#16), then Close account (D3's ban panel, moved here from the entry
 * view). **There is no separate runner page.** R47·124: nothing on D8
 * says "intimate".
 */

type Rename = (input: {
  data: { userId: string; nameReason: RenameReason };
}) => Promise<RenameOutcome>;
/**
Close account: the page's load time rides along, and the close is held to it (#1286).
*/
type Ban = (input: {
  data: { userId: string; reason: string; rule: ClosureRule; seenAt: number };
}) => Promise<unknown>;
/**
 * Reopen account (#1346) and Send deletion link (#1406) name the closure
 * the page showed, by its time.
 */
type OnClosed = (input: {
  data: { userId: string; bannedAt: number };
}) => Promise<unknown>;
/**
Keep account names the flag the page showed, by its time.
*/
type OnFlag = (input: {
  data: { userId: string; flaggedAt: number };
}) => Promise<unknown>;

/**
 * Each filter's word, in the order the filters show: a record, so the
 * compiler asks for every filter, and its keys keep this order.
 */
function filterLabel(): Readonly<Record<RunnersFilter["filter"], string>> {
  return {
    all: "All",
    reported: "Reported",
    closed: "Closed",
    // R47·124: last, with its count, shown at 0 too.
    flagged: "Flagged",
  };
}

function filters() {
  return keysOf(filterLabel()).map((value) => ({
    value,
    label: filterLabel()[value],
  }));
}

/**
The longest a reason's label is: each is the reason's own word.
*/
const RENAME_LABEL_MAX = 64;

export function renameLabels(): Readonly<Record<RenameReason, string>> {
  return z
    .record(renameReasonSchema, textUpTo(RENAME_LABEL_MAX))
    .parse(Object.fromEntries(renameReasons.map((reason) => [reason, reason])));
}

/**
 * What the operator is told after a Rename. A rename that lost a race
 * names the handle as it is now, so the operator can look at it before
 * pressing again (round 38 #60).
 */
export function renameMessage(outcome: RenameOutcome): string {
  if (outcome.kind === "renamed") return `Renamed to @${outcome.username}.`;
  if (outcome.kind === "taken") {
    return "That placeholder is taken. Press Rename again.";
  }
  if (outcome.kind === "moved") {
    return `The handle changed to @${outcome.username} before the rename landed. Nothing was renamed. Look at it, then press Rename again if it still has to go.`;
  }
  return "This runner has no handle to take away.";
}

/**
 * What D8 says after a Rename: a rename that did not happen and can be
 * pressed again, a taken placeholder or a handle that moved, in the
 * control band; anything else as a line.
 */
function RenameSaid({
  outcome,
}: Readonly<{ outcome: RenameOutcome | undefined }>): JSX.Element | undefined {
  if (outcome === undefined) return undefined;
  const said = renameMessage(outcome);
  return outcome.kind === "taken" || outcome.kind === "moved" ? (
    <NotRenamedBand message={said} />
  ) : (
    <p className="text-body">{said}</p>
  );
}

function joinedLabel(joinedAt: number): string {
  return new Date(joinedAt * 1000).toISOString().slice(0, 10);
}

/**
 * The line beside the title (round 28 #8): every account, newest first,
 * until a search or a filter narrows it, then how many match and where. A
 * filter alone counts the whole table; a search counts what it found.
 */
export function metaLine(
  filter: RunnersFilter,
  found: number,
  counts: RunnerCounts,
): string {
  const query = filter.query ?? "";
  if (query === "" && filter.filter === "all") {
    return `${counted(counts.all, "account", "accounts")} · newest first`;
  }
  const matched = query === "" ? counts[filter.filter] : found;
  const among =
    filter.filter === "all" ? "" : ` in ${filterLabel()[filter.filter]}`;
  return `${String(matched)} match${among}`;
}

/**
Round 28 #8: text links, the current one ink, semibold and underlined.
*/
function filterClass() {
  const classes =
    "target inline-flex items-center gap-1 px-2 text-body text-quiet";
  return classes;
}
function currentFilterClass() {
  const classes =
    "target inline-flex items-center gap-1 px-2 text-body font-semibold text-ink underline underline-offset-4";
  return classes;
}

function Search({
  filter,
  counts,
}: Readonly<{ filter: RunnersFilter; counts: RunnerCounts }>): JSX.Element {
  const navigate = useNavigate();
  const searched = filter.query ?? "";
  const [query, setQuery] = useState(searched);
  // Back between two searches keeps this mounted with a new `filter.query`
  // (#1351): the field follows the URL's query, during render, rather
  // than keeping the one it was first drawn with (`saved-switch.tsx`).
  const [lastSearched, setLastSearched] = useState(searched);
  if (searched !== lastSearched) {
    setLastSearched(searched);
    setQuery(searched);
  }
  return (
    <form
      method="get"
      role="search"
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void navigate({
          to: "/desk/runners",
          search: { query, filter: filter.filter },
        });
      }}
    >
      {/* The field holds to the 620 column, as Codes' form does (R58·277);
          the filters under it keep the page's width. */}
      <label className="target flex max-w-column flex-col gap-2">
        <Mono step="xs" className="text-muted">
          Handle or email
        </Mono>
        <input
          type="search"
          name="query"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          // The form contract's field at rest (R55·179), as Codes' Label
          // field is: `--panel` fill and the night ground's edge (G-10).
          className="min-h-field rounded-field border border-hairline bg-panel px-4 text-field dark:border-hairline-2"
        />
      </label>
      <nav aria-label="Filter runners" className="-mx-2 flex flex-wrap">
        {filters().map((option) => (
          <Link
            key={option.value}
            to="/desk/runners"
            search={{ query: filter.query, filter: option.value }}
            aria-current={option.value === filter.filter ? "page" : undefined}
            className={
              option.value === filter.filter
                ? currentFilterClass()
                : filterClass()
            }
          >
            {option.label}{" "}
            <Bracketed step="xs">{String(counts[option.value])}</Bracketed>
          </Link>
        ))}
      </nav>
    </form>
  );
}

/**
 * R55·201: the states that need a look stand out of a long table. ACTIVE,
 * the ordinary state, is --muted; CLOSED and PENDING DELETE keep the
 * Desk's full ink; FLAGGED is hi-viz.
 */
function stateToneClass() {
  const classes: Readonly<Record<RunnerState, string>> = {
    ACTIVE: "text-muted",
    "PENDING DELETE": "text-ink",
    CLOSED: "text-ink",
  };
  return classes;
}

/**
One state, in its tone.
*/
function StateTag({ state }: Readonly<{ state: RunnerState }>): JSX.Element {
  return (
    <Bracketed
      step="sm"
      className={`wide:whitespace-nowrap ${stateToneClass()[state]}`}
    >
      {state}
    </Bracketed>
  );
}

/**
 * A runner's state, and a hi-viz FLAGGED beside it while a flag is open,
 * each kept whole on its line (168.3: MONO.sm brackets). A closed account
 * that is leaving shows PENDING DELETE after CLOSED: its purge still runs.
 */
function StateTags({ runner }: Readonly<{ runner: DeskRunner }>): JSX.Element {
  return (
    // 8 apart (R60·327). A second tag wraps under the first, at the start,
    // each tag whole from `wide`; below `wide` a long tag still wraps
    // inside the cell (R58·276), so one [PENDING DELETE] does not set the
    // column's width and cut every handle (Design 335, #838). From desk
    // the usual pair is one line; with the tracks fixed (#1137 DESK-01),
    // [CLOSED] [PENDING DELETE] (182px) is the one that wraps rather than
    // leave the table.
    <span className="flex flex-wrap gap-x-2">
      <StateTag state={runner.state} />
      {runner.state === "CLOSED" && runner.deletion !== undefined ? (
        <StateTag state="PENDING DELETE" />
      ) : undefined}
      {runner.flaggedAt === undefined ? undefined : (
        <Bracketed step="sm" className="whitespace-nowrap text-hiviz-text">
          Flagged
        </Bracketed>
      )}
    </span>
  );
}

/**
How the table names a runner: their handle, or a dash when they have none.
*/
function handleOf(runner: DeskRunner): string {
  return runner.username === undefined ? "—" : `@${runner.username}`;
}

/**
 * Round 54 · 168.3: every cell one line. Handles and emails truncate, with
 * the whole value in a title and in the pane; numbers right-align. Below
 * `wide` (not drawn; a guess) the email sits under the handle, and Joined
 * and Runs are left to the pane, so the columns the filters are about
 * stay on screen.
 */
function cell() {
  return "px-3 py-3 align-baseline";
}
function numberCell() {
  return `${cell()} text-right`;
}
function wideCell() {
  return "max-wide:hidden";
}
/**
 * Holds a cell's text to the cell's share of the table, so it truncates
 * rather than widening its column: a one-track grid whose track may shrink
 * to nothing has no minimum width of its own, and pins none (DS4).
 */
function cut() {
  return "grid grid-cols-[minmax(0,1fr)]";
}
/**
 * The first cell's left edge, on every row the body draws (#1137 DESK-01).
 * The picked row's hi-viz bar is this border lit, and a table's borders
 * collapse, so half of it is taken from the table's width: a body that
 * drew it on some rows and not others moved every column by half its width
 * when a filter emptied the list. "Nobody in Closed." keeps it too.
 */
function leadCell() {
  return `${cell()} border-l-3 border-transparent`;
}

/**
 * The columns, each a fixed share of the table (R54·168d, #1137 DESK-01):
 * with `table-fixed` the heads set the tracks, so a filter never moves a
 * column and a long state tag never takes the handle's width. On a phone
 * only Handle, Reports and State show; State takes what is left. Each share
 * holds its head and its widest usual value whole at desk (a date, REPORTS,
 * and State's [ACTIVE] [FLAGGED]: 131px of the 142 State keeps beside the
 * pane at 1280). Handles and emails truncate, with the whole value in the
 * pane.
 */
function columns(): readonly { heading: string; className: string }[] {
  return [
    { heading: "Handle", className: `${cell()} w-1/2 wide:w-1/5` },
    { heading: "Email", className: `${cell()} ${wideCell()} w-1/6` },
    { heading: "Joined", className: `${cell()} ${wideCell()} w-1/6` },
    { heading: "Runs", className: `${numberCell()} ${wideCell()} w-1/12` },
    { heading: "Reports", className: `${numberCell()} w-1/6 wide:w-1/8` },
    { heading: "State", className: cell() },
  ];
}

function RunnerRow({
  runner,
  selected,
  onSelect,
  focusName,
}: Readonly<{
  runner: DeskRunner;
  selected: boolean;
  onSelect: () => void;
  /**
  R47·124: where focus lands once a decision clears the runner's flag.
  */
  focusName: boolean;
}>): JSX.Element {
  const nameRef = useFocusWhen(focusName);
  const handle = handleOf(runner);
  return (
    <tr
      aria-selected={selected}
      onClick={onSelect}
      // Round 27 #22: the picked row takes the panel's fill and a hi-viz
      // bar at its left edge.
      className="group cursor-pointer border-b border-hairline aria-selected:bg-panel"
    >
      <td className={`${leadCell()} group-aria-selected:border-hi-viz`}>
        <span className={cut()}>
          <button
            ref={nameRef}
            type="button"
            title={handle}
            // Its 44 inside the cell's 12 + 12, not stacked on them, so a
            // one-line row is the board's height (#1137 DESK-01, as Codes).
            className="target -my-3 block w-full truncate py-3 text-left font-semibold"
            onClick={onSelect}
          >
            {handle}
          </button>
          <span
            title={runner.email}
            className="block truncate text-small text-quiet wide:hidden"
          >
            {runner.email}
          </span>
        </span>
      </td>
      <td title={runner.email} className={`${cell()} ${wideCell()}`}>
        <span className={cut()}>
          <span className="truncate">{runner.email}</span>
        </span>
      </td>
      <td className={`${cell()} ${wideCell()} whitespace-nowrap`}>
        <Mono step="md">{joinedLabel(runner.joinedAt)}</Mono>
      </td>
      <td className={`${numberCell()} ${wideCell()}`}>
        <Mono step="md">{String(runner.runs)}</Mono>
      </td>
      <td className={numberCell()}>
        <Mono
          step="md"
          className={runner.reports > 0 ? "text-hiviz-text" : "text-muted"}
        >
          {String(runner.reports)}
        </Mono>
      </td>
      <td className={cell()}>
        <StateTags runner={runner} />
      </td>
    </tr>
  );
}

/**
 * Where the first row would be when nothing matches: round 28 #8's words
 * for a search, and "Nobody in {Filter}." for a filter alone (owner,
 * 2026-11-12). A search under a filter names the filter, and offers the
 * same search over every runner in place of the hint (round 71 #412).
 */
function NoRunners({
  filter,
}: Readonly<{ filter: RunnersFilter }>): JSX.Element {
  const query = filter.query ?? "";
  return (
    <tr>
      <td colSpan={columns().length} className={leadCell()}>
        {query === "" ? (
          <p className="m-0 text-body">{`Nobody in ${filterLabel()[filter.filter]}.`}</p>
        ) : (
          <NoMatch query={query} filter={filter.filter} />
        )}
      </td>
    </tr>
  );
}

/**
 * A search that found nobody (round 71 #412). Under All, round 28 #8's
 * sentence and its hint; under a filter, the sentence names it, and
 * "Search all runners" keeps the query and sets All.
 */
function NoMatch({
  query,
  filter,
}: Readonly<{ query: string; filter: RunnersFilter["filter"] }>) {
  if (filter === "all") {
    return (
      <span className="flex flex-col gap-1">
        <span className="text-body">{`No runner matches "${query}".`}</span>
        <span className="text-small text-quiet">
          Search by handle without the @, or by the whole email.
        </span>
      </span>
    );
  }
  return (
    <span className="flex flex-col gap-1">
      <span className="text-body">{`No runner in ${filterLabel()[filter]} matches "${query}".`}</span>
      <Link
        to="/desk/runners"
        search={{ query, filter: "all" }}
        className="target self-start text-small text-ink underline underline-offset-4"
      >
        Search all runners
      </Link>
    </span>
  );
}

/**
What a panel acting on the selected runner is handed.
*/
interface PanelProps<TAction> {
  runner: DeskRunner;
  act: TAction;
  onDone: () => void;
}

function RenamePanel({
  runner,
  act: rename,
  onDone,
}: Readonly<PanelProps<Rename>>): JSX.Element {
  // Nothing chosen is `undefined`, which the schema refuses with its own
  // message; the select sees it as the "—" option's value.
  const [reason, setReason] = useState<RenameReason | undefined>();
  const [said, setSaid] = useState<RenameOutcome | undefined>();
  const form = useFormSubmit({
    carry: "page",
    schema: forceRenameInput(),
    action: (values) => rename({ data: values }),
    onSuccess: (outcome) => {
      setSaid(outcome);
      onDone();
    },
    successMessage: "Rename sent.",
  });
  return (
    <DeskForm
      form={form}
      title="Rename"
      className="flex flex-col gap-3 border border-hairline p-4"
      onSubmit={() => {
        void form.submit({
          userId: runner.userId,
          shown: runner.username,
          nameReason: reason,
        });
      }}
      submit={{ label: "Rename", pendingLabel: "Renaming" }}
    >
      <PickOne<RenameReason>
        name="nameReason"
        label="Why the name has to go"
        options={renameReasons}
        optionLabels={renameLabels()}
        schema={renameReasonSchema}
        value={reason}
        onChange={setReason}
        field={form.field}
        error={form.fieldErrors.nameReason}
      />
      <p className="text-small text-quiet">
        The handle becomes @runner_ and four digits, and the old one is never
        given to anyone else. They pick a new one on their next visit.
      </p>
      <RenameSaid outcome={said} />
    </DeskForm>
  );
}

const CLOSE_LABELS = { reason: "Why", rule: "Which rule it breaks" } as const;

function CloseAccountPanel({
  runner,
  act: ban,
  onDone,
  now,
}: Readonly<PanelProps<Ban> & { now: number }>): JSX.Element {
  const [reason, setReason] = useState("");
  const [rule, setRule] = useState<ClosureRule | undefined>();
  const form = useFormSubmit({
    carry: "page",
    schema: banUserInput(),
    action: (values) => ban({ data: values }),
    onSuccess: onDone,
    successMessage: "Account closed.",
    // The error summary names each field as it is labelled on screen.
    labels: CLOSE_LABELS,
  });
  return (
    <DeskForm
      form={form}
      title="Close account"
      className="flex flex-col gap-3 border border-hairline p-4"
      onSubmit={() => {
        void form.submit({ userId: runner.userId, reason, rule, seenAt: now });
      }}
      submit={{ label: "Close account", pendingLabel: "Closing" }}
    >
      <TextField
        name="reason"
        label={CLOSE_LABELS.reason}
        value={reason}
        onChange={setReason}
        field={form.field}
        error={form.fieldErrors.reason}
        hint="Their notice quotes this back to them."
        autoComplete="off"
      />
      {/* C8 (D-145): the notice names the rule, or none for suspected
          CSAM, which stays silent. */}
      <PickOne<ClosureRule>
        name="rule"
        label={CLOSE_LABELS.rule}
        options={closureRules}
        optionLabels={closureRuleLabels}
        // Round 39 #76, round 64 #373: the terms' rules, a hairline,
        // Under 18, a hairline, then CSAM.
        hairlinesBefore={CLOSURE_HAIRLINES}
        schema={closureRuleSchema}
        value={rule}
        onChange={setRule}
        field={form.field}
        error={form.fieldErrors.rule}
      />
      {/* Round 64 #373: above the submit while Under 18 is picked, and
          still there if the submit fails. Desk days are UTC. */}
      {rule === "under_18" ? (
        <p className="m-0 text-small">
          {`Closing for age also deletes the account on ${proseDayLabel(now + DELETION_GRACE_S)}. No link is sent.`}
        </p>
      ) : undefined}
    </DeskForm>
  );
}

/**
 * What Keep account says once it works (#1636 A5; owner, 2026-12-08): the
 * panel goes with the flag, so nothing drawn says it. The runner by their
 * handle, or by their email when they have none, as the pane names them.
 */
export function keptSaid(runner: DeskRunner): string {
  const whose =
    runner.username === undefined ? runner.email : `@${runner.username}`;
  return `Kept ${whose}'s account. The flag is cleared.`;
}

/**
 * An open flag (D-161 1): an intimate-image removal of theirs, and no
 * decision on the account since. Keep account clears it; Close account,
 * below, is the other answer. Nothing closes the account by itself.
 *
 * Its sentences go to the page's region, which outlives the pane: a Keep
 * in Flagged takes the runner off the list, and the pane with them
 * (#1636 A5).
 */
function FlaggedPanel({
  runner,
  flaggedAt,
  act,
  onDone,
  announce,
}: Readonly<
  PanelProps<OnFlag> & {
    flaggedAt: number;
    announce: (sentence: string) => void;
  }
>): JSX.Element {
  const control = useControlAction({
    action: () => act({ data: { userId: runner.userId, flaggedAt } }),
    kicker: "Still flagged",
    succeeded: keptSaid(runner),
    onSuccess: onDone,
  });
  useEffect(() => {
    announce(control.status);
  }, [announce, control.status]);
  return (
    <section className="flex flex-col gap-3 border border-hiviz-text p-4">
      <h2 className="m-0">
        <Mono step="xs" className="text-hiviz-text">
          Flagged
        </Mono>
      </h2>
      <p className="text-body">{`A takedown of an image they posted was upheld on ${monthDayLabel(flaggedAt)}. Nothing has happened to the account. Keep it, or ban it below.`}</p>
      <button
        type="button"
        {...inFlight(control.pending)}
        // R47·124: Keep account is an outline pill, beside Close account's
        // chalk below.
        className={`target ${QUIET_PILL}`}
        onClick={() => {
          void control.run();
        }}
      >
        Keep account
      </button>
      <ControlFailureBand
        failure={control.failure}
        onRetry={control.retry}
        retryRef={control.retryRef}
      />
    </section>
  );
}

/**
 * Whose panels these are (round 27 #22, 168.3): the whole handle and
 * email the table may have cut short, the state, and the counts.
 */
function RunnerHead({ runner }: Readonly<{ runner: DeskRunner }>): JSX.Element {
  return (
    <div className="flex flex-col gap-2">
      <DeskPaneName>
        <p className="m-0 text-heading font-bold wrap-anywhere">
          {handleOf(runner)}
        </p>
      </DeskPaneName>
      <span className="text-small text-quiet wrap-anywhere">
        {runner.email}
      </span>
      <StateTags runner={runner} />
      <Mono step="xs" className="text-muted">
        {`${counted(runner.runs, "run", "runs")} · ${counted(runner.reports, "report", "reports")} on name · `}
        <span className="whitespace-nowrap">{`joined ${joinedLabel(runner.joinedAt)}`}</span>
      </Mono>
    </div>
  );
}

/**
 * The selected runner's right column: Rename, any open flag, then Close
 * account, or Reopen once closed.
 */
function RunnerPanels({
  runner,
  acts,
  now,
  onDone,
  onCleared,
  announce,
}: Readonly<{
  runner: DeskRunner;
  acts: Readonly<{
    rename: Rename;
    ban: Ban;
    unban: OnClosed;
    keep: OnFlag;
    sendLink: OnClosed;
  }>;
  now: number;
  onDone: () => void;
  /**
  After Keep, a ban or an unban of a flagged runner: each one clears the
  flag (R47·124).
  */
  onCleared: (userId: string) => void;
  /**
  Puts a sentence in the page's region, which outlives this column.
  */
  announce: (sentence: string) => void;
}>): JSX.Element {
  const { bannedAt } = runner;
  const isClosed = bannedAt !== undefined;
  const onDecided =
    runner.flaggedAt === undefined
      ? onDone
      : () => {
          onCleared(runner.userId);
        };
  return (
    <>
      <RunnerHead runner={runner} />
      {/* R47·124: at the top of the column. */}
      {isClosed || runner.flaggedAt === undefined ? undefined : (
        <FlaggedPanel
          key={`flag-${runner.userId}`}
          runner={runner}
          flaggedAt={runner.flaggedAt}
          act={acts.keep}
          onDone={onDecided}
          announce={announce}
        />
      )}
      <RenamePanel
        key={`rename-${runner.userId}`}
        runner={runner}
        act={acts.rename}
        onDone={onDone}
      />
      {bannedAt === undefined ? (
        <CloseAccountPanel
          key={`close-${runner.userId}`}
          runner={runner}
          act={acts.ban}
          onDone={onDecided}
          now={now}
        />
      ) : (
        <ClosedAccountPanel
          key={`closed-${runner.userId}`}
          runner={runner}
          bannedAt={bannedAt}
          now={now}
          reopen={acts.unban}
          sendLink={acts.sendLink}
          onDone={onDecided}
        />
      )}
    </>
  );
}

/**
 * Where focus goes once a decision clears a runner's flag (R47·124): to
 * their name, once, in the list it was cleared in. When the reload has
 * taken them off the list, as Flagged does, there is no name to land on,
 * so focus goes to the page's h1 (#1636 A5; owner, 2026-12-08). Each
 * holds only for the list it was meant for, so a later list (another
 * filter) that draws their row again, or leaves it out, does not take
 * focus.
 */
function useClearedFocus(runners: readonly DeskRunner[]) {
  const [cleared, setCleared] = useState<
    | Readonly<{
        userId: string;
        among: readonly DeskRunner[];
        reloaded?: readonly DeskRunner[];
      }>
    | undefined
  >();
  // The first list after the one it was cleared in is the reload's: held
  // as it arrives, so the next list is not taken for it.
  if (
    cleared !== undefined &&
    cleared.among !== runners &&
    cleared.reloaded === undefined
  ) {
    setCleared({ ...cleared, reloaded: runners });
  }
  const clearedId = cleared?.among === runners ? cleared.userId : undefined;
  const hasLeft =
    cleared?.reloaded === runners &&
    runners.every((runner) => runner.userId !== cleared.userId);
  return {
    clearedId,
    focusHeading: useFocusWhen(hasLeft),
    clear: (userId: string) => {
      setCleared({ userId, among: runners });
    },
  };
}

export function DeskRunners({
  runners,
  counts,
  filter,
  now,
  ...acts
}: Readonly<{
  runners: readonly DeskRunner[];
  filter: RunnersFilter;
  /**
  The page's load time, in epoch seconds (round 64's link states).
  */
  now: number;
  /**
  Every filter's whole-table count (round 28 #8; Flagged's per R47·124).
  */
  counts: RunnerCounts;
  rename: Rename;
  ban: Ban;
  unban: OnClosed;
  keep: OnFlag;
  sendLink: OnClosed;
}>): JSX.Element {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const { clearedId, focusHeading, clear } = useClearedFocus(runners);
  // The page's region, for a panel whose result leaves with the pane.
  const [said, setSaid] = useState("");
  const selected = runners.find((runner) => runner.userId === selectedId);
  const refresh = (): void => {
    void router.invalidate();
  };

  return (
    <section aria-labelledby="desk-runners" className="flex flex-col gap-6">
      <span className="flex flex-wrap items-baseline gap-3">
        <h1
          id="desk-runners"
          ref={focusHeading}
          tabIndex={-1}
          className="m-0 font-display text-title uppercase"
        >
          Runners
        </h1>
        <Bracketed step="sm" className="text-muted">
          {metaLine(filter, runners.length, counts)}
        </Bracketed>
      </span>
      <Search filter={filter} counts={counts} />
      {/* 168.3: the table and its pane (DeskDetail). */}
      <DeskDetail
        onUnpick={() => {
          setSelectedId(undefined);
        }}
        idle={
          <p className="m-0 text-small text-quiet">
            Pick a runner to rename or close.
          </p>
        }
        picked={
          selected === undefined
            ? undefined
            : {
                name: `@${selected.username ?? selected.email}`,
                detail: (
                  <RunnerPanels
                    runner={selected}
                    acts={acts}
                    now={now}
                    onDone={refresh}
                    onCleared={(userId) => {
                      clear(userId);
                      refresh();
                    }}
                    announce={setSaid}
                  />
                ),
              }
        }
      >
        <table className="w-full table-fixed text-left">
          <thead>
            <tr className="border-b border-hairline">
              {columns().map(({ heading, className }) => (
                <th key={heading} scope="col" className={className}>
                  <Mono step="xs" className="text-muted">
                    {heading}
                  </Mono>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runners.length === 0 ? <NoRunners filter={filter} /> : undefined}
            {runners.map((runner) => (
              <RunnerRow
                key={runner.userId}
                runner={runner}
                selected={runner.userId === selectedId}
                focusName={runner.userId === clearedId}
                onSelect={() => {
                  setSelectedId(runner.userId);
                }}
              />
            ))}
          </tbody>
        </table>
      </DeskDetail>
      <FormStatus>{said}</FormStatus>
    </section>
  );
}
