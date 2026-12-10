import { useState } from "react";
import type { JSX, ReactNode } from "react";

import type { z } from "zod";

import { isoDayOf } from "../../../../lib/contracts/age";
import { monthDayLabel } from "../../../../lib/dates";
import { nowSeconds } from "../../../../lib/now";
import {
  Bracketed,
  CHALK_PILL,
  FormStatus,
  ListSection,
  Mono,
  QUIET_PILL,
  TextField,
  useFormSubmit,
  ACTION_BAR,
  DeskForm,
  RECORD_BAR,
  RECORD_PANEL,
  RecordHead,
} from "../../../../ui";
import type {
  CaseOverOutcome,
  CopyrightHoldSummary,
  CounterNoticeOutcome,
  CourtActionOutcome,
} from "../copyright-holds";
import {
  copyrightHoldInput,
  counterNoticeInputFor,
  RECEIVED_ON_COPY,
} from "../../inputs";
import { useSettled } from "../../components/use-settled";

type HoldAct<R, V = { holdId: string }> = (input: { data: V }) => Promise<R>;

/**
The Desk's four actions on a hold, each a server function the route wires.
*/
interface HoldActs {
  readonly counterNotice: HoldAct<
    CounterNoticeOutcome,
    { holdId: string; receivedOn: string }
  >;
  readonly courtAction: HoldAct<CourtActionOutcome>;
  readonly caseOverDelete: HoldAct<CaseOverOutcome>;
  readonly caseOverRestore: HoldAct<CaseOverOutcome>;
}

/**
 * Review's copyright holds (D-130, design 149; round 39 #73): what a
 * copyright takedown is keeping hidden, soonest deletion first, with the
 * runner's strikes and the notice it answered. "Counter-notice received"
 * takes RECEIVED ON, the day it arrived, and records the day the material
 * comes back; once it is recorded, "Court action filed" cancels that and
 * holds it until the case ends (D-146), when "Case over: delete" or "Case
 * over: restore" settles it, each confirmed in place since neither can be
 * undone. A settled row leaves the list, and the list says what it did.
 */
export function CopyrightHolds({
  holds,
  ...acts
}: Readonly<{ holds: readonly CopyrightHoldSummary[] } & HoldActs>):
  JSX.Element | undefined {
  const { remaining, settle } = useSettled(holds, (hold) => hold.id);
  // What a settled row answered: the row has gone, so the list says it.
  const [said, setSaid] = useState("");
  if (holds.length === 0) return undefined;
  // Drawn, and heard once (#1123): the region beside it keeps the same
  // words, so a reader in browse mode does not meet them twice. The whole
  // paragraph is hidden, not a `Drawn` inside it, which left an empty
  // "paragraph" to read in browse mode.
  const saidLine =
    said === "" ? undefined : (
      <p data-part="holds-said" aria-hidden="true" className="m-0 text-body">
        {said}
      </p>
    );
  return (
    <div data-part="copyright-holds" className="flex flex-col gap-2">
      {remaining.length === 0 ? undefined : saidLine}
      {/* Once the last hold settles, the section keeps its kicker over what
          it did, rather than leaving the line loose under Takedown (G-22). */}
      <ListSection
        title={`Copyright holds · ${String(remaining.length)}`}
        // The dot is drawn, never read aloud (#1126; #1639 A9).
        said={`Copyright holds, ${String(remaining.length)}`}
        items={remaining}
        hasCards
        whenEmpty={saidLine}
      >
        {(hold) => (
          <HoldRow
            key={hold.id}
            hold={hold}
            onSettled={(sentence) => {
              setSaid(sentence);
              settle(hold.id);
            }}
            {...acts}
          />
        )}
      </ListSection>
      {/* The region after the section, not above it: with the last hold
          settled, what it did is drawn under the kicker, so reading down
          it is heard there rather than before the heading (#1639 A11,
          owner 2026-12-08). Last in the block, so it stays mounted as the
          rows go and says each sentence it is given. */}
      <FormStatus>{said}</FormStatus>
    </div>
  );
}

/**
Where the hold stands, in a line: what the sweep will do, and when.
*/
export function holdState(hold: CopyrightHoldSummary): string {
  if (hold.courtActionAt !== null) {
    return `court action ${monthDayLabel(hold.courtActionAt)}: held until the case is over`;
  }
  if (hold.restoreAt !== null) {
    return `counter-notice received: back ${monthDayLabel(hold.restoreAt)}`;
  }
  return `no counter-notice: deleted ${monthDayLabel(hold.purgeAt)}`;
}

