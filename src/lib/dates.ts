/**
 * Every date the app renders, formatted the same way in both runtimes.
 *
 * **This exists because a date is asked a question that has two answers.**
 * `toLocaleDateString()` and `toLocaleString()` ask the *runtime* for its
 * locale and zone. This app renders each screen twice — once in workerd,
 * which answers UTC, and once in the browser, which answers the runner's
 * zone — so the same epoch formatted to different text in each, React
 * found the mismatch on hydration and discarded the whole subtree. The dev
 * server reported it as *"the server rendered text didn't match the
 * client"*, and it is visible to a user as a date that changes after the
 * page loads.
 *
 * It is also easy to miss, because it is only wrong near a day boundary.
 * The demo re-record that found it ran at ten past midnight local, when
 * UTC had already turned over: server `9/21/2026`, client `9/22/2026`.
 * An afternoon run would have agreed and the bug would have stayed hidden.
 *
 * So the locale and the zone are pinned rather than asked for. The parts
 * come from `en-GB`; the **order is US**, month before day (design round
 * 26, item 9): "SAT AUG 29" as a mono label and "Sat, Aug 29" in prose.
 * "Sat 29 Aug" is wrong for an en-US reader.
 *
 * **The zone is the run's own, when we know it** (R-96). A run's date is
 * where the run happened — a Chicago run viewed from Berlin is still a
 * Chicago run — and Visual Crossing names the zone on every observation,
 * which is now stored. Passed explicitly, it gives the same text in both
 * runtimes, so hydration still agrees. Without one — an indoor run, a
 * manual temperature, an observation cached before the column existed —
 * the answer is UTC, deterministically, which is the difference between a
 * wrong date and a flickering one.
 *
 * **Every label here takes its zone as a required argument** (#1842). A
 * call that named none drew the day in UTC, and nothing said so: #1609's
 * line dated a Saturday evening run on Sunday. A caller that means UTC (the
 * Desk, an operator's email) says so with `utc()`.
 *
 * A formatter is built per call rather than cached per zone. A cache would
 * be a branch whose miss produces the same text as its hit — a mutant no
 * test can kill — and building one costs microseconds against a table of
 * fifty rows.
 */
/**
 * Is this a zone `Intl` will accept?
 *
 * The zone arrives from a third party and is stored, so it is untrusted
 * twice over — and an invalid one does not fail at the boundary, it throws
 * a `RangeError` inside `Intl` at render time, on every screen that shows
 * the run. So it is checked where it enters and again where it is used.
 */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string") return false;
  // `Intl` is the judge, and it is complete: it throws a RangeError for an
  // empty string as well as for an unknown zone, and a successful
  // construction always resolves to a named zone. An empty-string guard
  // and a check on the resolved name both used to sit here, measured
  // redundant against exactly those two facts — and both showed up as
  // mutants nothing could kill, which is how redundant code announces
  // itself.
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * UTC, for a caller that means it: the Desk's clock, an operator's email.
 * One function, not the text at each call: a zone `Intl` refuses reads as
 * UTC, so a misspelling there would draw the right day and no test could
 * tell.
 */
export function utc(): string {
  return "UTC";
}

function zoneOf(timeZone: string | undefined): string {
  return isTimeZone(timeZone) ? timeZone : utc();
}

function part(
  epochSeconds: number,
  timeZone: string | undefined,
  options: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zoneOf(timeZone),
    ...options,
  }).format(new Date(epochSeconds * 1000));
}

