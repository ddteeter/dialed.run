import type { PurgeTags } from "../src/lib/cache-tags";
import { Uncounted } from "../src/modules/ops/limits";
import {
  purgeTags,
  type PurgeDeps,
} from "../src/modules/ops/public-web/edge-purge";

/**
 * A purge whose edge fails, with the reporter watched: what a test hands a
 * write as its purge to read everything the reporter is then told.
 *
 * The write's purge runs through the real `purgeTags`, so what the test
 * reads is what Sentry would be handed. Each failure quotes the tags it
 * was given, as a purge API may when it says what it would not purge.
 */
const FAILURES = {
  refuses: (tags: readonly string[]): Promise<CachePurgeResult> =>
    Promise.resolve({
      success: false,
      errors: [{ code: 1134, message: `not purged: ${tags.join(", ")}` }],
    }),
  rejects: (tags: readonly string[]): Promise<CachePurgeResult> =>
    Promise.reject(new Error(`purge failed for ${tags.join(", ")}`)),
  throws: (tags: readonly string[]): Promise<CachePurgeResult> => {
    throw new Error(`purge threw on ${tags.join(", ")}`);
  },
};

export type PurgeFailure = keyof typeof FAILURES;

/**
 * Every way the fake edge fails. Built on call: a test names the ones it
 * runs under.
 */
export function purgeFailures(): PurgeFailure[] {
  return ["refuses", "rejects", "throws"];
}

/**
 * Everything one report carries, as text: the error's name, message and
 * stack, whatever caused it, and each context value.
 */
function reportText(error: unknown, context: Record<string, string>): string {
  return [...errorText(error), ...Object.entries(context).flat()].join("\n");
}

function errorText(error: unknown): string[] {
  if (!(error instanceof Error)) return [String(error)];
  return [
    error.name,
    error.message,
    error.stack ?? "",
    ...(error.cause === undefined ? [] : errorText(error.cause)),
  ];
}

export interface ReporterSpy {
  /**
  The purge to hand the write under test.
  */
  readonly purge: PurgeTags;
  /**
  The tags the edge was asked to purge, a list per call.
  */
  readonly named: string[][];
  /**
  The text of each report, in order.
  */
  readonly reports: string[];
  /**
  Resolves once every purge the write started has settled.
  */
  readonly settled: () => Promise<void>;
}

export function reporterSpy(failure: PurgeFailure): ReporterSpy {
  const kept: Promise<unknown>[] = [];
  const named: string[][] = [];
  const reports: string[] = [];
  const deps: PurgeDeps = {
    edge: {
      purge: (options) => {
        const tags = options.tags ?? [];
        named.push(tags);
        return FAILURES[failure](tags);
      },
    },
    keepAlive: (promise) => {
      kept.push(promise);
    },
    report: (error, context) => {
      reports.push(reportText(error, context));
    },
  };
  return {
    purge: (tags) => {
      purgeTags(new Uncounted("operator"), deps, tags);
    },
    named,
    reports,
    settled: async () => {
      await Promise.all(kept);
    },
  };
}
