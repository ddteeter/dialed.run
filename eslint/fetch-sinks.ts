/**
 * Every file that reaches the network, and how (law 4). Only the files
 * listed here may use the global `fetch`: `eslint.config.js` turns
 * `no-restricted-globals` on for the rest of `src`, with this list as the
 * exception, and `test/architecture/fetch-sinks.node.test.ts` checks the
 * list against the source both ways, counting a fetch handed in as a
 * parameter as well as the global one.
 *
 * A row says where the requests go, the bound on how long one may take,
 * and where the answer is parsed. A new outbound call adds its row in the
 * same pull request; a call that moves edits the row.
 *
 * Paths are repo-relative, as ESLint's `files` takes them.
 */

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
  },
  "src/modules/auth/breached-password.ts": {
    kind: "sink",
    hosts: ["api.pwnedpasswords.com"],
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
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
  },
  "src/modules/ops/speed/vitals-rollup.ts": {
    kind: "sink",
    hosts: ["api.cloudflare.com"],
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
  },
  "src/modules/runs/garmin/api.ts": {
    kind: "sink",
    hosts: ["personal.connectapi.garmin.com"],
    movedBy: "GARMIN_API_ORIGIN",
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
  },
  "src/modules/runs/strava/api.ts": {
    kind: "sink",
    hosts: ["www.strava.com"],
    timeout: "FETCH_TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
  },
  "src/modules/safety/screening/classifier/moderation.ts": {
    kind: "sink",
    hosts: ["api.openai.com"],
    timeout: "10_000",
    parsed: "here",
    fetch: "global",
  },
  "src/modules/weather/provider/visual-crossing.ts": {
    kind: "sink",
    hosts: ["weather.visualcrossing.com"],
    timeout: "TIMEOUT_MS",
    parsed: "here",
    fetch: "global",
  },
} as const satisfies Readonly<Record<string, FetchRow>>;

/**
The files allowed to use the global `fetch`: what `eslint.config.js` exempts.
*/
export function globalFetchFiles(): string[] {
  return Object.entries(fetchSinks)
    .filter(([, row]) => row.kind === "passes on" || row.fetch === "global")
    .map(([path]) => path);
}

/**
 * Libraries that reach the network on their own, where no file in `src`
 * calls `fetch`. A scan of `src` never sees them, so they are listed by
 * hand and re-read whenever a dependency is added or upgraded. One that
 * could but is never let (the card renderer's own font loader, which the
 * loader in `og/render.ts` always answers for) is not listed.
 */
export const fetchingLibraries = {
  "toucan-js": {
    reaches: "the Sentry ingest host in the DSN",
    when: "an error is reported",
  },
  "better-auth": {
    reaches: "Google's OAuth token and user-info endpoints",
    when: "a runner signs in with Google",
  },
  "@mediapipe/tasks-vision": {
    reaches: "Google's hosts, from the browser",
    when: "the photo blur runs",
  },
} as const satisfies Readonly<
  Record<string, Readonly<{ reaches: string; when: string }>>
>;