const COUNTER_NOTICE: Readonly<
  Record<CounterNoticeOutcome["outcome"], string>
> = {
  recorded: "Counter-notice recorded.",
  already: "A counter-notice is already recorded.",
  before_hidden: RECEIVED_ON_COPY.beforeHidden,
  gone: "This hold is settled: put back or deleted.",
};

const COURT_ACTION: Readonly<Record<CourtActionOutcome["outcome"], string>> = {
  recorded: "Court action recorded. It stays hidden until the case is over.",
  already: "A court action is already recorded.",
  no_counter_notice: "Record the counter-notice first.",
  gone: "This hold is settled: put back or deleted.",
};

/**
 * Each end of a case: its press, the confirm that replaces the pair
 * (round 39 #73), the confirm's button, and where it leaves the held
 * subject, which the closing sentence names (Design 413).
 */
const CASE_OVER = {
  delete: {
    press: "Case over: delete",
    confirm: "Delete it for good? It can't be put back.",
    yes: "Delete it",
    leaves: "deleted",
  },
  restore: {
    press: "Case over: restore",
    confirm: "Put it back where it was?",
    yes: "Put it back",
    leaves: "back",
  },
} as const satisfies Record<
  string,
  { press: string; confirm: string; yes: string; leaves: string }
>;

/**
 * What either end answers. Once the row has gone "It" names nothing, so
 * the close names the subject the row head drew: "Case over. The photo
 * is back." (Design 413), and an entry hold its own (owner, 2026-12-09).
 */
function caseOverSentences(
  end: CaseEnd,
  subject: CopyrightHoldSummary["subjectType"],
): Readonly<Record<CaseOverOutcome["outcome"], string>> {
  return {
    recorded: `Case over. The ${subject} is ${CASE_OVER[end].leaves}.`,
    not_held: "Record the court action first.",
    gone: "This hold is settled: put back or deleted.",
  };
}

type CaseEnd = keyof typeof CASE_OVER;

/**
 * "Case over: delete" while another hold on the kit still keeps it
 * (#1604; owner, 2026-12-10): the case is over, and the sweep deletes it
 * once that hold ends. A kit waits on a photo's own hold, a photo on its
 * kit's.
 */
const DELETE_WAITING: Readonly<
  Record<CopyrightHoldSummary["subjectType"], string>
> = {
  entry:
    "Case over. A photo on it is still held, so it is deleted once that hold ends.",
  photo:
    "Case over. Its kit is still held, so it is deleted once that hold ends.",
};

/**
What a case's end says once it is recorded.
*/
function caseOverSaid(
  sentences: Readonly<Record<CaseOverOutcome["outcome"], string>>,
  result: CaseOverOutcome,
  subject: CopyrightHoldSummary["subjectType"],
): string {
  return result.outcome === "recorded" && result.isWaiting
    ? DELETE_WAITING[subject]
    : sentences.recorded;
}

/**
 * The two presses, in R55·199's order: Restore, the one that undoes
 * nothing, keeps the chalk; Delete, which cannot be undone, is the
 * outline pill, and asks first. One chalk pill per bar (round 44 #105).
 */
const CASE_ENDS: readonly CaseEnd[] = ["restore", "delete"];

const CASE_END_PILL: Readonly<Record<CaseEnd, string>> = {
  restore: CHALK_PILL,
  delete: QUIET_PILL,
};

