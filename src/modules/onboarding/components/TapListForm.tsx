import { counted } from "../../../lib/counted";
import type { JSX } from "react";
import { useState } from "react";

import { tapListSelectionSchema } from "../../../lib/contracts";
import type { TapListSelection } from "../../../lib/contracts";
import { saidGarmentWords } from "../../../lib/garment-words";
import { toggledIn } from "../../../lib/toggled-in";
import {
  INK_HOVER_CLASS,
  FieldMessage,
  FormFailureBand,
  FormStatus,
  Mono,
  Spoken,
  SubmitButton,
  useFormSubmit,
  useIdempotencyKey,
} from "../../../ui";
import type { FieldProps } from "../../../ui";
import type { TapListEntry } from "../../closet";
import { MoreDisclosure } from "./MoreDisclosure";

/**
 * How many taps before the screen says the closet is worth something.
 *
 * Three, the owner's answer (2026-12-24), so setup says what How it
 * works and the empty closet say. Design round 6 drew six, and the rest of
 * its rule holds: *"'Enough to start' appears at six and is advice, not a
 * gate."* Both halves are behaviour — the words appear at three, and
 * nothing about the submit changes there, because Next is live from the
 * first tap.
 */
const ENOUGH_TO_START = 3;

/**
What the status region says when a tap reaches three: the drawn words, as a sentence.
*/
const ENOUGH_SAID = "Enough to start.";

/**
Whether going from `before` ticked to `after` is the tap that reaches three.
*/
function isCrossingEnough(before: number, after: number): boolean {
  return before < ENOUGH_TO_START && after >= ENOUGH_TO_START;
}

/**
 * The ink inversion a tapped row wears, and the outline an untapped one
 * does.
 *
 * Held as constants rather than written inline because the mark is a
 * *rule*, not a look: design round 6 §AB settled that pink, teal and grey
 * mean cold, dialed and warm everywhere and permanently, so a tick cannot
 * be a hue. What is left is ink — the chip fills, the text reverses — and
 * `tap-list-form.dom.test.tsx` asserts both states so a later restyle
 * cannot quietly reintroduce a coloured tick.
 *
 * **Both carry a 1px border** (#630 P1-07): ink on ink when tapped, so a
 * chip keeps its width and its neighbours do not creep left under the
 * finger, nor a chip near a line's end change rows.
 */
const CHIP_ON = `target relative flex items-center justify-center rounded-pill border border-ink bg-ink px-3 py-2 text-ground has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink ${INK_HOVER_CLASS}`;
const CHIP_OFF =
  "target relative flex items-center justify-center rounded-pill border border-hairline px-3 py-2 text-quiet has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink";

/**
 * Screen O3 — "tap what you own", the one list.
 *
 * Design round 6 (`Remaining Screens.dc.html` §AA) addressed lane 105 in
 * six numbered rules, and five of them are visible here:
 *
 * 1. **One list, never three.** The rows arrive already ordered; this
 *    screen does no filtering of its own, because *no row is ever absent* —
 *    a Minneapolis runner owns tights and a singlet, and one band per
 *    person is a season rather than a wardrobe.
 * 2. **The band is the sort key**, applied before the list gets here.
 * 3. **Fold at `fold`, and the disclosure states the remainder.** It states
 *    the real one: design specified 24 rows and named 14, and the table
 *    holds 18 today (R-49), so a hardcoded "10 more" would have been a lie
 *    the moment the missing six landed.
 * 4. **Nothing arrives ticked.** There is deliberately no prop for a
 *    starting selection — the state begins empty and is derived from taps
 *    only. With O2 cut, the screen opens at zero every time, and a seed
 *    prop is how that quietly stops being true.
 * 6. **`CLOSET: {n} PIECES`**, counting taps. The old "12 pieces" was a
 *    mock, not a target.
 *
 * Rule 5 — a photo-derived row rendering ticked, non-toggling and tagged
 * `FROM PHOTO` — belongs to O2, which is cut from v1. It is not
 * half-implemented here: every row is a toggle, and the difference design
 * insists on ("it must look like one") is a thing to build when the rows
 * that need it exist.
 *
 * **Next is live from the first tap, and the zero-tap state is a sentence
 * rather than a grey button.** The artboard draws Next inert until
 * something is ticked; §Forms & failure forbids the `disabled` attribute
 * on a submit, because it drops focus and stops announcing. So a zero-tap
 * Next lands on `tapListSelectionSchema`'s own message — "Tap what you
 * own, or skip for now." — which names the way out that the grey button
 * could only imply.
 *
 * No `FormErrorSummary`: it renders at two or more field errors and this
 * form has one field, so it could never appear. The primitive is not
 * hand-rolled anywhere — it is simply not reachable from a single-field
 * form.
 */
