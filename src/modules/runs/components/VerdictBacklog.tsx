import { Link, useRouter } from "@tanstack/react-router";
import type { JSX, KeyboardEvent } from "react";
import { Fragment, useEffect, useId, useRef, useState } from "react";

import type { VerdictValue } from "../../../lib/contracts";
import { measuredLine } from "../../../lib/contracts/measures";
import type { Units } from "../../../lib/contracts";
import { proseDayLabel, runDayOf } from "../../../lib/dates";
import { newUlid } from "../../../lib/ids";
import { whileFresh } from "../../../lib/seen-revision";
import {
  ACTION_HOVER_CLASS,
  Bracketed,
  classifyFailure,
  ControlFailureBand,
  dotted,
  FieldMessage,
  Mono,
  MONO_CLASS,
  PendingLabel,
  PhoneBell,
  Spoken,
  verdictHue,
  WeatherAttribution,
} from "../../../ui";
import type { ControlFailure } from "../../../ui";
import type {
  BacklogKit,
  BacklogRow,
  BacklogSuggestion,
  Conditions,
} from "../../../lib/contracts";
import type { VerdictSlot } from "../backlog-keys";
import { setConditionsForms } from "../run-conditions";
import { actionForKey, rowAfterMove, verdictKeys } from "../backlog-keys";

/**
 * DS2 — the one wide layout v1 earns.
 *
 * *"A row per imported run with no outfit. **Each row is A3's three
 * inputs laid flat** — outfit, verdict, save — not a new form."* The
 * reason it exists is the keyboard: *"the phone version is six S1
 * prompts, each opening an A3 sheet — six round trips for six decisions
 * the runner can make in twelve seconds once the conditions and their
 * usual kit are side by side. The table doesn't add inputs; it removes
 * the trips."*
 *
 * Two things follow from "not a new form" and both are load-bearing.
 * Editing an outfit still opens A2, as the route it already is — a `Link`,
 * not a picker rebuilt here. And a row saves through the same `attachKit`
 * + `submitVerdict` the phone calls, so *"verdicts saved here count
 * exactly like verdicts from the phone. There is no 'bulk' rule — every
 * row is one A3."*
 *
 * A saved row **stays where it is**: *"it leaves the list on the next
 * visit, not on save — motion has no 'row flies away'."*
 */

/**
 * The slot's shape, which is DS2's own: a shrunk, square-cornered mono
 * key, in capitals as MONO.xs is everywhere (D1-11; `ui/Mono` pairs the
 * step with `uppercase`, and the accessible name stays in normal case). Its *colour* is not DS2's to choose — see `ui/verdictHue`, which A3
 * reads too, so the two mirrored surfaces cannot drift apart (round 19).
 */
const SLOT_BASE = `inline-flex flex-col items-center justify-center rounded-none border px-0.5 text-center ${MONO_CLASS.xs} desk:min-w-min desk:px-2`;
const SLOT_RESTING = `${SLOT_BASE} border-hairline-2 font-normal text-quiet`;

/**
 * Resting, or chosen and wearing its verdict's T2 hue.
 *
 * A resting slot is `--quiet` rather than `--muted`, which is the board's
 * own off state. The hue is read from the value's sign by `verdictHue`, so
 * both cold steps are pink and both warm steps grey — round 16: *"hue
 * follows T2 and **position carries the degree**, as AB1 says it must."*
 */
function slotClass(value: VerdictValue, isChosen: boolean): string {
  return isChosen
    ? `${SLOT_BASE} font-bold ${verdictHue(value)}`
    : SLOT_RESTING;
}

/**
 * The day a row's run happened, where it happened (R-96).
 *
 * A late-evening Chicago run is the Monday it was run on, not the Tuesday
 * UTC had reached; the zone comes from the run's own observation. A run
 * with none — indoor, a typed temperature, an hour cached before zones
 * were stored — is dated in its runner's saved zone, as every other screen
 * dates it (`runDayOf`; owner, 2026-11-20, #925, #1578), and in UTC only
 * when the runner has no place saved either.
 *
 * Every date the row shows goes through here — the cell, the rail, and
 * what the live region says on save — so a row cannot be one day in the
 * table and another in the announcement.
 */
function runDay(row: BacklogRow, runnerZone: string | undefined): string {
  return runDayOf(row.startedAt, row.conditions?.timeZone, runnerZone);
}

/**
 * The row's and the rail's conditions, as one measured line.
 *
 * **The actual temperature, and wind in the runner's units.** It led with
 * feels-like and wrote `WIND ${windKph}` — kph for everybody — which is how
 * task 115 misread DS2's `41°F · 88% · MIST · SE 9`. Found by the
 * 2026-09-22 reconciliation sweep, where a runner set to miles read
 * `36° · light rain · WIND 15` for a 41°F morning with a 9mph wind.
 *
 * Still short of the board by two fields, both recorded rather than faked:
 * humidity is in the observations table but not in `Conditions`, and wind
 * *direction* is not stored at all.
 */
function conditionsLine(
  conditions: Conditions,
  units: Units,
): { shown: string; said: string } {
  // A line of measures (round 52 #158): drawn, and said in words.
  return measuredLine(
    [
      [{ kind: "temp", tempC: conditions.tempC }],
      [{ kind: "word", word: conditions.condition }],
      [{ kind: "wind", windKph: conditions.windKph }],
    ],
    units,
  );
}

/**
 * The conditions cell. A provider's reading is the measured line in the
 * dialed text colour. A band the runner set reads as the runs list draws
 * it (R2-RUNS-04): `SET · 42–51° · DRY` in the label colour, never its
 * stored middle, the storage word "manual" or a wind nobody measured
 * (round 26, item 2).
 */
