/**
 * What Better Auth writes to the log, without a failed statement's bound
 * values (law 7; `lib/statement-error.ts`'s rule: an address, a session
 * token or an address's IP reaches neither Sentry nor the console).
 *
 * Better Auth logs through its logger, and hands an endpoint's error to
 * `onAPIError.onError` when one is set, which then replaces its own
 * logging of that error. Both pass every value through
 * `withoutBoundValues` before anything is written. A refusal Better Auth
 * answers on purpose (any status but a 500) is not logged, as Better Auth
 * logs it only at its debug level.
 */
import { isAPIError } from "better-auth/api";

import { withoutBoundValues } from "../../lib/statement-error";

type Level = "debug" | "info" | "warn" | "error";

/**
Where a line goes: the Worker's console, which Workers Logs keeps.
*/
export type LogSink = (level: Level, message: string, args: unknown[]) => void;

const consoleSink: LogSink = (level, message, args) => {
  if (level === "error") console.error(message, ...args);
  else if (level === "warn") console.warn(message, ...args);
  else console.log(message, ...args);
};

/**
Better Auth's `logger`: its own lines, each value scrubbed.
*/
export function authLogger(sink: LogSink = consoleSink) {
  return {
    log: (level: Level, message: string, ...args: unknown[]) => {
      sink(
        level,
        message,
        args.map((arg) => withoutBoundValues(arg)),
      );
    },
  };
}

/**
 * Better Auth's `onAPIError`: an endpoint's error, logged scrubbed when
 * it is a 500 or no `APIError` at all, and not logged otherwise.
 */
export function authErrors(sink: LogSink = consoleSink) {
  return {
    onError: (error: unknown) => {
      if (isAPIError(error) && error.status !== "INTERNAL_SERVER_ERROR") return;
      sink("error", "auth endpoint failed", [withoutBoundValues(error)]);
    },
  };
}
