/**
 * What the Call tab draws, as plain data (design 361): `call/tab` reads
 * it on the server and `CallTab` draws it. The types live with the
 * screen, so the screen imports nothing server-side.
 */
import type { Effort, TempUnit } from "../../../lib/contracts";
import type { WindowDays } from "../../feed/consensus";
import type { B2View, CallReading } from "../evidence";
import type { CallDay } from "../ask";
import type { ScreenFacts } from "./facts";

/**
 * One rung of YOUR COVERAGE (363.5): a band in the runner's range, drawn
 * and said, and every verdict counted in it.
 */
export interface CoverageRung {
  bandFloorC: number;
  label: string;
  said: string;
  verdicts: number;
}

/**
 * B2's runners block (367.4): how many matched the Call hour's
 * conditions, how many of them dialed, and the window the match widened
 * to. Only when five runners or more matched.
 */
export interface RunnersMatched {
  runners: number;
  dialed: number;
  windowDays: WindowDays;
}

interface Shared {
  view: B2View;
  facts: ScreenFacts;
  coverage: readonly CoverageRung[];
}

export type CallTabView =
  | (Shared & {
      state: "count";
      /**
      Whether the runner has given any verdict, counted or not (362's line).
      */
      hasVerdicts: boolean;
    })
  | (Shared & {
      state: "call";
      day: CallDay;
      /**
      The time asked for on the runner's clock, "06:15".
      */
      at: string;
      /**
      The usual start the sheet offers, or none for a runner with no runs.
      */
      usual: string | undefined;
      /**
      Whether the hour is read in UTC, the runner's zone being unknown.
      */
      isUtc: boolean;
      effort: Effort;
      unit: TempUnit;
      reading: CallReading | undefined;
      runners: RunnersMatched | undefined;
    });
