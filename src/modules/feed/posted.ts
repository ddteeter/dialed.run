import { measuredLine } from "../../lib/contracts/measures";
import { counted } from "../../lib/counted";
import type { Units } from "../../lib/contracts/profile";
import { dayLabel, isTimeZone } from "../../lib/dates";

/**
 * When a post's run happened, as E1's author line says it: `2h ago · 6:04
 * AM`, `Yesterday · 5:40 PM`, `Mon · 7:15 PM` (round 22, "E1v1
 * Following"). Uppercase is the mono step's, in CSS, so the text stays in
 * normal case for a screen reader.
 *
 * The three shapes the frame draws, and one it implies:
 *
 * - **Earlier today** — how long ago, in whole hours (minutes inside the
 *   first hour, where "0h ago" would be wrong).
 * - **Yesterday** — by the calendar, not by 24 hours: a run at 11pm seen
 *   at 7am is yesterday's, and "8h ago" would hide that.
 * - **This week** — the weekday.
 * - **Older** — the date, as every other date in the app reads.
 *
 * **`now` is an argument**, never read here. The screen renders on the
 * server and again in the browser; a relative label computed from two
 * different clocks can disagree across an hour boundary, and React throws
 * the subtree away when it does. The route's loader reads the clock once
 * and both renders use that.
 *
 * Days are counted in the run's own zone (R-96), the same one its time is
 * printed in, so "yesterday" and "6:04 AM" can never be about two
 * different places. No zone means UTC, as it does in `lib/dates`.
 */
const HOUR = 3600;
const DAY = 24 * HOUR;
const WEEK_DAYS = 7;

function zoneOf(timeZone: string | undefined): string {
  return isTimeZone(timeZone) ? timeZone : "UTC";
}

/**
The calendar day an instant falls on in a zone, as a day number.
*/
function dayNumber(epochSeconds: number, timeZone: string): number {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(epochSeconds * 1000));
  return Date.parse(`${date}T00:00:00Z`) / (DAY * 1000);
}

/**
 * How long ago a run of today was: minutes inside the first hour, else
 * hours. Drawn "5m ago", said "5 minutes ago", where "5m" was read letter
 * by letter or as "5 meters" (#1633 A53, owner 2026-12-08).
 */
function agoLabel(ago: number): Posted {
  if (ago < HOUR) {
    const minutes = Math.max(1, Math.floor(ago / 60));
    return {
      shown: `${String(minutes)}m ago`,
      said: `${counted(minutes, "minute", "minutes")} ago`,
    };
  }
  const hours = Math.floor(ago / HOUR);
  return {
    shown: `${String(hours)}h ago`,
    said: `${counted(hours, "hour", "hours")} ago`,
  };
}

/**
The day part of the label, for a run before today.
*/
function dayPart(
  epochSeconds: number,
  daysBack: number,
  timeZone: string,
): string {
  if (daysBack === 1) return "Yesterday";
  if (daysBack < WEEK_DAYS) {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
    }).format(new Date(epochSeconds * 1000));
  }
  return dayLabel(epochSeconds, timeZone);
}

/**
 * The time of day on a 12-hour clock, as E1 and D draw it: `6:04 AM`.
 *
 * `en-US` for the 12-hour clock, its space made plain by `plainSpaces`.
 */
function clockIn(epochSeconds: number, zone: string): string {
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(epochSeconds * 1000));
  return plainSpaces(time);
}

/**
 * The narrow no-break space some ICU builds put before "AM" (72 and
 * later), made plain. Node and workerd here write a plain one already;
 * some browsers do not. The label renders on the server and again in the
 * browser, and React throws the subtree away if the two differ by a space.
 */
export function plainSpaces(text: string): string {
  return text.replaceAll("\u{202F}", " ");
}

/**
 * A separator bound to the item after it (R55·204): a no-break space
 * before the "·", so a line never ends on a dangling dot. The meta line
 * wraps between items, never inside one.
 */
export const BOUND_SEPARATOR = "\u{A0}· ";

/**
 * The posted line, drawn and said: "2h ago" said "2 hours ago", and
 * "Yesterday · 5:40 PM" said "Yesterday, 5:40 PM", its dot drawn and said
 * as a comma (#1639 A10).
 */
export interface Posted {
  shown: string;
  said: string;
}

/**
 * Today's runs say how long ago and nothing else (R55·204: "1H AGO ·
 * YOU"): the hours already place the run, and the clock was what pushed
 * the line onto a third row. Every other day keeps its time.
 */
export function postedLabel(
  epochSeconds: number,
  nowEpochSeconds: number,
  timeZone?: string,
): Posted {
  const zone = zoneOf(timeZone);
  const daysBack =
    dayNumber(nowEpochSeconds, zone) - dayNumber(epochSeconds, zone);
  if (daysBack === 0) return agoLabel(nowEpochSeconds - epochSeconds);
  const day = dayPart(epochSeconds, daysBack, zone);
  const time = clockIn(epochSeconds, zone);
  return { shown: `${day}${BOUND_SEPARATOR}${time}`, said: `${day}, ${time}` };
}

/**
 * When a run was, absolutely — D's run strip: `Tue 22 Sep · 6:30 AM`.
 * The day as every other date in the app reads, the time as E1's. The
 * dot is drawn and said as a comma, "Tue 22 Sep, 6:30 AM" (#1639 A10),
 * as VerdictForm's header says its own.
 */
export function runWhenLabel(
  epochSeconds: number,
  timeZone?: string,
): { shown: string; said: string } {
  const zone = zoneOf(timeZone);
  const day = dayLabel(epochSeconds, zone);
  const time = clockIn(epochSeconds, zone);
  return { shown: `${day} · ${time}`, said: `${day}, ${time}` };
}

/**
 * What W1's heading names an entry by (SA-L15): the run's day and
 * distance, which the detail page already shows, and never the title its
 * runner typed, which no screen shows back and which is not sent to other
 * runners (owner, 2026-11-16). "Thu Nov 12 · 6.2mi" drawn, and "Thu Nov
 * 12, 6.2 miles" said, where "mi" is read "m i" (#1581).
 */
export function entryReportLabel(
  entry: Readonly<{ startedAt: number; distanceM: number }>,
  units: Units,
  timeZone?: string,
): { label: string; spokenLabel: string } {
  const { shown, said } = measuredLine(
    [
      [{ kind: "word", word: dayLabel(entry.startedAt, zoneOf(timeZone)) }],
      [{ kind: "distance", distanceM: entry.distanceM }],
    ],
    units,
  );
  return { label: shown, spokenLabel: said };
}
