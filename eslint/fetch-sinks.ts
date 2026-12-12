/**
 * What the fetch registry (`fetch-sinks-data.ts`) is read for: the files
 * `eslint.config.js` lets use the global `fetch`, and the libraries that
 * reach the network on their own.
 */
import { fetchSinks } from "./fetch-sinks-data.ts";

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
