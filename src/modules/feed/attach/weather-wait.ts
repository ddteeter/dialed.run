/**
 * How A2 waits for a run's weather (Round 62 · 351, #1107).
 *
 * While the weather is on its way, A2 asks for its context again every
 * `WEATHER_POLL_MS`, and the conditions, the matches and the suggestion
 * swap in where they land. It stops asking once the weather is in, once
 * the fetch has given up, or after `WEATHER_WAIT_MS`: a run just finished
 * waits hours for its settled hour (D-156), and a screen left open should
 * not ask all that time. The pending line stays when the asking stops
 * (Design 405, #1568, a guess).
 */
import type { AttachContext } from "./attach-context";

export const WEATHER_POLL_MS = 10_000;

export const WEATHER_WAIT_MS = 180_000;

/**
 * The next ask's delay, or `false` for none: nothing to wait for, or the
 * wait is over. `context` is undefined once the run has gone.
 */
export function weatherPollMs(
  context: AttachContext | undefined,
  waitedMs: number,
): number | false {
  return context?.isWeatherPending === true && waitedMs < WEATHER_WAIT_MS
    ? WEATHER_POLL_MS
    : false;
}