function ConditionsCell({
  conditions,
  units,
}: Readonly<{ conditions: Conditions; units: Units }>): JSX.Element {
  if (conditions.source === "manual") {
    return (
      <Mono step="sm" className="text-label">
        <Spoken
          {...setConditionsForms(conditions.tempC, conditions.sky, units.temp)}
        />
      </Mono>
    );
  }
  return (
    <Mono step="sm" className="text-dialed-text">
      <Spoken {...conditionsLine(conditions, units)} />
    </Mono>
  );
}

/**
 * A row's conditions, or the words for none.
 */
function RowConditions({
  row,
  units,
}: Readonly<{ row: BacklogRow; units: Units }>): JSX.Element {
  return row.conditions === undefined ? (
    <Mono step="sm" className="text-quiet">
      No conditions
    </Mono>
  ) : (
    <ConditionsCell conditions={row.conditions} units={units} />
  );
}

/**
 * A kit as the row draws it: its pieces' names on one line, truncated at
 * the desk rather than stacking chips (Round 55 · 236), in full on a card.
 *
 * An entry saved with nothing on it says so in words, rather than leaving
 * an empty cell that reads as a failed load.
 */
function KitLine({ kit }: Readonly<{ kit: BacklogKit }>): JSX.Element {
  if (kit.itemNames.length === 0) {
    return <span className="text-small text-quiet">No kit on this run</span>;
  }
  return (
    <span
      data-part="kit-line"
      className="block text-small text-quiet desk:truncate"
    >
      {kit.itemNames.join(", ")}
    </span>
  );
}

/**
 * The outfit cell: the kit this row will save, or the offer of one.
 *
 * *"Same as Monday? Use · Pick"* — and `Pick` is A2 at its own route,
 * which at width is the centred panel. That is the whole of "editing an
 * outfit still opens A2 in the panel": no picker is rebuilt here.
 *
 * **A run that already has a kit offers neither.** It is in the backlog
 * for its verdict alone (the owner's ruling), and `attachKit` never
 * replaces a kit — so the row shows the kit the verdict will be saved
 * against, and saves only the verdict.
 */
function OutfitCell({
  runId,
  dayId,
  suggestion,
  chosen,
  onUse,
}: Readonly<{
  runId: string;
  /**
   * The id of the row's visible day cell, which describes Use and Pick as
   * it describes the verdict buttons (D-187): the name is the visible
   * word. Use is described by its "Same as …?" line first, the kit it
   * takes, and Pick is heard "Pick a kit" (Round 71 · 417).
   */
  dayId: string;
  suggestion: BacklogSuggestion | undefined;
  chosen: BacklogKit | undefined;
  onUse: (kit: BacklogSuggestion) => void;
}>): JSX.Element {
  if (chosen !== undefined) return <KitLine kit={chosen} />;

  return (
    <div className="flex items-center gap-2">
      {/* Round 20: "Same as …?" offers the nearest kit; with nothing near
          enough the cell says so — "No usual kit here · Pick" — rather
          than leaving Pick on its own to explain itself. */}
      {suggestion === undefined ? (
        <span className="shrink-0 text-small text-quiet">
          {/* The dot is drawn, not said: Pick is its own stop after it
              (#1639 A10). */}
          No usual kit here <span aria-hidden="true">·</span>
        </span>
      ) : (
        <>
          {/* Whole, wrapping if it must, never cut before its date: the
              date is what says which kit Use takes (#1135 RUNS-01). */}
          <span id={`${dayId}-same`} className="text-small text-quiet">
            Same as{" "}
            <span className="whitespace-nowrap">
              {proseDayLabel(suggestion.wornAt)}?
            </span>
          </span>
          <button
            type="button"
            // The row's day first, then the kit it takes (Round 71 · 417):
            // the other order left the day hanging after the question.
            aria-describedby={`${dayId} ${dayId}-same`}
            onClick={() => {
              onUse(suggestion);
            }}
            className="target inline-flex shrink-0 items-center px-2 text-body font-semibold text-cold-text"
          >
            Use
          </button>
        </>
      )}
      <Link
        to="/feed/attach/$runId"
        params={{ runId }}
        aria-describedby={dayId}
        className="target inline-flex shrink-0 items-center px-2 text-body font-semibold text-cold-text"
      >
        Pick
        {/* Heard only: the drawn word stays "Pick" (Round 71 · 417). */}
        <span className="sr-only"> a kit</span>
      </Link>
    </div>
  );
}

/**
 * One verdict slot — A3's button, shrunk.
 *
 * Round 16 made the mirror the rule: *"the verdict cell is A3's five
 * buttons, shrunk, in A3's order and with A3's words."* No digits
 * anywhere on the surface, because the Flow Map forbids numeric scores in
 * the UI and because a runner who saw `1`–`5` on film could not tell what
 * they were. The digits survive as shortcuts, in the legend only.
 *
 * `text-mono-xs` and not the board's 9px: MONO.xs is 10px and `tokens.js`
 * calls it the floor everywhere. The board says so too — "nothing shrinks
 * below MONO.xs" — in the same paragraph it draws 9px, and a contract
 * beats a drawing.
 */