function HoldRow({
  hold,
  onSettled,
  counterNotice,
  courtAction,
  caseOverDelete,
  caseOverRestore,
}: Readonly<
  {
    hold: CopyrightHoldSummary;
    onSettled: (sentence: string) => void;
  } & HoldActs
>): JSX.Element {
  // The row as the last action left it, so a recording shows at once.
  const [held, setHeld] = useState(hold);
  const [said, setSaid] = useState("");
  const recorded = (result: object): void => {
    setHeld({ ...held, ...result });
  };
  return (
    <li data-part="copyright-hold" className={RECORD_PANEL}>
      <HoldFacts held={held} />
      {/* What the last step did, as the row's state, above the next
          question rather than under its buttons (G-22). */}
      {said === "" ? undefined : (
        <p data-part="hold-said" className="m-0 text-body">
          {said}
        </p>
      )}
      <div data-part="hold-bar" className={RECORD_BAR}>
        {nextAction(held, {
          counter: (
            <CounterNotice
              held={held}
              act={counterNotice}
              onRecorded={recorded}
              onSaid={setSaid}
            />
          ),
          court: (
            <HoldAction
              values={{ holdId: held.id }}
              schema={copyrightHoldInput()}
              label="Court action filed"
              sentences={COURT_ACTION}
              act={courtAction}
              onRecorded={recorded}
              onSaid={setSaid}
            />
          ),
          caseOver: (
            <CaseOver
              holdId={held.id}
              subject={held.subjectType}
              acts={{ delete: caseOverDelete, restore: caseOverRestore }}
              onSettled={onSettled}
              onSaid={setSaid}
            />
          ),
        })}
      </div>
    </li>
  );
}

/**
 * The owner's strikes. The head names them by handle; one with no handle
 * is named here by account id, so a hold always says whose it is.
 */
export function ownerLine(held: CopyrightHoldSummary): string {
  const strikes = String(held.strikes);
  return held.ownerHandle === undefined
    ? `Owner ${held.ownerId} · strikes ${strikes}`
    : `Strikes ${strikes}`;
}

/**
What is held and why: the subject, its hide, whose it is, the notice, the clock.
*/
function HoldFacts({
  held,
}: Readonly<{ held: CopyrightHoldSummary }>): JSX.Element {
  return (
    <>
      <RecordHead
        naming={{
          subjectType: held.subjectType,
          subjectId: held.subjectId,
          owner: held.ownerHandle,
          tag: "Copyright hold",
        }}
        date={{
          part: "hidden-at",
          label: `Hidden ${monthDayLabel(held.hiddenAt)}`,
        }}
      />
      <span className="flex flex-col gap-1">
        <span data-part="owner" className="text-micro text-quiet">
          <Mono step="xs">{ownerLine(held)}</Mono>
        </span>
        <span data-part="notice" className="text-micro text-ink">
          {held.notice}
        </span>
        <span data-part="hold-state" className="text-micro text-ink">
          <Bracketed>{holdState(held)}</Bracketed>
        </span>
      </span>
    </>
  );
}

/**
 * What a hold still takes: the counter-notice until there is one, then
 * the court action until there is one, then the two ways a case ends
 * (D-146).
 */
function nextAction(
  held: CopyrightHoldSummary,
  actions: Readonly<{
    counter: JSX.Element;
    court: JSX.Element;
    caseOver: JSX.Element;
  }>,
): JSX.Element {
  if (held.counterNoticeAt === null) return actions.counter;
  if (held.courtActionAt === null) return actions.court;
  return actions.caseOver;
}

/**
 * "Counter-notice received" with RECEIVED ON (round 39 #73): today by
 * default, by the Desk's UTC clock, and refused before the hide or after
 * today, in the schema's own words.
 */
function CounterNotice({
  held,
  act,
  onRecorded,
  onSaid,
}: Readonly<{
  held: CopyrightHoldSummary;
  act: HoldActs["counterNotice"];
  onRecorded: (result: CounterNoticeOutcome) => void;
  onSaid: (sentence: string) => void;
}>): JSX.Element {
  const [receivedOn, setReceivedOn] = useState(() => isoDayOf(nowSeconds()));
  return (
    <HoldAction
      values={{ holdId: held.id, receivedOn }}
      schema={counterNoticeInputFor(held.hiddenAt)}
      label="Counter-notice received"
      sentences={COUNTER_NOTICE}
      act={act}
      onRecorded={onRecorded}
      onSaid={onSaid}
      fields={(form) => (
        // A short field, as wide as the date it holds and not the
        // column (P3-02). The browser's own date field, so its format is
        // the browser's (R58·313: the board's "Oct 24, 2026" is withdrawn).
        <div data-part="received-on" className="w-fit">
          <TextField
            name="receivedOn"
            label="Received on"
            type="date"
            value={receivedOn}
            onChange={setReceivedOn}
            field={form.field}
            error={form.fieldErrors.receivedOn}
          />
        </div>
      )}
    />
  );
}

/**
 * The two ends of a case, and the confirm one press puts in their place
 * (round 39 #73). Not yet puts the pair back, with focus on the press
 * that asked; the confirm's button is the form that acts.
 */
