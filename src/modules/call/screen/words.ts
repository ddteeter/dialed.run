import {
  type Effort,
  effortWords,
  type TempUnit,
} from "../../../lib/contracts";
import { differenceForms } from "../../../lib/contracts/measures";
import { EFFORT_WARMTH_C } from "../scorer";
import type { WindowDays } from "../../feed/consensus";
import type { CallDay } from "../ask";
import type { RunnersMatched } from "./view";

/**
 * The words B2's screen draws that `call/evidence`'s table does not hold:
 * each is the text of a Round 62 or 63 ruling (`design/Round 62
 * Rulings.dc.html`, `design/Round 63 Rulings.dc.html`), named in the
 * comment above it. They belong in the evidence table once the
 * contract settles (design 302, Q5).
 *
 * Mono captions are typed in sentence case and drawn in capitals by `Mono`,
 * so a screen reader says a word and does not spell one.
 */
export const SCREEN_WORDS = {
  // Round 63, 371: the heading's tag, NO FORECAST, and the sentence
  // under the heading. They replace 366.3's card.
  noForecast: "No forecast",
  noForecastBody:
    "There's no forecast for this hour, so this Call comes from all your runs.",
  // The owner's wording (2026-12-24), not a board's: the sentence when
  // there is no place to ask a forecast for, so none comes until one is
  // added. `noForecastBody` stays for a forecast that failed.
  noPlaceBody:
    "We don't know where you run, so there's no forecast. This Call comes from all your runs.",
  // 365: the caption over the why-nots.
  whyNot: "Why not",
  // 362: the line when the runner has verdicts and none counts.
  noneCounted:
    "Verdicts count on runs with conditions. Yours so far have none.",
  // The owner's wording (2026-11-27, by dialog), not a board's: what a
  // screen reader hears after "N more", which draws no subject.
  whyNotOne: "why-not",
  whyNotMany: "why-nots",
  // Round 69, 363.5: K's ladder, rungs only, and a band with none.
  coverage: "Your verdicts by temperature",
  noneYet: "None yet",
  // 367.4: B2's runners block, retitled.
  runnersTitle: "Runners in these conditions",
  // Round 69, 371.1: the tab's plain title, not a heading.
  title: "The Call",
  // 366.4: the segment's name, as A3's effort row is named.
  effort: "Effort",
  // 363.5: under C0b's card.
  logRun: "Log a run",
  // Design 428 (#1697, Round 71): the hour sheet's title, its rows, NOW's
  // line on TOMORROW, the other time's empty choice, and the press that
  // asks.
  sheetTitle: "When",
  day: "Day",
  time: "Time",
  now: "Now",
  usual: "Usual",
  otherTime: "Other time",
  todayOnly: "Today only",
  pick: "Pick",
  showHour: "Show this hour",
} as const;

/**
366.4: the hour sheet's two days.
*/
export const DAY_WORDS: Readonly<Record<CallDay, string>> = {
  today: "Today",
  tomorrow: "Tomorrow",
};

/**
 * A quarter hour on the runner's clock as the boards draw it: "06:15" is
 * "6:15 AM", "13:00" is "1:00 PM", "00:00" is "12:00 AM". " UTC" follows
 * it while the runner's zone is unknown, as every clock in the app marks
 * a UTC time (`lib/dates`).
 */
export function clockWords(at: string, isUtc: boolean): string {
  const hours = Number(at.slice(0, 2));
  const minutes = at.slice(3);
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  const half = hours < 12 ? "AM" : "PM";
  const clock = `${String(twelve)}:${minutes} ${half}`;
  return isUtc ? `${clock} UTC` : clock;
}

/**
 * The day pill's words (366.4): "TOMORROW · 6:15 AM", said with a comma.
 */
export function pillWords(
  day: CallDay,
  at: string,
  isUtc: boolean,
): { shown: string; said: string } {
  const clock = clockWords(at, isUtc);
  return {
    shown: `${DAY_WORDS[day]} · ${clock}`,
    said: `${DAY_WORDS[day]}, ${clock}`,
  };
}

/**
 * The hour line over the verb: the pill's words and the effort,
 * "TOMORROW · 6:15 AM · EASY".
 */
export function whenWords(
  day: CallDay,
  at: string,
  isUtc: boolean,
  effort: Effort,
): { shown: string; said: string } {
  const pill = pillWords(day, at, isUtc);
  return {
    shown: `${pill.shown} · ${effortWords[effort]}`,
    said: `${pill.said}, ${effortWords[effort].toLowerCase()}`,
  };
}

function effortLine(step: string): string {
  return `Dress lighter for harder runs: a workout feels about ${step} warmer.`;
}

/**
 * 366.2's line, in the runner's unit (366.4): the effort table's workout
 * step said of runs, "about 9°" in Fahrenheit and "about 5°" in Celsius.
 */
export function effortLineWords(unit: TempUnit): {
  shown: string;
  said: string;
} {
  const step = differenceForms(EFFORT_WARMTH_C.workout, unit);
  return { shown: effortLine(step.shown), said: effortLine(step.said) };
}

/**
 * 366.3: the header with no forecast, "PROBABLE · [N RUNS]", with no "IN
 * BAND". The said form drops the mark, as the evidence table's said forms
 * do.
 */
export function allRunsWords(runs: number): { shown: string; said: string } {
  const count = String(runs);
  return {
    shown: `PROBABLE · ${count} RUNS`,
    said: `Probable, ${count} runs`,
  };
}

/**
 * Round 63, 371: the heading's tag, drawn as typed and said with the
 * comma that voices the break before the verb, so the h1 is heard
 * "Borrowed call, Probably wear". The said form adds no word.
 */
export function tagWords(text: string): { shown: string; said: string } {
  return { shown: text, said: `${text},` };
}

/**
 * 365: the words of "N more" (no mark since Round 63, 370), drawn as the board draws them and said
 * with their subject (the owner, 2026-11-27): "2 more why-nots", "1 more
 * why-not".
 */
export function moreWords(count: number): { shown: string; said: string } {
  const shown = `${String(count)} more`;
  const subject =
    count === 1 ? SCREEN_WORDS.whyNotOne : SCREEN_WORDS.whyNotMany;
  return { shown, said: `${shown} ${subject}` };
}

/**
 * 362: the meter's reading, "0 of 15 verdicts counted".
 */
export function countedWords(counted: number, threshold: number): string {
  return `${String(counted)} of ${String(threshold)} verdicts counted`;
}

/**
 * The window a match widened to, as 367.4's line names it: the first
 * look, or the one widening.
 */
const WINDOW_WORDS: Readonly<Record<WindowDays, string>> = {
  3: "Last 3 days",
  14: "Last 2 weeks",
};

/**
 * 367.4's line: "4 OF 7 DIALED · LAST 3 DAYS", said with a comma.
 */
export function runnersWords(runners: RunnersMatched): {
  shown: string;
  said: string;
} {
  const dialed = `${String(runners.dialed)} of ${String(runners.runners)} dialed`;
  const window = WINDOW_WORDS[runners.windowDays];
  return {
    shown: `${dialed} · ${window}`,
    said: `${dialed}, ${window.toLowerCase()}`,
  };
}