/**
 * One formatter per field, assembled here rather than by the locale.
 *
 * Three reasons, the first two learned by asserting an exact string and
 * being wrong, the third by a surviving mutant:
 *
 * - **The month is three letters on the board, and `en-GB` gives four for
 *   September.** "Sept" is a perfectly good British abbreviation and it is
 *   not what the artboards draw; September is the only month where the two
 *   disagree, which is exactly the kind of difference that survives review
 *   and then looks like a typo in one row of a table.
 * - **Order is the ruling's, not the locale's.** Month before day, "Mon
 *   Sep 21" (round 26, item 9); asking a locale to order the parts makes
 *   the layout a property of a locale tag, which is the class of thing
 *   this file exists to stop depending on.
 * - **`formatToParts` needs a fallback that can never fire.** Looking each
 *   field up by type gives `string | undefined`, so the code carries a
 *   `?? ""` for a case the formatter's own options rule out — dead code
 *   the compiler demands and no test can reach. `.format()` on a
 *   single-field formatter returns a `string`, so there is nothing to fall
 *   back from and the mutant cannot exist. Restructuring beat granting it.
 *
 * `timeZone` is the run's own (R-96); undefined or invalid, it is UTC.
 */
function dayParts(
  epochSeconds: number,
  timeZone: string | undefined,
): { weekday: string; month: string; day: string } {
  return {
    weekday: part(epochSeconds, timeZone, { weekday: "short" }),
    month: part(epochSeconds, timeZone, { month: "short" }).slice(0, 3),
    day: part(epochSeconds, timeZone, { day: "numeric" }),
  };
}

/**
 * `month` and `day`, joined with a space, and the weekday in front of them
 * when asked for — every shape `dayLabel`, `monthDayLabel` and
 * `proseDayLabel` draw is this one join. `afterWeekday` is `undefined` to
 * leave the weekday off entirely (`monthDayLabel`), and otherwise is what
 * follows it: "" for the mono label's row of cells (`dayLabel`), "," for
 * the sentence prose puts after it (`proseDayLabel`). One function so the
 * pull from `dayParts` and the join are written once, however the three
 * exports slice it.
 */
function dayJoin(
  epochSeconds: number,
  timeZone: string | undefined,
  afterWeekday: "" | "," | undefined,
): string {
  const { weekday, month, day } = dayParts(epochSeconds, timeZone);
  return afterWeekday === undefined
    ? `${month} ${day}`
    : `${weekday}${afterWeekday} ${month} ${day}`;
}

/**
 * The day as a mono label draws it — "Sat Aug 29", which the mono step's
 * CSS sets as "SAT AUG 29". No comma: a label is a row of cells.
 */
export function dayLabel(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  return dayJoin(epochSeconds, timeZone, "");
}

/**
 * The day without its weekday, as a mono label draws an age past a month
 * (D7, round 28 #9) — "Aug 29", which the mono step sets as "AUG 29".
 */
export function monthDayLabel(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  return dayJoin(epochSeconds, timeZone, undefined);
}

/**
 * `day`, with its year after it when that is not the year `now` is in, both
 * read on the zone's own calendar: "Sat Aug 29, 2026" from Jan 1, 2027
 * there, however few days ago it was (Round 74 #442).
 */
function withYear(
  day: string,
  epochSeconds: number,
  timeZone: string | undefined,
  now: number,
): string {
  const year = part(epochSeconds, timeZone, { year: "numeric" });
  return year === part(now, timeZone, { year: "numeric" })
    ? day
    : `${day}, ${year}`;
}

/**
 * `dayLabel`, with its year when that is not this year's: "Sat Aug 29", or
 * "Sat Aug 29, 2026". Said as it is drawn. For a run read on its own, a
 * page or a post; a list whose headings carry the year keeps `dayLabel`.
 *
 * `now` is handed in, read once where the page is loaded, so the server and
 * the browser agree on the year.
 */
export function dayLabelWithYear(
  epochSeconds: number,
  timeZone: string | undefined,
  now: number,
): string {
  return withYear(
    dayLabel(epochSeconds, timeZone),
    epochSeconds,
    timeZone,
    now,
  );
}

/**
 * `monthDayLabel`, with its year when that is not this year's: "Sep 12", or
 * "Sep 12, 2025". `now` is `dayLabelWithYear`'s.
 */