export function TapListForm({
  entries,
  fold,
  saveTapList,
  onSaved,
  onSkip,
}: Readonly<{
  /**
   * The whole list, already in the runner's band order. Ordering happens
   * server-side (`tapListFor`) because reaching `modules/closet` from a
   * component would drag `db/schema` into the client bundle — the trap
   * CLAUDE.md records twice.
   */
  entries: readonly TapListEntry[];
  /**
  How many rows sit above the fold. The rest are one tap behind a disclosure.
  */
  fold: number;
  saveTapList: (input: { data: TapListSelection }) => Promise<unknown>;
  /**
  Where it goes once saved, returning the navigation so Save keeps working until the page has gone (#1254).
  */
  onSaved: () => void | Promise<void>;
  /**
   * Every step past O1 is skippable and a runner who bails still has a
   * working app (packet requirement 4). Skip writes nothing — it is not a
   * submit with an empty payload.
   */
  onSkip: () => void;
}>): JSX.Element {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState(false);
  // One press's key, kept for every retry of it and never rotated: the
  // press is made once, and a second Next before the page has gone (#1254)
  // answers the pieces the first made rather than adding them again.
  const { idempotencyKey } = useIdempotencyKey();

  const hidden = entries.slice(fold);
  const shown = expanded ? entries : entries.slice(0, fold);

  const form = useFormSubmit({
    carry: "page",
    schema: tapListSelectionSchema,
    action: (values) => saveTapList({ data: values }),
    onSuccess: onSaved,
    successMessage: "Closet started.",
  });

  return (
    <form
      method="post"
      ref={form.formRef}
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit({ keys: [...ticked], idempotencyKey });
      }}
    >
      <FormStatus>{form.status}</FormStatus>

      <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
        <legend className="mb-2 p-0 text-label">
          <Mono step="sm">
            {/* The dot is drawn, the comma said (#1639 A9). */}
            <Spoken
              shown="Common in your climate · tap to add"
              said="Common in your climate, tap to add"
            />
          </Mono>
        </legend>
        <div className="flex flex-wrap gap-2">
          {shown.map((entry) => (
            <TapChip
              key={entry.key}
              label={entry.garment.name}
              isOn={ticked.has(entry.key)}
              field={form.field}
              onToggle={() => {
                const next = toggledIn(ticked, entry.key);
                setTicked(next);
                // The tap that crosses the line says so, once: a sighted
                // runner sees "Enough to start" appear (#1638 A60).
                if (isCrossingEnough(ticked.size, next.size)) {
                  form.announce(ENOUGH_SAID);
                } else if (next.size < ENOUGH_TO_START) {
                  // Under three, the region no longer says it either. It can
                  // hold nothing else here: a tap clears a failed save's
                  // words, and a save that worked has moved on.
                  form.announce("");
                }
              }}
            />
          ))}
        </div>
        <MoreDisclosure
          remaining={hidden.length}
          expanded={expanded}
          onToggle={() => {
            setExpanded((previous) => !previous);
          }}
        />
        <FieldMessage name="keys" error={form.fieldErrors.keys} />
      </fieldset>

      <div className="flex items-center justify-between border-t border-hairline pt-3">
        {/* A count is a measured value, so it is mono — and the words are
            written in normal case because `Mono` uppercases in CSS, which
            keeps the accessible name readable. One is "1 piece" (owner,
            2026-11-30, #1348). */}
        <Mono>Closet: {counted(ticked.size, "piece", "pieces")}</Mono>
        <Mono className="text-muted">
          {ticked.size >= ENOUGH_TO_START
            ? "Enough to start"
            : "Tap what you own"}
        </Mono>
      </div>

      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      <SubmitButton label="Next" pendingLabel="Saving" pending={form.pending} />
      <button
        type="button"
        onClick={onSkip}
        className="target cursor-pointer self-start border-none bg-transparent p-0 text-body font-semibold text-ink underline underline-offset-4"
      >
        Skip for now
      </button>
    </form>
  );
}

/**
 * One offer.
 *
 * A real `<input type="checkbox">` inside its label, visually hidden: a
 * multi-select from a fixed set is what a checkbox group *is*, and a
 * screen reader announces "Running tights, checkbox, checked" without the
 * screen having to say so twice. The `+` and `✓` the artboard draws are
 * therefore decoration — `aria-hidden`, because the checked state is
 * already spoken and hearing "check mark" after it is noise.
 *
 * `field()` is spread for the same reason `ChoiceList` spreads it: it
 * carries `aria-invalid`/`aria-describedby` so the group's one message is
 * announced with the control, and `onInput`, which clears that message the
 * moment a runner does the thing it asked for.
 */
function TapChip({
  label,
  isOn,
  field,
  onToggle,
}: Readonly<{
  label: string;
  isOn: boolean;
  field: (name: string) => FieldProps;
  onToggle: () => void;
}>): JSX.Element {
  return (
    <label className={isOn ? CHIP_ON : CHIP_OFF}>
      {/* The control fills the chip rather than being `sr-only`. Both
          versions work for a person — clicking a label toggles its input
          either way — but `sr-only` clips the input to a 1px corner, so a
          pointer aimed at the chip lands on the `+` span instead of on the
          checkbox. That is the standard styled-checkbox shape, and the
          onboarding demo is what found it: Playwright clicks the control,
          not the label, and reported the span intercepting. */}
      <input
        {...field("keys")}
        type="checkbox"
        className="absolute inset-0 m-0 h-full w-full cursor-pointer appearance-none opacity-0"
        checked={isOn}
        onChange={onToggle}
      />
      <Mono step="sm" className="flex items-center gap-2">
        <span aria-hidden="true">{isOn ? "✓" : "+"}</span>
        <TapLabel label={label} />
      </Mono>
    </label>
  );
}

/**
 * A tap-list name, said where a reader would read its marks (#1124):
 * `5" shorts` is heard as "5-inch shorts" (owner, 2026-12-03). The name
 * the closet stores is the drawn one.
 */
function TapLabel({ label }: Readonly<{ label: string }>): JSX.Element {
  const said = saidGarmentWords(label);
  return said === undefined ? (
    <>{label}</>
  ) : (
    <Spoken shown={label} said={said} />
  );
}
