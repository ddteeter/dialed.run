import { useState } from "react";

import { effortSchema, effortWords } from "../../../../lib/contracts";
import type { Effort } from "../../../../lib/contracts";
import { INK_HOVER_CLASS, Mono, Spoken } from "../../../../ui";
import type { RunEffort } from "../entries";

/**
 * A3's effort, as design G5 rules it: the four efforts, the watch's
 * prefill drawn selected exactly like a runner's own pick, and saved if
 * left alone.
 *
 * `pickedByRunner` is what the save sends: the run already holds the
 * watch's effort, so only a tap has anything to write, and the tap is what
 * makes the effort the runner's (`effort_source = runner`). Any tap counts,
 * even on the chip already chosen. The prefill never comes back.
 */
export function useEffortPick(initial: RunEffort | undefined) {
  const [effort, setEffort] = useState(initial?.chosen);
  const [pickedByRunner, setPickedByRunner] = useState(false);
  return {
    effort,
    pickedByRunner,
    // The watch's rating, while the watch's pick still stands.
    watchRpe: pickedByRunner ? undefined : initial?.watchRpe,
    pick: (next: Effort) => {
      setEffort(next);
      setPickedByRunner(true);
    },
  };
}

function labelId() {
  return "verdict-effort";
}
function sourceId() {
  return "verdict-effort-source";
}

/**
 * An effort chip, drawn as A3's chips are (round 21, ask 4: drawn at 32,
 * hit at 44), centred in its cell. Chosen, it is the
 * ink fill, with the ink tint on press until the receipt makes it
 * read-only. The focus ring is the chip's, since the radio inside it holds
 * focus, as the verdict row's cells do.
 */
function effortChipBase() {
  return "relative flex h-8 cursor-pointer items-center justify-center gap-1 rounded-pill border px-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink";
}

function effortChipClasses() {
  const classes = {
    chosen: `${effortChipBase()} border-ink bg-ink text-ground`,
    chosenLive: `${effortChipBase()} border-ink bg-ink text-ground ${INK_HOVER_CLASS}`,
    resting: `${effortChipBase()} border-hairline text-quiet`,
  } as const;
  return classes;
}

/**
 * The radio, across its chip and six pixels proud of it above and below,
 * so a pointer aimed at the chip lands on the control (`VERDICT_RADIO`'s
 * reason) and the control itself is the 44 target: the seam that
 * `target-seam` draws for a chip that is its own control, here drawn by
 * the radio, since a label's `::before` is not the radio's own box.
 */
function effortRadio() {
  return "absolute inset-x-0 top-1/2 m-0 h-target w-full -translate-y-1/2 cursor-pointer appearance-none opacity-0";
}

function effortChipClass(isChosen: boolean, isReadOnly: boolean): string {
  if (!isChosen) return effortChipClasses().resting;
  return isReadOnly
    ? effortChipClasses().chosen
    : effortChipClasses().chosenLive;
}

/**
 * The row: EFFORT, and beside it where a prefill came from — FROM YOUR
 * WATCH · RATED {n} OF 10, set in caps by the mono step — which is the
 * only thing that marks it as a suggestion (no new colour or style; the
 * words carry it). Spoken "Effort, Steady, from your watch, rated 6 of
 * 10": the mono line is for the eye, and the description says it in words.
 * With no watch rating standing, the kicker reads EFFORT · OPTIONAL, as
 * ANYTHING SPECIFIC? · OPTIONAL does, and the line under the chips always
 * shows (round 41 #87, G6).
 *
 * **Four native radios in a radiogroup** (#1634 A13), labelled by the
 * kicker, as the verdict row is: one of a set, heard as one, where four
 * toggles let a choice un-press another in silence. The watch's prefill is
 * the checked radio. A tap is read off the click rather than the change,
 * because a tap on the chosen one changes nothing and still counts
 * (`useEffortPick`); an arrow key's choice is a click too.
 */
export function EffortField({
  effort,
  watchRpe,
  readOnly,
  onPick,
}: Readonly<{
  effort: Effort | undefined;
  watchRpe: number | undefined;
  readOnly: boolean;
  onPick: (effort: Effort) => void;
}>) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId()}
      aria-describedby={watchRpe === undefined ? undefined : sourceId()}
      data-slot="effort"
      className="flex flex-col gap-2 border-t border-hairline pt-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <span id={labelId()}>
          <Mono step="xs" className="text-muted">
            {/* The dot is drawn, never read aloud (#1126): "Effort,
                optional" (#1639 A9). */}
            {watchRpe === undefined ? (
              <Spoken shown="Effort · optional" said="Effort, optional" />
            ) : (
              "Effort"
            )}
          </Mono>
        </span>
        {watchRpe === undefined ? undefined : (
          <>
            <span aria-hidden="true">
              <Mono step="xs" className="text-muted">
                From your watch · rated {watchRpe} of 10
              </Mono>
            </span>
            <span id={sourceId()} className="sr-only">
              From your watch, rated {watchRpe} of 10
            </span>
          </>
        )}
      </div>
      <div className="grid grid-cols-4 gap-2">
        {effortSchema.options.map((option) => {
          const choose = (): void => {
            if (!readOnly) onPick(option);
          };
          return (
            // The seam's 44 on the chip (Round 21 ask 4), and the radio
            // itself as tall again over it, so the input axe measures is
            // the target too.
            <label
              key={option}
              className={`target-seam ${effortChipClass(effort === option, readOnly)}`}
            >
              <input
                type="radio"
                name="effort"
                value={option}
                checked={effort === option}
                // Read-only once logged, and still focusable: rule 07
                // bans `disabled`, and a receipt is for reading.
                aria-disabled={readOnly || undefined}
                onClick={choose}
                // React's own: a checked radio with no change handler is
                // one it calls uncontrolled. A change is a click as well,
                // and choosing twice is choosing once.
                onChange={choose}
                className={effortRadio()}
              />
              <Mono step="sm">{effortWords[option]}</Mono>
            </label>
          );
        })}
      </div>
      <p className="m-0 text-small text-quiet">
        You run warmer the harder you go. Next time, the Call allows for it.
      </p>
    </div>
  );
}