export function monthDayLabelWithYear(
  epochSeconds: number,
  timeZone: string | undefined,
  now: number,
): string {
  return withYear(
    monthDayLabel(epochSeconds, timeZone),
    epochSeconds,
    timeZone,
    now,
  );
}

/**
 * The day as a sentence says it — "Sat, Aug 29", with the comma en-US
 * prose puts after the weekday.
 */
export function proseDayLabel(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  return dayJoin(epochSeconds, timeZone, ",");
}

/**
 * The day with its weekday in full — "Tuesday, Sep 16" — as D5's Today
 * heads its counts (round 26 #9's order, the weekday spelled out).
 */
export function longDayLabel(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  const weekday = part(epochSeconds, timeZone, { weekday: "long" });
  return `${weekday}, ${monthDayLabel(epochSeconds, timeZone)}`;
}

/**
 * The month in full and the day, with no weekday — "December 26" — for a
 * date a person reads once in a sentence, as the removal receipt's
 * deadline (owner, 2026-12-24).
 */
export function longMonthDayLabel(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  const month = part(epochSeconds, timeZone, { month: "long" });
  return `${month} ${part(epochSeconds, timeZone, { day: "numeric" })}`;
}

/**
 * The month and year — "Mar 2026" — for a date read across years, as F's
 * rail card dates retired gear (round 28 #13).
 */
export function monthYearLabel(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  const { month } = dayParts(epochSeconds, timeZone);
  return `${month} ${part(epochSeconds, timeZone, { year: "numeric" })}`;
}

/**
 * A day and the time on it — "Mon Sep 2, 14:30".
 *
 * For a notification, where the time of day is the point: two notifications
 * on the same day are otherwise indistinguishable in a list sorted by it.
 *
 * `hourCycle: "h23"` rather than `hour12: false`, which is the same thing
 * everywhere it matters and not the same thing at midnight: `hour12: false`
 * is specified to allow the h24 cycle, where 00:00 renders as "24:00".
 * Current ICU gives "00:00" for both, so nothing here would have caught it
 * — this is a guard against the engine, not a fix for it.
 */