function CaseOver({
  holdId,
  subject,
  acts,
  onSettled,
  onSaid,
}: Readonly<{
  holdId: string;
  subject: CopyrightHoldSummary["subjectType"];
  acts: Readonly<Record<CaseEnd, HoldAct<CaseOverOutcome>>>;
  onSettled: (sentence: string) => void;
  onSaid: (sentence: string) => void;
}>): JSX.Element {
  const [asking, setAsking] = useState<CaseEnd | undefined>();
  // The press Not yet came back from, which takes focus when drawn.
  const [back, setBack] = useState<CaseEnd | undefined>();
  if (asking === undefined) {
    return (
      <span data-part="case-over" className={ACTION_BAR}>
        {CASE_ENDS.map((end) => (
          <button
            key={end}
            ref={end === back ? focusOn : undefined}
            type="button"
            className={`target ${CASE_END_PILL[end]}`}
            onClick={() => {
              setAsking(end);
            }}
          >
            {CASE_OVER[end].press}
          </button>
        ))}
      </span>
    );
  }
  const end = CASE_OVER[asking];
  const sentences = caseOverSentences(asking, subject);
  return (
    <div
      role="alertdialog"
      aria-label={end.confirm}
      data-part="case-over-confirm"
      // No rule of its own: it asks inside the hold's bar, which already
      // draws one, so two ran parallel (#1137 DESK-02).
      className="flex flex-col gap-3"
    >
      <p className="m-0 text-body text-ink">{end.confirm}</p>
      <HoldAction
        values={{ holdId }}
        schema={copyrightHoldInput()}
        label={end.yes}
        sentences={sentences}
        act={acts[asking]}
        recordedSaid={(result) => caseOverSaid(sentences, result, subject)}
        onRecorded={(result) => {
          onSettled(caseOverSaid(sentences, result, subject));
        }}
        onSaid={onSaid}
        also={
          <button
            type="button"
            className={`target ${QUIET_PILL}`}
            onClick={() => {
              setBack(asking);
              setAsking(undefined);
            }}
          >
            Not yet
          </button>
        }
      />
    </div>
  );
}

/**
 * Focus on the press Not yet returned to (round 39 #73), as the pair is
 * drawn again: the ref is attached to that one press only.
 */
function focusOn(element: HTMLButtonElement | null): void {
  element?.focus();
}

/**
 * One Desk action on a hold: a form with the hold and any fields it
 * takes, so it fails, retries and announces as every Desk form does.
 * Whatever it answered is `said` to the row, which keeps the sentence
 * after a recording has moved the row on to its next action.
 */
function HoldAction<
  V extends { holdId: string },
  K extends string,
  R extends { readonly outcome: K | "recorded" },
>({
  values,
  schema,
  label,
  sentences,
  act,
  recordedSaid,
  onRecorded,
  onSaid,
  fields,
  also,
}: Readonly<{
  values: V;
  schema: z.ZodType<V>;
  label: string;
  sentences: Readonly<Record<K | "recorded", string>>;
  act: HoldAct<R, V>;
  /**
   * What a recording says, when it depends on what the action answered;
   * otherwise `sentences.recorded`.
   */
  // optional-step -- only a case's end words its recording from the answer
  recordedSaid?: (result: R) => string;
  onRecorded: (result: R) => void;
  onSaid: (sentence: string) => void;
  fields?: (
    form: Pick<ReturnType<typeof useFormSubmit>, "field" | "fieldErrors">,
  ) => ReactNode;
  also?: ReactNode;
}>): JSX.Element {
  const said = (result: R): string =>
    recordedSaid?.(result) ?? sentences.recorded;
  const form = useFormSubmit({
    carry: "page",
    schema,
    action: (submitted: V) => act({ data: submitted }),
    successMessage: said,
    refusal: {
      matches: (result: R) => result.outcome !== "recorded",
      answer: (result: R) => {
        onSaid(sentences[result.outcome]);
      },
    },
    onSuccess: (result: R) => {
      onSaid(said(result));
      onRecorded(result);
    },
  });
  return (
    <DeskForm
      form={form}
      className="flex flex-col gap-4"
      onSubmit={() => {
        void form.submit(values);
      }}
      submit={{ label, pendingLabel: "Recording" }}
      also={also}
    >
      {fields?.(form)}
    </DeskForm>
  );
}