function VerdictSlotButton({
  slot,
  dayId,
  isChosen,
  onChoose,
}: Readonly<{
  slot: VerdictSlot;
  /**
  The id of the row's visible day cell, the button's description.
  */
  dayId: string;
  isChosen: boolean;
  onChoose: () => void;
}>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={isChosen}
      // The visible word is the name (D-187), and the row's day cell, what
      // the eye gets from the row it is in, is the description. The key is
      // not in either: it is a shortcut, and reading "key 3" to somebody
      // who cannot see the legend is noise.
      aria-describedby={dayId}
      onClick={onChoose}
      // `target` at the site rather than inside `SLOT_BASE`: the 44px hit
      // area is the button's and belongs where a reviewer — and
      // `targets-and-focus`, which reads one level of constant and not a
      // function call — can see it. The treatment is what `slotClass`
      // decides.
      className={`target ${slotClass(slot.value, isChosen)}`}
    >
      {/* At the desk every segment holds the longest word unseen, so the
          five are one width, as 236a draws them (R2-RUNS-05): the table
          gives this column its least width, which would otherwise be each
          word's own. A word, not a label, so "A BIT / COLD" wraps and the
          column narrows (#1135 RUNS-01). Hidden, so the name is heard
          once. */}
      <span className="inline-grid">
        <span className="col-start-1 row-start-1">{slot.label}</span>
        <span
          aria-hidden="true"
          className="invisible col-start-1 row-start-1 hidden desk:block"
        >
          {WIDEST_VERDICT}
        </span>
      </span>
    </button>
  );
}

/**
The longest single word of any verdict: mono, so the most letters is the widest.
*/
const WIDEST_VERDICT = verdictKeys
  .flatMap((slot) => slot.label.split(" "))
  .toSorted((a, b) => b.length - a.length)[0];

/**
 * A row's save (design 321): with no kit yet, the create, with the row's
 * law 8b key, minted on its first save and resent on every retry; over a
 * kit, the judgement, held to the kit's revision. A row saved once has a
 * kit from then on, so pressing it again judges that kit at the revision
 * the save answered, never creates again. A refused press lets that go,
 * so the next holds what the table, read again, shows.
 */
function useRowSave({
  saveRow,
  judgeKit,
}: Pick<VerdictBacklogProps, "saveRow" | "judgeKit">): (
  row: BacklogRow,
  itemIds: readonly string[],
  verdict: number,
) => Promise<void> {
  const [keys] = useState(() => new Map<string, string>());
  const [saved] = useState(() => new Map<string, SavedKit>());
  return async (row, itemIds, verdict) => {
    const held = saved.get(row.runId) ?? row.kit;
    const key = keys.get(row.runId) ?? newUlid();
    keys.set(row.runId, key);
    const press = () =>
      held === undefined
        ? saveRow({
            data: {
              runId: row.runId,
              itemIds: [...itemIds],
              verdict,
              idempotencyKey: key,
            },
          })
        : judgeKit({
            data: {
              entryId: held.entryId,
              verdict,
              seenRevision: held.revision,
            },
          });
    saved.set(
      row.runId,
      await whileFresh(press, () => {
        saved.delete(row.runId);
      }),
    );
  };
}

/**
 * What each row shows and what was stored for it. Two saves can be in
 * flight at once, and a digit can land while one is, so every change is
 * made to the latest marks, not to those of the press that made it.
 */
interface RowMarks {
  /**
  The verdict each row shows.
  */
  readonly verdicts: ReadonlyMap<string, VerdictValue>;
  /**
  The verdict last stored for each row. Asked of no row, it has none.
  */
  readonly stored: ReadonlyMap<string | undefined, VerdictValue>;
}

/**
 * Whether a row is saved: what it shows is what was stored. One whose
 * verdict changed since, or while it was being saved, is not.
 */
function isSaved({ verdicts, stored }: RowMarks, row: BacklogRow): boolean {
  const kept = stored.get(row.runId);
  return kept !== undefined && kept === verdicts.get(row.runId);
}

function useRowMarks() {
  const [marks, setMarks] = useState<RowMarks>({
    verdicts: new Map(),
    stored: new Map(),
  });
  const latest = useRef(marks);
  function mark(
    which: keyof RowMarks,
    row: BacklogRow,
    verdict: VerdictValue,
  ): RowMarks {
    const now = latest.current;
    latest.current = {
      ...now,
      [which]: new Map(now[which]).set(row.runId, verdict),
    };
    setMarks(latest.current);
    return latest.current;
  }
  return { marks, mark };
}

/**
 * The row the table is on, kept by its run, since the table read again can
 * list other rows. When that run has left: a saved one leaves the table
 * at its first row still to do, and any other leaves it where it was, or
 * on the last row there is.
 */
function useSelectedRow(rows: readonly BacklogRow[], marks: RowMarks) {
  const runIds = rows.map((row) => row.runId);
  const [on, setOn] = useState({ index: 0, runId: runIds[0] });
  function hereNow(): number {
    const index = rows.findIndex((row) => row.runId === on.runId);
    if (index !== -1) return index;
    return marks.stored.has(on.runId)
      ? rows.findIndex((row) => !isSaved(marks, row))
      : Math.min(on.index, rows.length - 1);
  }
  function select(index: number): void {
    setOn({ index, runId: runIds[index] });
  }
  /**
  Moves on from `row`, unless the table is on another by now.
  */
  function moveOnFrom(row: BacklogRow): void {
    const next = rowAfterMove(rows.indexOf(row), 1, rows.length);
    setOn((now) =>
      now.runId === row.runId ? { index: next, runId: runIds[next] } : now,
    );
  }
  return { here: hereNow(), select, moveOnFrom };
}

/**
What a row's save answers: its entry, and the revision it left.
*/
interface SavedKit {
  entryId: string;
  revision: number;
}

