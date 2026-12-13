import { Toucan } from "toucan-js";

import { env, sentryRelease, waitUntil } from "../../../env";
import { PUBLIC_ORIGIN } from "../../../lib/public-origin";
import { withoutBoundValues } from "../../../lib/statement-error";

import { errorKind, repeatGate, type RepeatGate } from "./repeats";

/**
 * Keeps the invocation alive until a promise settles.
 *
 * **Why every Toucan gets one** (audit finding 0.4). Toucan sends its event
 * with a plain `fetch`, and it only hands that fetch to `waitUntil` when a
 * `context` is passed in (`toucan-js` dist, the `makeFetchTransport`
 * branch). Without it, every caller here either rethrows or returns
 * straight after reporting, the invocation ends, and the runtime is free to
 * cancel the send — so an error could be "reported" and never arrive.
 *
 * `waitUntil` is the `cloudflare:workers` export rather than a threaded
 * `ctx`, because reports come from deep inside queue consumers and cron
 * checks where no `ctx` is in reach, and a missed thread would fail
 * silently in exactly the way this fixes. It is a *required* parameter
 * below so the compiler, not a reviewer, holds every caller to it.
 */
export type KeepAlive = (promise: Promise<unknown>) => void;

/**
 * What an event carries besides the error. `tags` is required and
 * `fingerprint` is not: a tag set may be empty, but an empty fingerprint
 * would be a claim about grouping that nobody made.
 */
export interface SentryReport {
  readonly context: Record<string, string>;
  readonly tags: Record<string, string>;
  /**
  Sentry groups events into issues by this when it is set.
  */
  readonly fingerprint?: readonly string[];
}

/**
 * Which deployment an event came from. Sentry filters and alerts on it, and
 * without it a local dev server or a CI run holding a real DSN files its
 * errors alongside production's — which is how the owner got paged by a
 * laptop.
 */
export type SentryEnvironment = "production" | "development";

/**
 * Where a report goes: the DSN, and the environment every event and
 * check-in sent there is tagged with. One value, so nothing can hand a
 * Toucan the one without the other.
 */
export interface SentryTarget {
  readonly dsn: string | undefined;
  readonly environment: SentryEnvironment;
  /**
  The commit the Worker was built from, when the build knew it (#1244).
  */
  readonly release?: string;
}

/**
 * The environment a Worker serving this origin is.
 *
 * Production is recognised, not assumed: `BETTER_AUTH_URL` is
 * `https://dialed.run` only in `wrangler.jsonc`'s production vars, and dev
 * and CI set it to their localhost. Anything that is not exactly the
 * production origin — including an unset var — is development, so a
 * misconfigured deploy errs towards being filtered out of alerts rather
 * than a laptop erring into them.
 */
export function sentryEnvironmentFor(
  origin: string | undefined,
): SentryEnvironment {
  return origin === PUBLIC_ORIGIN ? "production" : "development";
}

/**
 * The target this Worker reports to, read from its bindings. The one place
 * the reporter reads `env`.
 */
export function workerTarget(): SentryTarget {
  const release = sentryRelease();
  return {
    dsn: env.SENTRY_DSN,
    environment: sentryEnvironmentFor(env.BETTER_AUTH_URL),
    ...(release !== undefined && { release }),
  };
}

/**
 * A Toucan for this DSN, or `undefined` when there is none.
 *
 * An unset secret arrives as an empty string as often as it does
 * undefined, and an empty DSN makes Toucan throw on construction — which
 * would turn a missing reporter into a crash in the error path.
 */
function toucanFor(
  { dsn, ...tagged }: SentryTarget,
  keepAlive: KeepAlive,
): Toucan | undefined {
  // `tagged` is the environment, and the release when the build knew it:
  // it ties an event to the build, whose source maps were uploaded under
  // the same commit. The frames resolve by the debug ids the bundle job
  // injected, which `@sentry/core` attaches to each event (#1244).
  return dsn === undefined || dsn === ""
    ? undefined
    : new Toucan({ dsn, ...tagged, context: { waitUntil: keepAlive } });
}

/**
Whether a target has a DSN to send to.
*/
function isSending(target: SentryTarget): boolean {
  return target.dsn !== undefined && target.dsn !== "";
}

/**
 * The reporting decision, with the target and the keep-alive handed in rather
 * than read.
 *
 * Split out because both halves matter and only one is reachable through
 * `captureException`: `SENTRY_DSN` comes from the Worker's bindings, which
 * a test cannot change from inside the isolate, so the Toucan path could
 * never be exercised through the env-reading shell. With both as
 * parameters, "an unset DSN must never fail the app", "a set DSN actually
 * sends" and "the send outlives the invocation" are all testable.
 */
export function reportException(
  target: SentryTarget,
  keepAlive: KeepAlive,
  error: unknown,
  report: SentryReport,
): void {
  // SA-L08: a failed statement's bound values go to neither Sentry nor
  // the console (law 7); its first words and the database's reason do.
  const sent = withoutBoundValues(error);
  const sentry = toucanFor(target, keepAlive);
  if (sentry === undefined) {
    console.error("[sentry-disabled]", report.context, sent);
    return;
  }
  sentry.setContext("dialed", report.context);
  sentry.setTags(report.tags);
  if (report.fingerprint !== undefined) {
    sentry.setFingerprint([...report.fingerprint]);
  }
  sentry.captureException(sent);
}

/**
 * The reporter for an error a caller caught, over a gate, a target and a
 * send handed in. While there is a DSN, one surface's one kind of error
 * (`./repeats`, read with its bound values removed) is sent once per
 * window; a repeat inside it is written to the console with its context
 * and not sent. With no DSN every report is the console line already, so
 * the gate is not asked.
 */