export function dayTimeLabel(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  const time = part(epochSeconds, timeZone, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${dayLabel(epochSeconds, timeZone)}, ${time}`;
}

/**
 * The time of day on the board's clock — "6:04 AM".
 *
 * A3's header and A1's parsed card both draw a twelve-hour time beside the
 * day ("SAT AUG 29 · 6:04 AM"), where a notification's `dayTimeLabel`
 * draws 24-hour. Upper-cased here rather than left to the mono step's CSS,
 * because `en-GB` writes "am" and a screen reader should hear the letters
 * the eye sees.
 *
 * `timeZone` is the run's own (R-96); undefined or invalid, it is UTC.
 */
export function clockLabel(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  return part(epochSeconds, timeZone, {
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h12",
  }).toUpperCase();
}

/**
 * The time of day as a time input writes it — "06:04", 24-hour — so A1's
 * time correction can start from the run's own clock.
 */
export function timeOfDay(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  return part(epochSeconds, timeZone, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

/**
 * The calendar day an instant falls on in a zone, as a comparable key —
 * "29 Aug 2026". For a rule about the date rather than for display: A1's
 * correction may move a start's time and never its date (round 26, #1).
 */
export function calendarDay(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  return part(epochSeconds, timeZone, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * The calendar day an instant falls on in a zone, as a date field and a
 * URL write it: `2026-11-05`. Round 55 · 183's Strava row carries the day
 * its notification arrived on, in the runner's home zone, on to A1's
 * `?date=`. One formatter per field, as `dayParts` explains.
 */
export function isoCalendarDay(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  const year = part(epochSeconds, timeZone, { year: "numeric" });
  const month = part(epochSeconds, timeZone, { month: "2-digit" });
  const day = part(epochSeconds, timeZone, { day: "2-digit" });
  return `${year}-${month}-${day}`;
}

// A literal, not `60 * 60`: mutated to `60 / 60`, the step below becomes
// one second, and a day's search builds 86,400 formatters — slow enough to
// hold a mutation run until its timeout.
const HOUR_S = 3600;

/**
 * The calendar day before the one an instant falls on, in a zone — the
 * runner's "yesterday" (design 140).
 *
 * Not `calendarDay(epochSeconds - 24h)`: a zone's day is 23 hours long the
 * day the clocks go forward and 25 the day they go back, so a fixed 24
 * hours lands two days back in the first hour after a short day, and
 * still today late on a long one. Stepping back an hour at a time until
 * the day changes cannot skip a day, since no day is shorter than an hour
 * — and the first instant found is yesterday's, whatever its length.
 */
export function previousCalendarDay(
  epochSeconds: number,
  timeZone: string | undefined,
): string {
  const today = calendarDay(epochSeconds, timeZone);
  let before = epochSeconds - HOUR_S;
  while (calendarDay(before, timeZone) === today) before -= HOUR_S;
  return calendarDay(before, timeZone);
}

// Literals, as `HOUR_S` is: every zone's offset is within 14 hours of
// UTC, and every offset and clock change is a whole quarter hour.
const ZONE_REACH_S = 54_000;
const QUARTER_HOUR_S = 900;

/**
 * The first instant of the calendar day after `day` (`2026-12-31`) in a
 * zone, UTC when none: when something that lasts through `day` there
 * stops (a read token's chosen expiry, design 346).
 *
 * Found by stepping a quarter hour at a time from a moment that is still
 * `day` or earlier in every zone, rather than by subtracting an offset: a
 * zone whose clocks go forward at midnight has no 00:00 that day, and the
 * first instant of the day is the one the step finds. Every day starts on
 * a quarter hour, so no step passes it.
 */
export function startOfDayAfter(
  day: string,
  timeZone: string | undefined,
): number {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const nextMidnightUtc = Date.UTC(year, month - 1, date + 1) / 1000;
  // The day after `day`, read in the zone its midnight was made in.
  const next = isoCalendarDay(nextMidnightUtc, utc());
  let at = nextMidnightUtc - ZONE_REACH_S;
  while (isoCalendarDay(at, timeZone) < next) at += QUARTER_HOUR_S;
  return at;
}

function minutesOf(hhmm: string): number {
  const [hours = 0, minutes = 0] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * The start that reads `hhmm` on the same clock — the one the runner was
 * looking at, in the zone they were looking at it in.
 *
 * An absolute epoch, not a shift, so sending it twice is sending the same
 * fact twice: a retry after a lost response moves the run to the time
 * picked, where a shift would have moved it by that much again. The day
 * does not change — a run that started on another day is another run.
 *
 * **Two steps along the clock, not one** (#2283): a step is a difference
 * between two times on one clock, and on a day the clocks change the
 * start's offset may not be the picked time's, so the first step can land
 * an hour out; the second, from there, is on the picked time's own
 * offset. Each step is to the time on the start's own day, so one that
 * lands past midnight, on a day of 23 or 25 hours, is brought back by the
 * other. A time the clocks skip that day reads on neither step, and is
 * the later of the two: 02:30 on a morning the clocks go from 02:00 to
 * 03:00 is 03:30, as a clock set to it would show.
 */
export function startAtTimeOfDay(
  epochSeconds: number,
  timeZone: string | undefined,
  hhmm: string,
): number {
  const picked =
    dayMinutesOf(isoCalendarDay(epochSeconds, timeZone)) + minutesOf(hhmm);
  const first =
    epochSeconds + (picked - clockMinutes(epochSeconds, timeZone)) * 60;
  const second = first + (picked - clockMinutes(first, timeZone)) * 60;
  return clockMinutes(second, timeZone) === picked
    ? second
    : Math.max(first, second);
}

/**
The minutes from the epoch to a calendar day's midnight, were it UTC's.
*/
function dayMinutesOf(isoDay: string): number {
  return Date.parse(isoDay) / 60_000;
}

/**
 * What a zone's clock and calendar read at an instant, as minutes: the
 * difference between two of them is how far apart the clock reads, days
 * included.
 */
function clockMinutes(
  epochSeconds: number,
  timeZone: string | undefined,
): number {
  return (
    dayMinutesOf(isoCalendarDay(epochSeconds, timeZone)) +
    minutesOf(timeOfDay(epochSeconds, timeZone))
  );
}

/**
 * The zone this device's clock reads in, or none if `Intl` names one it
 * would not accept back.
 *
 * **Only for what renders after a runner's own action**, never for first
 * paint: workerd answers UTC and the browser answers the runner's zone, so
 * text built from this on the server would not match the client's
 * (see the note at the top of this file). A1's parsed card is drawn only
 * once a file has been dropped, in the browser, which is why it may use it
 * for a run with no zone of its own — the runner's clock, rather than UTC,
 * is the one they read the start time from.
 */
export function deviceTimeZone(): string | undefined {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isTimeZone(zone) ? zone : undefined;
}

/**
 * Whose clock a time that is not a run's reads on (R-96 (3); owner ruling
 * 2026-11-05).
 *
 * A signed-in viewer is `{ homeZone }`: the zone of their home place
 * (`user_profiles.time_zone`, design 142), looked up from the place and
 * never typed; else, on their own screens, the zone their device wrote into
 * its cookie (#1110, the owner, 2026-12-05: `modules/notifications`'s
 * `viewerZone`); else `undefined`, read as UTC and marked. Never a run's
 * zone. Read on the server, so the first paint and the client agree.
 *
 * `undefined` — no viewer — is a signed-out visitor (Au4's resend, Au5's
 * request, `/takedown`), who has no home place. Their clock is the
 * device's (owner, 2026-11-05), which is safe only because those clocks
 * render after a submit, in the browser.
 */
export interface ViewerZone {
  readonly homeZone: string | undefined;
}

/**
 * The zone a viewer's clock reads in, as `lib/dates` formatters take it.
 */
function clockZoneOf(viewer: ViewerZone | undefined): string | undefined {
  return viewer === undefined ? deviceTimeZone() : viewer.homeZone;
}

/**
 * The label, with " UTC" after it when that is the clock it was read on.
 *
 * Marked whenever the zone *resolves* to UTC, not only when it is missing:
 * a home zone still owed falls back to UTC, and so does a device zone asked
 * for on the server, where workerd answers "UTC" — so an unmarked UTC time
 * can never be printed, whichever runtime renders it. A runner whose home
 * really is UTC reads "UTC" too, which is true. Only times are marked; a
 * day alone rarely moves with the zone (owner, 2026-11-05).
 */
function markedIfUtc(label: string, timeZone: string | undefined): string {
  return zoneOf(timeZone) === utc() ? `${label} UTC` : label;
}

/**
 * A notification's day and time on the viewer's clock — "Mon Sep 2, 14:30",
 * or "Mon Sep 2, 14:30 UTC" while their home zone is unknown.
 */
export function viewerDayTimeLabel(
  epochSeconds: number,
  viewer: ViewerZone,
): string {
  return markedIfUtc(
    dayTimeLabel(epochSeconds, viewer.homeZone),
    viewer.homeZone,
  );
}

/**
 * A rate-limit's "send another at" time on the viewer's clock — "6:04 PM",
 * or "6:04 PM UTC" when that clock is UTC.
 */
export function viewerClockLabel(
  epochSeconds: number,
  viewer: ViewerZone | undefined,
): string {
  const zone = clockZoneOf(viewer);
  return markedIfUtc(clockLabel(epochSeconds, zone), zone);
}

/**
 * When a day-long window ends, on the viewer's clock (design 318, #1421):
 * "8:00 PM" when that is later on the viewer's today, "8:00 PM tomorrow"
 * when it is not — the day compared in their zone, never UTC's — and
 * "8:00 PM UTC tomorrow" on a UTC clock. A window of at most a day ends
 * today or tomorrow, so nothing further is said.
 */
export function viewerClockDayLabel(
  epochSeconds: number,
  viewer: ViewerZone | undefined,
  now: number,
): string {
  const zone = clockZoneOf(viewer);
  const clock = viewerClockLabel(epochSeconds, viewer);
  return calendarDay(epochSeconds, zone) === calendarDay(now, zone)
    ? clock
    : `${clock} tomorrow`;
}

/**
 * The zone a run is read in: where it was observed (R-96), else its
 * runner's saved place, else none, which reads as UTC (owner, 2026-11-20,
 * #925). Each is kept only if `Intl` accepts it, since both are written
 * from a third party's answer. A run happened where its runner is, so the
 * fallback is the runner's zone, never the viewer's. `dialed/run-zone`
 * (design 338) holds every screen to this door and to `runDayOf`.
 */
export function runZoneOf(
  observed: string | null | undefined,
  runnerZone: string | null | undefined,
): string | undefined {
  if (isTimeZone(observed)) return observed;
  return isTimeZone(runnerZone) ? runnerZone : undefined;
}

/**
 * The run's day where it was run (R-96), never a time: in `runZoneOf`'s
 * zone, the observation's else the runner's own place's, else UTC. The
 * profiles' kit rows and the band's runs date their runs with it. `format` is how the day is spelled: the mono label's
 * "Sat Aug 29" by default, or G's prose "Sat, Aug 29".
 */
export function runDayOf(
  startedAt: number,
  observedZone: string | null | undefined,
  runnerZone: string | null | undefined,
  format: (
    epochSeconds: number,
    timeZone: string | undefined,
  ) => string = dayLabel,
): string {
  return format(startedAt, runZoneOf(observedZone, runnerZone));
}

/**
 * A stored home zone, kept only if `Intl` accepts it — the column is
 * written from a third party's answer, so it is checked again on the way
 * out (see `isTimeZone`).
 */
export function homeZoneOf(stored: string | null | undefined): ViewerZone {
  return { homeZone: isTimeZone(stored) ? stored : undefined };
}

const SPAN_MINUTE_S = 60;
const SPAN_HOUR_S = 3600;
const SPAN_DAY_S = 86_400;

/**
 * A span in its largest whole unit, the one both its drawn and its said
 * forms count in. Under a minute is 0 minutes: an age, not a claim that
 * nothing has passed.
 */
function spanParts(seconds: number): { count: number; unit: SpanUnit } {
  if (seconds >= SPAN_DAY_S) {
    return { count: Math.floor(seconds / SPAN_DAY_S), unit: "day" };
  }
  if (seconds >= SPAN_HOUR_S) {
    return { count: Math.floor(seconds / SPAN_HOUR_S), unit: "hour" };
  }
  return {
    count: Math.floor(Math.max(0, seconds) / SPAN_MINUTE_S),
    unit: "minute",
  };
}

type SpanUnit = "minute" | "hour" | "day";

function spanMarks(): Readonly<Record<SpanUnit, string>> {
  return {
    minute: "m",
    hour: "h",
    day: "d",
  };
}

/**
 * How long, in the Desk boards' largest whole unit: "45m", "6h", "2d" —
 * Today's ages and a Review row's (R55·197).
 */
export function spanLabel(seconds: number): string {
  const { count, unit } = spanParts(seconds);
  return `${String(count)}${spanMarks()[unit]}`;
}

/**
 * `spanLabel`'s span as a screen reader should say it: "45 minutes",
 * "6 hours", "1 day" (#1124). "45m" was read "45 meters".
 */
export function spanSaid(seconds: number): string {
  const { count, unit } = spanParts(seconds);
  return `${String(count)} ${unit}${count === 1 ? "" : "s"}`;
}