export interface VerdictBacklogProps {
  rows: readonly BacklogRow[];
  /**
  The runner's saved zone, which a row with no observed zone is dated in.
  */
  runnerZone: string | undefined;
  units: Units;
  /**
   * A row with no kit yet: the kit and the verdict, with the row's own key
   * (law 8b, design 321), so a late duplicate after a Retract makes nothing.
   */
  saveRow: (input: {
    data: {
      runId: string;
      itemIds: string[];
      verdict: number;
      idempotencyKey: string;
    };
  }) => Promise<SavedKit>;
  /**
   * A row over a kit its run already has: the verdict alone, held to the
   * entry's revision as the table loaded it (design 321, #1404).
   */
  judgeKit: (input: {
    data: { entryId: string; verdict: number; seenRevision: number };
  }) => Promise<SavedKit>;
}

export function VerdictBacklog({
  rows,
  runnerZone,
  units,
  saveRow,
  judgeKit,
}: Readonly<VerdictBacklogProps>): JSX.Element {
  const { marks, mark } = useRowMarks();
  const { here, select, moveOnFrom } = useSelectedRow(rows, marks);
  const [keyMove, setKeyMove] = useState<object>();
  const [kits, setKits] = useState<ReadonlyMap<string, BacklogKit>>(new Map());
  // How many saves are on their way: the keys can start a second first.
  const [saving, setSaving] = useState(0);
  const [failures, setFailures] = useState<ReadonlyMap<string, ControlFailure>>(
    new Map(),
  );
  const [said, setSaid] = useState("");
  // The run whose save was refused for want of an outfit, drawn on its
  // card until one is taken (#2293).
  const [needsKit, setNeedsKit] = useState<string>();
  const saveOne = useRowSave({ saveRow, judgeKit });
  const router = useRouter();

  function use(row: BacklogRow, kit: BacklogSuggestion): void {
    setKits((now) => new Map(now).set(row.runId, kit));
  }

  function choose(row: BacklogRow, value: VerdictValue): void {
    mark("verdicts", row, value);
  }

  function dayOf(row: BacklogRow): string {
    return runDay(row, runnerZone);
  }

  /**
  The kit a row will save: the one its run already has, or the one taken.
  */
  function kitOf(row: BacklogRow): BacklogKit | undefined {
    return row.kit ?? kits.get(row.runId);
  }

  /**
  Selects the row `by` steps on, and takes focus there with it (#2242).
  */
  function moveFocus(by: number): void {
    const next = rowAfterMove(here, by, rows.length);
    if (next === here) return;
    select(next);
    setKeyMove({});
  }

  /**
   * `pressedOn` is the row Enter was pressed on: when focus is still there
   * as the save lands, it goes on to the next row with the selection. When
   * the runner has gone elsewhere meanwhile, both stay where they went:
   * the keys answer for the selected row, so it is never moved off the one
   * with focus. Try again has no such row, and moves the selection on
   * from its own.
   */
  async function save(row: BacklogRow, pressedOn?: Element): Promise<void> {
    const verdict = marks.verdicts.get(row.runId);
    const kit = kitOf(row);
    // Both halves, and the message names the missing one: a row is A3's
    // three inputs, and A3 does not save without an outfit either.
    if (kit === undefined) {
      setSaid(PICK_FIRST);
      setNeedsKit(row.runId);
      return;
    }
    if (verdict === undefined) {
      setSaid("Choose how it felt, 1 to 5.");
      return;
    }
    // A retry starts clean: leaving last attempt's band on a row that is
    // being saved again would say "this failed" about something still in
    // flight.
    setFailures((now) => without(now, row.runId));
    setSaving((now) => now + 1);
    try {
      // A row refused for holding an old revision reads the table again,
      // so its next press holds the one there now (design 321).
      await whileFresh(
        () => saveOne(row, kit.itemIds, verdict),
        () => void router.invalidate(),
      );
      const now = mark("stored", row, verdict);
      // Another verdict was picked meanwhile: the row still needs saving,
      // so the table stays on it, and what was said of the pick stands.
      if (!isSaved(now, row)) return;
      setSaid(`Saved ${dayOf(row)}.`);
      if (pressedOn === undefined) moveOnFrom(row);
      else if (pressedOn.matches(":focus")) moveFocus(1);
      // The last row cleared: the queue is empty, so the bar's count goes
      // (round 22, item 18) — asked of the server, which is the only thing
      // that knows the count.
      if (rows.every((each) => isSaved(now, each))) {
        await router.invalidate();
      }
    } catch (error: unknown) {
      // Round 22, item 18: "the row keeps its place and choice, a failure
      // band spans it, Try again inside." A row is a control, not a form
      // (round 23, item 9), so its band is the control's: the kicker names
      // what is still true — the run is not logged — and the cause is the
      // classifier's own, so a dropped connection reads here exactly as it
      // does under Log it.
      //
      // Nothing animates: the failure path is static (task 114's
      // `failure-path-is-static` test says so for the form components,
      // and the rule is the doctrine's, not that file's).
      setFailures((now) =>
        new Map(now).set(row.runId, {
          kicker: "Not logged",
          message: classifyFailure(error).message,
        }),
      );
      setSaid(`Could not save ${dayOf(row)}. Try again.`);
    } finally {
      setSaving((now) => now - 1);
    }
  }

  function onKeyDown(
    event: KeyboardEvent<HTMLTableRowElement>,
    row: BacklogRow,
  ): void {
    const action = actionForKey(event.key);
    // A key the table does not claim stays the browser's — Tab above all,
    // which is how the outfit cell is reached at all.
    if (action === undefined) return;
    // Enter on Use, Pick or a verdict presses that control: only the row
    // itself saves with it (#2241).
    if (action.kind === "save" && event.target !== event.currentTarget) return;
    event.preventDefault();
    if (action.kind === "move") {
      moveFocus(action.by);
      return;
    }
    if (action.kind === "verdict") {
      choose(row, action.slot.value);
      setSaid(`${dayOf(row)}: ${action.slot.label}.`);
      return;
    }
    void save(row, event.currentTarget);
  }

  // Every row cleared — on this visit, or before it. "Clearing the last
  // shows [ ALL LOGGED ] and the bar's count goes."
  const saved = new Set(
    rows.filter((row) => isSaved(marks, row)).map((row) => row.runId),
  );
  const isClear = saved.size === rows.length;
  // The row the table is on, or none once it is clear — which is also the
  // only way to have no rows at all (a typed URL with an empty queue), so
  // the one question narrows both.
  const current = isClear ? undefined : rows[here];

  return (
    <div className="mx-auto flex w-full max-w-panel flex-col gap-4 px-6 py-8 desk:max-w-page">
      {/* The phone's bell ends the first row and stays on it while the
          title and its count wrap (Design 169.1). */}
      <div className="flex items-start gap-3">
        <div className="flex flex-1 flex-wrap items-baseline gap-x-3 gap-y-1">
          {/* Round 55 · 237: VERDICTS, at the runs pages' TYPE.display
              step, so the title is true at zero. */}
          <h1 className="m-0 font-display text-display uppercase">Verdicts</h1>
          {current === undefined ? undefined : (
            <Mono step="sm" className="text-muted">
              {/* The dot is drawn, the comma said (#1639 A10). */}
              <Spoken
                {...dotted(`${String(rows.length)} need one`, "oldest first")}
              />
            </Mono>
          )}
        </div>
        <PhoneBell />
      </div>

      {current === undefined ? (
        <AllLogged />
      ) : (
        <>
          <BacklogTable
            rows={rows}
            units={units}
            selection={{
              selected: here,
              onSelect: select,
              keyMove,
              onKeyDown: (event) => {
                onKeyDown(event, current);
              },
            }}
            rowState={{
              saved,
              failures,
              kitOf,
              dayOf,
              verdicts: marks.verdicts,
              needsKit,
              saying: said,
            }}
            rowActions={{
              onUse: use,
              onChoose: choose,
              onSave: (row) => {
                void save(row);
              },
            }}
          />
          {/* Round 55 · 236: the rail goes, and the credit sits once
              under the table. */}
          <WeatherAttribution />
        </>
      )}

      {/* Rule 07: one live region per screen, and this is the screen's.
          Everything the keyboard does says so here — a table driven by
          keys with nothing announcing them is a table only a sighted
          runner can clear. Heard, not drawn (R58·300): the picked
          segment and "N OF N SAVED" already show it. */}
      <p role="status" className="sr-only">
        <PendingLabel
          label={said}
          pendingLabel="Saving"
          pending={saving > 0}
          align="start"
        />
      </p>
    </div>
  );
}