export function exceptionReporter(
  isDue: RepeatGate,
  target: () => SentryTarget,
  send: (target: SentryTarget, error: unknown, report: SentryReport) => void,
  now: () => number = Date.now,
): (error: unknown, context: Record<string, string>) => void {
  return (error, context) => {
    const to = target();
    if (isSending(to)) {
      const held = withoutBoundValues(error);
      const kind = `${context.surface ?? ""}|${errorKind(held)}`;
      if (!isDue(kind, now())) {
        console.error("[sentry-repeat]", context, held);
        return;
      }
    }
    send(to, error, { context, tags: {} });
  };
}

/**
 * Error reporting (CLAUDE.md law 7): context enough to act on, never
 * tokens, file contents, or request bodies. No-op locally when
 * SENTRY_DSN is unset — a missing reporter must never fail the app.
 * `exceptionReporter` over this isolate's gate and the Worker's target.
 */
export const captureException = exceptionReporter(
  repeatGate(),
  workerTarget,
  (target, error, report) => {
    reportException(target, waitUntil, error, report);
  },
);

/**
 * The reporter for requests that threw out of the Worker, over a gate and
 * a send handed in: one issue per kind of error (`./repeats`), and a kind
 * the gate has seen within its window is not sent again. The kind is read
 * from the error with its bound values removed, so a failed statement's
 * key and fingerprint name the statement and the database's reason only,
 * and every failure of one statement for one reason is one kind.
 */
export function requestReporter(
  isDue: RepeatGate,
  send: (error: unknown, report: SentryReport) => void,
  now: () => number = Date.now,
): (error: unknown) => void {
  return (error) => {
    const kind = errorKind(withoutBoundValues(error));
    if (!isDue(kind, now())) return;
    send(error, {
      context: { surface: "fetch" },
      tags: {},
      fingerprint: ["fetch", kind],
    });
  };
}

/**
 * What `server.ts` reports a request that threw with: `requestReporter`
 * over this isolate's gate and the Worker's own target.
 */
export const captureRequestException = requestReporter(
  repeatGate(),
  (error, report) => {
    reportException(workerTarget(), waitUntil, error, report);
  },
);

/**
 * A report a caller has already decided to send once, with its own
 * fingerprint (the read API's revoked-token report, design 346): no
 * repeat gate, since the caller's own claim holds it to one an hour.
 */
export function captureReport(error: unknown, report: SentryReport): void {
  reportException(workerTarget(), waitUntil, error, report);
}

/**
A cron as Sentry Crons sees it: a slug and the schedule it should keep.
*/
export interface CronMonitor {
  readonly slug: string;
  readonly schedule: string;
}

/**
 * An open firing: the `in_progress` check-in has been sent, and `finish`
 * sends the `ok` or `error` that closes it. Sentry Crons raises an issue
 * when a firing misses its window or never finishes — the dead-man switch
 * the digest cannot be for itself, because a digest that never runs
 * reports nothing (audit §3.5).
 */
export interface CheckIn {
  finish(status: "ok" | "error"): void;
}

/**
 * Minutes Sentry waits past the schedule before calling a firing missed,
 * and the longest a firing may run before it is called failed. Every cron
 * here finishes in seconds; the margins are about Cloudflare's own
 * scheduling jitter, not our runtime.
 */
const CHECKIN_MARGIN_MINUTES = 5;
const MAX_RUNTIME_MINUTES = 10;

/**
 * What a firing gets when there is no DSN to check in with.
 */
const NO_CHECK_IN: CheckIn = {
  finish() {
    /*
     * Nothing was opened, so there is nothing to close.
     */
  },
};

/**
 * Opens a firing with Sentry Crons, or does nothing when there is no DSN.
 *
 * The `monitorConfig` rides on the opening check-in, which is Sentry's
 * upsert: the monitor creates itself on its first firing and follows the
 * schedule if `crons.ts` changes it, so there is no dashboard step to
 * forget. Wrangler's crons are UTC.
 *
 * Opening is the call rather than a `start()` on the result, so a close
 * can only ever carry the id of a check-in that was actually opened.
 */
export function openCheckIn(
  target: SentryTarget,
  keepAlive: KeepAlive,
  monitor: CronMonitor,
): CheckIn {
  const sentry = toucanFor(target, keepAlive);
  if (sentry === undefined) return NO_CHECK_IN;
  const checkInId = sentry.captureCheckIn(
    { monitorSlug: monitor.slug, status: "in_progress" },
    {
      schedule: { type: "crontab", value: monitor.schedule },
      checkinMargin: CHECKIN_MARGIN_MINUTES,
      maxRuntime: MAX_RUNTIME_MINUTES,
      timezone: "Etc/UTC",
    },
  );
  return {
    finish(status) {
      sentry.captureCheckIn({ monitorSlug: monitor.slug, status, checkInId });
    },
  };
}

/**
 * The reporting a cron needs, as one seam: the check-ins and the digest's
 * events. `handleScheduled` takes it as a parameter so a test can read
 * what a firing reported — the real one only logs in tests, because the
 * test bindings carry no DSN.
 */
export interface CronReporter {
  readonly checkIn: (monitor: CronMonitor) => CheckIn;
  readonly report: (error: unknown, report: SentryReport) => void;
}

export const sentryCronReporter: CronReporter = {
  checkIn: (monitor) => openCheckIn(workerTarget(), waitUntil, monitor),
  report: (error, report) => {
    reportException(workerTarget(), waitUntil, error, report);
  },
};
