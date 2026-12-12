/**
 * Every file that reaches the network, and how (law 4). A table and its
 * types only, apart from `fetch-sinks.ts` so fallow's duplicate check
 * can leave the table's rows alone and still read the code. Only the
 * files listed here may use the global `fetch`: `eslint.config.js` turns
 * `no-restricted-globals` on for the rest of `src`, with this list as the
 * exception, and `test/architecture/fetch-sinks.node.test.ts` checks the
 * list against the source both ways, counting a fetch handed in as a
 * parameter as well as the global one.
 *
 * A row says where the requests go, the bound on how long one may take,
 * and where the answer is parsed. A new outbound call adds its row in the
 * same pull request; a call that moves edits the row.
 *
 * A sink also names each call it makes and who pays for it. A counted
 * call takes a receipt the rate limiter mints, of the kind the row names,
 * and spends it in the file the row names before it reaches out; an
 * uncounted one says why it needs none, as policy.
 *
 * Paths are repo-relative, as ESLint's `files` takes them.
 */
import type { RateLimitKind } from "../src/lib/contracts/rate-limits.ts";
import type { UncountedReason } from "../src/modules/ops/limits/rate-limit.ts";

/**
Calls that spend a receipt of their kind before they reach out.
*/
interface CountedCall {
  readonly names: readonly string[];
  readonly counted: RateLimitKind;
  /**
  The door in front of the sink that spends the receipt, when the sink does not.
  */
  readonly spentIn?: string;
}

/**
Calls that take no receipt, and the policy that bounds them.
*/
interface UncountedCall {
  readonly names: readonly string[];
  readonly uncounted: UncountedReason;
  readonly bound: string;
}

export type SinkCall = CountedCall | UncountedCall;

/**
A file that calls the network itself.
*/
interface FetchSink {
  readonly kind: "sink";
  /**
   * The hosts it calls, as written in the source, or "any public host"
   * for the product page fetch, which follows a runner's link.
   */
  readonly hosts: readonly string[] | "any public host";
  /**
  The file the hosts are written in, when it is not the sink itself.
  */
  readonly hostsIn?: string;
  /**
  A deployment variable that points the calls somewhere else (tests and e2e).
  */
  readonly movedBy?: string;
  /**
  What the sink passes to `AbortSignal.timeout(…)`, as written.
  */
  readonly timeout: string;
  /**
   * Where the answer is parsed: "here", or the file that reads what the
   * sink returns.
   */
  readonly parsed: "here" | { readonly by: string };
  /**
  The `fetch` it calls: the global, or one it is handed.
  */
  readonly fetch: "global" | "handed in";
  /**
   * The functions in the file that reach out, by who pays for them.
   * Absent only on the rows the registry's test pins as not yet named.
   */
  readonly calls?: readonly SinkCall[];
}

/**
A file that hands the global `fetch` to a sink without calling it.
*/
interface FetchPassThrough {
  readonly kind: "passes on";
  readonly to: string;
}

export type FetchRow = FetchSink | FetchPassThrough;

export const fetchSinks = {
  "src/modules/account/handles/handle-screen.ts": {
    kind: "sink",
    hosts: ["api.openai.com"],
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
    calls: [
      {
        names: ["screenHandle"],
        counted: "handle-runner",
      },
    ],
  },
  "src/modules/auth/breached-password.ts": {
    kind: "sink",
    hosts: ["api.pwnedpasswords.com"],
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
    calls: [
      {
        names: ["breachVerdict"],
        uncounted: "free",
        bound:
          "Better Auth's router limit, 100 a minute per address; a request carries five hex characters of the password's hash (the range API's k-anonymity)",
      },
    ],
  },
  "src/modules/enrichment/consume.ts": {
    kind: "passes on",
    to: "src/modules/enrichment/fetch-page.ts",
  },
  "src/modules/enrichment/fetch-page.ts": {
    kind: "sink",
    hosts: "any public host",
    timeout: "TIMEOUT_MS",
    parsed: { by: "src/modules/enrichment/consume.ts" },
    fetch: "global",
  },
  "src/modules/enrichment/firecrawl.ts": {
    kind: "sink",
    hosts: ["api.firecrawl.dev"],
    timeout: "PROXY_TIMEOUT_MS",
    parsed: "here",
    fetch: "handed in",
  },
  "src/modules/enrichment/link-reads/consume.ts": {
    kind: "passes on",
    to: "src/modules/enrichment/fetch-page.ts",
  },
  "src/modules/enrichment/model/chat-completions.ts": {
    kind: "sink",
    hosts: ["api.openai.com", "openrouter.ai"],
    timeout: "options.timeoutMs ?? TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
  },
  "src/modules/ops/edge/turnstile.ts": {
    kind: "sink",
    hosts: ["challenges.cloudflare.com"],
    hostsIn: "src/modules/ops/edge/siteverify.ts",
    movedBy: "TURNSTILE_VERIFY_ORIGIN",
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
    calls: [
      {
        names: ["verifyTurnstile"],
        uncounted: "free",
        bound: "Cloudflare's siteverify, one per form a visitor submits",
      },
    ],
  },
  "src/modules/ops/speed/vitals-rollup.ts": {
    kind: "sink",
    hosts: ["api.cloudflare.com"],
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
    calls: [
      {
        names: ["rollupDepsFromEnv"],
        uncounted: "cron",
        bound: "the speed rollup, on its schedule",
      },
    ],
  },
  "src/modules/runs/garmin/api.ts": {
    kind: "sink",
    hosts: ["personal.connectapi.garmin.com"],
    movedBy: "GARMIN_API_ORIGIN",
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
    calls: [
      {
        names: ["recentRuns", "fitFile"],
        uncounted: "owner only",
        bound:
          "the Personal API key is the owner's, and the import is offered to nobody else",
      },
    ],
  },
  "src/modules/runs/strava/api.ts": {
    kind: "sink",
    hosts: ["www.strava.com"],
    timeout: "FETCH_TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
    calls: [
      {
        names: ["exchangeCode"],
        counted: "strava-connect-runner",
      },
      {
        names: ["revoke"],
        uncounted: "free",
        bound: "one per Strava grant, when it ends",
      },
    ],
  },
  "src/modules/safety/screening/classifier/moderation.ts": {
    kind: "sink",
    hosts: ["api.openai.com"],
    timeout: "10_000",
    parsed: "here",
    fetch: "global",
    calls: [
      {
        names: ["classifyImage"],
        counted: "photo-runner",
        spentIn: "src/modules/safety/screening/classifier/from-env.ts",
      },
    ],
  },
  "src/modules/weather/provider/visual-crossing.ts": {
    kind: "sink",
    hosts: ["weather.visualcrossing.com"],
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
    calls: [
      {
        names: ["observation", "climateNormals", "forecast"],
        counted: "weather-runner",
        spentIn: "src/modules/weather/provider/index.ts",
      },
    ],
  },
} as const satisfies Readonly<Record<string, FetchRow>>;

/**
 * Sinks that reach out through a platform binding, not `fetch`, and
 * take a receipt: named here too, so every receipt spent in `src` has a
 * row. The edge purge spends the Worker's share of the account's purge
 * allowance through `cache.purge`.
 */
export const bindingSinks = {
  "src/modules/ops/public-web/edge-purge.ts": {
    binding: "cache",
    calls: [{ names: ["purgeTags"], counted: "purge-runner" }],
  },
} as const satisfies Readonly<
  Record<
    string,
    { readonly binding: string; readonly calls: readonly SinkCall[] }
  >
>;