/**
 * A row's saved mark, its failure (if any), and what it currently holds —
 * the three things the table reads per row but a row itself never sets.
 */
interface BacklogRowState {
  saved: ReadonlySet<string>;
  failures: ReadonlyMap<string, ControlFailure>;
  kitOf: (row: BacklogRow) => BacklogKit | undefined;
  /**
  The row's day, in `runDay`'s zone.
  */
  dayOf: (row: BacklogRow) => string;
  verdicts: ReadonlyMap<string, VerdictValue>;
  /**
  The run whose save was refused for want of an outfit, if one was.
  */
  needsKit: string | undefined;
  /**
  What the screen's status region says now, for a drawn copy heard once.
  */
  saying: string;
}

/**
 * A row's refusal with no outfit taken (A3 does not save without one
 * either). Said in the status region, and drawn on a card under Log it
 * (#2293): on a phone nothing showed, and only a listener knew why the
 * press did nothing. The field message's look, the system's mark for "this
 * was not accepted"; a guess, on design 461's delta list.
 */
const PICK_FIRST = "Pick an outfit for this run first.";

function RowRefusal({
  runId,
  isShown,
  isHeard,
}: Readonly<{ runId: string; isShown: boolean; isHeard: boolean }>):
  JSX.Element | undefined {
  if (!isShown) return undefined;
  return (
    <span data-part="row-refusal" className="mt-2 flex desk:hidden">
      <FieldMessage
        name={`backlog-${runId}`}
        error={PICK_FIRST}
        isHeard={isHeard}
      />
    </span>
  );
}

/**
 * The three things a row can do, all bubbling up to the screen that owns
 * `save`/`use`/`choose` — grouped so the table's own signature says "state"
 * and "actions" rather than eleven same-shaped props in a row.
 */
interface BacklogRowActions {
  onUse: (row: BacklogRow, kit: BacklogSuggestion) => void;
  onChoose: (row: BacklogRow, value: VerdictValue) => void;
  onSave: (row: BacklogRow) => void;
}

/**
 * Which row has the roving focus, and the two ways that changes — a mouse
 * focus and an arrow key. `keyMove` is a new object for each move the keys
 * made, and the table then focuses the selected row. Grouped for the same reason `BacklogRowState` and
 * `BacklogRowActions` are: one thing the table is told, not three loose
 * same-shaped props.
 */
interface BacklogSelection {
  selected: number;
  onSelect: (index: number) => void;
  keyMove: object | undefined;
  onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => void;
}

/**
 * The five verdict segments: five on a card's row, and equal columns at
 * the desk too, as 236a draws them (R2-RUNS-05). At the desk the tracks
 * are `1fr`, whose floor is each button's `min-width`: `min-w-min`
 * (`SLOT_BASE`), its least width, since `target`'s 44px min-width would
 * otherwise replace the grid's own min-content floor. A button there
 * holds the longest single word unseen, so all five floor at that word
 * and their labels wrap onto two lines: the table gives this column its
 * least width, beside the outfit cell that takes the rest. Holding the
 * longest *label* on one line (`min-w-max`) took the row and cut the
 * outfit's suggestion before its date (#1135 RUNS-01). `minmax(0,1fr)`
 * let the table squeeze them under the target, and each word's own floor
 * left them unequal.
 */
const VERDICT_SEGMENTS_CLASS =
  "grid grid-cols-5 gap-1 desk:grid-cols-[repeat(5,1fr)]";

/**
 * A cell of words that wrap: the verdict segments (A BIT / COLD) and the
 * outfit (#1135 RUNS-01). The date inside the outfit's suggestion holds
 * its own line.
 */
const WORDS_CELL =
  "block basis-full desk:table-cell desk:px-2 desk:py-1 desk:align-middle";

/**
 * Any other cell: a block on a card, a table cell at the desk, where it
 * holds one line — dates and numbers never break (Round 55 · 236).
 */
const CELL = `${WORDS_CELL} desk:whitespace-nowrap`;

/**
 * The conditions' own cell: the desk's column. On a card the run cell
 * draws them instead (`RUN_LINE`), so one copy is ever in the tree.
 */
const CONDITIONS_CELL =
  "hidden desk:table-cell desk:px-2 desk:py-1 desk:align-middle desk:whitespace-nowrap";

/**
 * The run and its conditions on a card: one teal mono line at the card's
 * 8 rhythm (R58·301, as 236b draws it), and where both won't fit the
 * conditions wrap whole to a second line, and the " · " between them
 * drops (R59·320): the break is the separator.
 *
 * CSS cannot see a wrap, so the line clips the dot instead. The run ends
 * in an unseen " · " (`RUN_SPACER`) and the conditions carry the seen one
 * just left of themselves (`RUN_DOT`), over that spacer. Wrapped, the
 * conditions start the line and their dot falls outside it, where the
 * line's `overflow-hidden` cuts it; the spacer left at line one's end
 * shows nothing. From the desk up the line is the run alone.
 */
const RUN_LINE =
  "flex flex-wrap gap-y-2 overflow-hidden desk:block desk:overflow-visible";
const RUN_SPACER = "invisible whitespace-pre desk:hidden";
const RUN_DOT = "absolute right-full whitespace-pre text-dialed-text";

/**
 * The outfit cell takes what the others leave and wraps in it: at the
 * desk a zero max width with the full width is what lets a table cell
 * shrink below its content.
 */
const OUTFIT_CELL = `${WORDS_CELL} desk:w-full desk:max-w-0`;

/**
 * The table, its keys, and the count beneath it — everything DS2 draws
 * while there is something left to log. Below the desk each row is a card,
 * as S1 draws a prompt (Round 55 · 236); from the desk up, a table row.
 */
function BacklogTable({
  rows,
  units,
  selection,
  rowState,
  rowActions,
}: Readonly<{
  rows: readonly BacklogRow[];
  units: Units;
  selection: Readonly<BacklogSelection>;
  rowState: Readonly<BacklogRowState>;
  rowActions: Readonly<BacklogRowActions>;
}>): JSX.Element {
  const { selected, onSelect, keyMove, onKeyDown } = selection;
  const { saved, failures, kitOf, dayOf, verdicts } = rowState;
  const { needsKit, saying } = rowState;
  const { onUse, onChoose, onSave } = rowActions;
  const { shown, more, showAll } = useShownRows(rows, selected);
  // Each row's day cell describes that row's controls.
  const dayIdPrefix = useId();
  const hereRow = useRef<HTMLTableRowElement>(null);
  // After the render, since the row the keys reached may be one that was
  // still behind Show more.
  useEffect(() => {
    const reached = keyMove === undefined ? undefined : hereRow.current;
    reached?.focus();
  }, [keyMove]);
  return (
    <>
      {/* Round 55 · 236a: at the desk, one --panel card with a hairline
          edge (R2-RUNS-05); below it, each row is its own card. */}
      <div
        data-part="backlog-card"
        className="desk:overflow-hidden desk:rounded-card desk:border desk:border-hairline desk:bg-panel desk:pt-2"
      >
        <table className="block w-full border-collapse text-left desk:table">
          <thead className="hidden desk:table-header-group">
            <tr className="border-b border-hairline">
              {["Date", "Run", "Conditions", "Outfit", "Did it work?"].map(
                (heading) => (
                  <th key={heading} scope="col" className="px-2 pb-2">
                    <Mono step="xs" className="text-muted">
                      {heading}
                    </Mono>
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody className="flex flex-col gap-3 desk:table-row-group">
            {shown.map((row, index) => {
              const failure = failures.get(row.runId);
              const isHere = index === selected;
              const day = dayOf(row);
              const dayId = `${dayIdPrefix}-day-${row.runId}`;
              const verdict = verdicts.get(row.runId);
              return (
                <Fragment key={row.runId}>
                  <tr
                    // Roving focus: one row is in the tab order and the
                    // arrows move which. A table of fifty rows that put every
                    // row in the sequence would be fifty tab stops.
                    ref={isHere ? hereRow : undefined}
                    tabIndex={isHere ? 0 : -1}
                    aria-current={isHere ? "true" : undefined}
                    data-saved={saved.has(row.runId) ? "true" : undefined}
                    data-failed={failure === undefined ? undefined : "true"}
                    onFocus={() => {
                      onSelect(index);
                    }}
                    // On the row, the one focusable thing that holds focus
                    // (plan 161 step 7: a key handler on the body is one on
                    // a non-interactive element). Every row has it, and the
                    // one with focus answers: `↑`/`↓` move the selection,
                    // and focus follows it to the next row (`keyMove`).
                    onKeyDown={onKeyDown}
                    className={rowClass(isHere, failure !== undefined)}
                  >
                    <td className={CELL}>
                      <span
                        id={dayId}
                        className={isHere ? DAY_PICKED_CLASS : DAY_CLASS}
                      >
                        {day}
                      </span>
                    </td>
                    <td className={CELL}>
                      <span data-part="run-line" className={RUN_LINE}>
                        {/* At the desk `--quiet`, like the conditions
                          beside it: the picked row is tinted, and
                          `--muted` is 4.0:1 on the tint. On a card, teal,
                          one line with the conditions (R58·301). */}
                        <Mono
                          step="sm"
                          className="text-dialed-text desk:text-quiet"
                        >
                          <Spoken
                            {...measuredLine(
                              [
                                [
                                  {
                                    kind: "duration",
                                    durationS: row.durationS,
                                  },
                                ],
                                [
                                  {
                                    kind: "distance",
                                    distanceM: row.distanceM,
                                    spaced: true,
                                  },
                                ],
                              ],
                              units,
                            )}
                          />
                          <span aria-hidden="true" className={RUN_SPACER}>
                            {" · "}
                          </span>
                        </Mono>
                        <span className="relative flex min-w-0 desk:hidden">
                          {/* The board's dot, unheard, as a measured
                            line's own separators are. */}
                          <Mono step="sm" className={RUN_DOT}>
                            <span aria-hidden="true">{" · "}</span>
                          </Mono>
                          <RowConditions row={row} units={units} />
                        </span>
                      </span>
                    </td>
                    <td className={CONDITIONS_CELL}>
                      <RowConditions row={row} units={units} />
                    </td>
                    <td className={OUTFIT_CELL}>
                      <OutfitCell
                        runId={row.runId}
                        dayId={dayId}
                        suggestion={row.suggestion}
                        chosen={kitOf(row)}
                        onUse={(kit) => {
                          onUse(row, kit);
                        }}
                      />
                    </td>
                    <td className={WORDS_CELL}>
                      {/* `aria-pressed`, not a `radiogroup`, and for a
                        sharper reason than A3's: the arrow keys here move
                        between *rows*, so a group promising arrow-key
                        selection would be a promise the table cannot keep.
                        A3 reached the same answer from the other side
                        (R-84), and one answer to "what is a verdict
                        control" is the point. */}
                      <div
                        data-part="verdict-segments"
                        className={VERDICT_SEGMENTS_CLASS}
                      >
                        {verdictKeys.map((slot) => (
                          <VerdictSlotButton
                            key={slot.key}
                            slot={slot}
                            dayId={dayId}
                            isChosen={verdict === slot.value}
                            onChoose={() => {
                              onChoose(row, slot.value);
                            }}
                          />
                        ))}
                      </div>
                      {/* A card has no Enter to press: A3's own verb, once
                        a verdict is picked (Round 55 · 236). */}
                      {verdict === undefined ? undefined : (
                        <button
                          type="button"
                          onClick={() => {
                            onSave(row);
                          }}
                          className={`target mt-3 w-full rounded-card border-none bg-action px-4 font-display text-body uppercase text-accent-ink desk:hidden ${ACTION_HOVER_CLASS}`}
                        >
                          Log it
                        </button>
                      )}
                      <RowRefusal
                        runId={row.runId}
                        isShown={
                          needsKit === row.runId && kitOf(row) === undefined
                        }
                        isHeard={saying === PICK_FIRST}
                      />
                    </td>
                  </tr>
                  {failure === undefined ? undefined : (
                    // The band spans the row it is about, directly under it.
                    <tr
                      data-slot="row-failure"
                      className="block desk:table-row"
                    >
                      <td
                        colSpan={5}
                        className="block desk:table-cell desk:px-2 desk:pb-3"
                      >
                        <ControlFailureBand
                          failure={failure}
                          onRetry={() => {
                            onSave(row);
                          }}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <ShowMore more={more} onShow={showAll} />

      <div className="flex flex-wrap items-center gap-4">
        <span className="hidden flex-wrap items-center gap-4 desk:flex">
          <Mono step="xs" className="text-muted">
            Keys
          </Mono>
          {LEGEND.map(({ keys, does, said }) => (
            <span key={does} className="flex items-center gap-2 text-small">
              {/* The glyphs are read as "up arrow down arrow" or not at
                  all, so each entry is said as a sentence instead. */}
              <Mono step="sm" className="border border-hairline-2 px-2 py-1">
                <span aria-hidden="true">{keys}</span>
              </Mono>
              <span aria-hidden="true">{does}</span>
              {said === undefined ? undefined : (
                <span className="sr-only">{said}</span>
              )}
            </span>
          ))}
        </span>
        <Mono step="sm" className="ml-auto text-muted">
          {saved.size} of {rows.length} saved
        </Mono>
      </div>
    </>
  );
}

/**
 * Round 55 · 236a: the table lists the first eight runs and then "Show N
 * more" (R2-RUNS-05). The rest are one press away, and they are drawn as
 * soon as the arrow keys move the selection past the eighth, so the keys
 * never land on a row that isn't there.
 */
const FIRST_ROWS = 8;

function useShownRows(
  rows: readonly BacklogRow[],
  selected: number,
): { shown: readonly BacklogRow[]; more: number; showAll: () => void } {
  const [isAll, setIsAll] = useState(false);
  const shown =
    isAll || selected >= FIRST_ROWS ? rows : rows.slice(0, FIRST_ROWS);
  return {
    shown,
    more: rows.length - shown.length,
    showAll: () => {
      setIsAll(true);
    },
  };
}

/**
 * "Show N more", under the table's card, in the closet's and the public
 * profile's text-link form.
 */
function ShowMore({
  more,
  onShow,
}: Readonly<{ more: number; onShow: () => void }>): JSX.Element | undefined {
  if (more === 0) return;
  return (
    <button
      type="button"
      data-part="show-more"
      onClick={onShow}
      className="target inline-flex items-center self-start text-small text-ink underline underline-offset-4"
    >
      {`Show ${String(more)} more`}
    </button>
  );
}

/**
 * A run below the desk is a card, as S1 draws a prompt; from the desk up
 * it is a table row on a hairline. **The picked row takes the tint**
 * (Round 55 · 236), which is what lets the rail's "Selected" card go.
 */
const ROW_CLASS =
  "row-press flex flex-wrap gap-2 rounded-card border border-hairline bg-panel p-4 desk:table-row desk:rounded-none desk:border-x-0 desk:border-t-0 desk:last:border-b-0 desk:bg-transparent desk:p-0";
/**
 * The picked row: the tint, and over it the Accessibility Contract's
 * focus ring, 2px in the text colour, inset (Round 62 · 353.1). The tint
 * alone was about 1.05:1 in dark, so a keyboard runner could not see
 * which run "3" would judge. When the row also has focus, `ui/a11y.css`'s
 * ring takes the outline, outside it.
 */
const ROW_PICKED_CLASS =
  "row-press flex flex-wrap gap-2 rounded-card border border-hairline bg-panel p-4 desk:table-row desk:rounded-none desk:border-x-0 desk:border-t-0 desk:last:border-b-0 desk:bg-tint desk:p-0 desk:outline-2 desk:-outline-offset-2 desk:outline-ink";
/**
 * The failure mark is **border weight, not hue** — the Form Contract's own
 * rule, one layer out from a field: "pink is action, never failure", and a
 * field error is marked by border weight and a hi-viz band. A row cannot
 * carry a band, so it carries the weight.
 */
const ROW_FAILED_CLASS =
  "row-press flex flex-wrap gap-2 rounded-card border-2 border-ink bg-panel p-4 desk:table-row desk:rounded-none desk:border-x-0 desk:border-t-0 desk:last:border-b-0 desk:bg-transparent desk:p-0";

/**
 * A row's day: a body line on a card, the mono date column at the desk,
 * where the picked row's is set at 600 (Round 62 · 353.1).
 */
const DAY_CLASS =
  "text-body font-semibold desk:font-mono desk:text-mono-sm desk:font-normal desk:uppercase";
const DAY_PICKED_CLASS =
  "text-body font-semibold desk:font-mono desk:text-mono-sm desk:font-semibold desk:uppercase";

function rowClass(isPicked: boolean, hasFailed: boolean): string {
  if (hasFailed) return ROW_FAILED_CLASS;
  return isPicked ? ROW_PICKED_CLASS : ROW_CLASS;
}

/**
 * `map` without `key`. A `Map` in state is replaced, never mutated —
 * mutating the one in state would not re-render.
 */
function without<TValue>(
  map: ReadonlyMap<string, TValue>,
  key: string,
): ReadonlyMap<string, TValue> {
  const next = new Map(map);
  next.delete(key);
  return next;
}

/**
 * The legend is the **only** place a digit appears on this surface (round
 * 16). It is also where skip lives: skip is a key, not a slot, so there
 * is no sixth button offering to do nothing.
 */
const LEGEND: readonly {
  keys: string;
  does: string;
  /**
  Nothing for an entry another one already says: ↓ is one of the arrows.
  */
  said: string | undefined;
}[] = [
  // The owner's words (#1128, 2026-12-03).
  {
    keys: "↑↓",
    does: "row",
    said: "Up and down arrows: move between rows. A run you move past waits for later.",
  },
  {
    keys: "1–5",
    does: "way cold → way warm",
    said: "1 to 5: way cold to way warm.",
  },
  { keys: "↵", does: "save & next", said: "Enter: save and go to the next." },
  { keys: "↓", does: "skip", said: undefined },
  {
    keys: "Tab",
    does: "outfit",
    said: "Tab: to the row's outfit, Use and Pick.",
  },
];

/**
 * Round 55 · 237: nothing waits. The count line is `[ALL LOGGED]` in the
 * dialed text colour, then what happens next and the way on.
 */
function AllLogged(): JSX.Element {
  return (
    <div data-slot="all-logged" className="flex flex-col gap-3">
      <Bracketed className="text-dialed-text">All logged</Bracketed>
      <p className="m-0 text-lead">
        Every run has a verdict. Your next one shows up here once it&rsquo;s
        logged.
      </p>
      <Link
        to="/runs"
        className="target inline-flex items-center self-start text-body font-bold text-cold-text no-underline"
      >
        Go to your runs
      </Link>
    </div>
  );
}
