/**
 * Reads the built client bundle and fails if server-only code reached it.
 *
 * **Why this check exists at all.** A route is in the client bundle, so what
 * it imports at module scope has to be reachable without `env` — and when
 * it is not, almost nothing says so. Pulling one decision out of
 * `feed/entries/entries.ts` into a route loader dragged `cloudflare:workers` into
 * the browser bundle and broke `npm run build`; a second did the same with
 * the whole drizzle schema, 23 kB of it, and that one did not fail at all.
 * Neither is visible to tsc, to eslint, to dependency-cruiser or to the
 * test suite. Only the built chunk knows. See CLAUDE.md §Architecture.
 *
 * **Why it is a file now.** It lived as a `node -e` one-liner inside
 * package.json — about 1.5 kB of JSON-escaped JavaScript on a single line,
 * where every quote is backslashed and a reader has to unescape it in their
 * head before they can tell what it asserts. Raised on PR #73. The reason
 * it was inline is real but narrower than it looked: a `scripts/*.mjs` is
 * linted with no Node globals defined, so `process` and `console` are
 * `no-undef` — and `eslint.config.js` is a forbidden zone, so that cannot
 * be fixed from a lane. A **TypeScript** file has no such problem, because
 * typescript-eslint turns `no-undef` off (types do that job instead), which
 * is why `eval/run.ts` has always been able to call `console.log`. So this
 * runs under `tsx`, exactly as the evals do.
 */
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";

const ASSETS = path.join("dist", "client", "assets");

/**
 * Markers that prove a server-only module is in the chunk, and the module
 * each one belongs to.
 *
 * A marker is a string the bundler cannot plausibly emit for anything else
 * — `drizzle:entityKind` is drizzle's own branding constant, not a name a
 * minifier would invent. Matching on module names would be worthless,
 * because minification removes them.
 */
const serverOnly: readonly (readonly [RegExp, string])[] = [
  [/drizzle:entityKind/, "drizzle-orm"],
  [/Max buffer length exceeded/, "sax"],
  [/wardrobe_items/, "db/schema-core"],
  [/FIT_EPOCH|fitsdk/, "@garmin/fitsdk"],
  // The Public Suffix List's packed labels (#1312): Deny domain's check is
  // the server's alone (`safety/rules/public-suffix.ts`), and the list is
  // most of the package.
  [/kawasaki/, "tldts"],
];

function chunks(): readonly string[] {
  if (!existsSync(ASSETS)) {
    throw new Error(`${ASSETS} does not exist — run \`npm run build\` first`);
  }
  return readdirSync(ASSETS).filter((name) => name.endsWith(".js"));
}

function read(name: string): string {
  return readFileSync(path.join(ASSETS, name), "utf8");
}

const names = chunks();

const leaks = names.flatMap((name) => {
  const text = read(name);
  return serverOnly
    .filter(([marker]) => marker.test(text))
    .map(([, module]) => `  ${name}: ${module}`);
});

if (leaks.length > 0) {
  throw new Error(
    `server-only code in the client bundle:\n${leaks.join("\n")}`,
  );
}

/**
 * The devtools panel is for a developer's browser. `@tanstack/devtools-vite`
 * takes it out of a build, and nothing else would say if an update to the
 * plugin stopped doing that: the panel, and the router's state with it,
 * would ship to every visitor (design 239).
 *
 * The marker is the name `ui/Devtools.tsx` gives its one plugin: a string
 * of ours that exists nowhere but inside the component, so it is in a
 * chunk exactly when the component's body is. It is checked against the
 * source first, so renaming the plugin there fails here instead of
 * leaving a marker that can never match.
 */
const DEVTOOLS_SOURCE = path.join("src", "ui", "Devtools.tsx");
const DEVTOOLS_MARKER = 'name: "Tanstack Router"';
const DEVTOOLS_IN_CHUNK = "Tanstack Router";

if (!readFileSync(DEVTOOLS_SOURCE, "utf8").includes(DEVTOOLS_MARKER)) {
  throw new Error(
    `${DEVTOOLS_SOURCE} no longer names its plugin ${DEVTOOLS_IN_CHUNK}: update the marker in scripts/check-bundle.ts`,
  );
}

const withDevtools = names.filter((name) =>
  read(name).includes(DEVTOOLS_IN_CHUNK),
);
if (withDevtools.length > 0) {
  throw new Error(
    `the devtools panel is in the client bundle: ${withDevtools.join(", ")}`,
  );
}

/**
 * MediaPipe is 11 MB of WASM loader behind a dynamic import, and the entry
 * chunk is what every visitor downloads before anything renders. If the
 * dynamic import is ever flattened — a stray top-level import, a bundler
 * setting — the cost moves to the first paint of the home page for a
 * feature only the photo step uses.
 */
const entry = names.filter((name) => /^index-.*\.js$/.test(name));
if (entry.length === 0) throw new Error("no entry chunk found");

for (const name of entry) {
  if (/FilesetResolver|vision_wasm_internal/.test(read(name))) {
    throw new Error(
      `@mediapipe/tasks-vision is in the ENTRY chunk ${name} — it must stay behind its dynamic import`,
    );
  }
}

// The other direction, and the one a "keep it out of the entry" check
// cannot see on its own: an import dropped entirely also keeps it out of
// the entry chunk, and would pass silently while the blur step is dead.
if (names.every((name) => !name.includes("vision_bundle"))) {
  throw new Error(
    "no mediapipe chunk emitted — the dynamic import may have been dropped",
  );
}

/**
 * **The entry chunk's size budget.** Every visitor downloads the entry
 * chunk before anything renders, and nothing else here notices it
 * growing: the markers above catch server-only code, not a client
 * dependency that is merely large, or a dynamic import someone flattened
 * that no marker names. The production-readiness audit (§performance)
 * found the bundle guarded against leaks and not by size.
 *
 * Measured 2026-09-30 (task 125): **269,735 bytes** raw, 85.5 kB gzipped.
 * The budget is that plus ~10 kB of headroom. Raw bytes rather than
 * gzipped, because raw is what the build decides and gzip is what the
 * zlib on the machine decides.
 *
 * **Raising it** is a one-line change here, and it should be a decision,
 * not a reflex: say in the PR what grew and why it has to be in the entry
 * rather than behind a dynamic import (the MediaPipe split above is the
 * worked example), and re-measure with `npm run build`, which prints the
 * size on every run.
 *
 * **Raised to 290,000 on 2026-12-02** (design 319, owner-approved): the
 * entry chunk measured 280,080 bytes. It holds the route tree, where every
 * route's path, its loader and the server-function stubs that loader
 * calls are bundled, and only its component is split out. Wave 24 added
 * routes and loaders (24a's link-first add, 319's drafts list and draft
 * page), and a loader is in the entry because the router runs it before
 * any of the route's chunks load. The components themselves stay split
 * out.
 */
const ENTRY_BUDGET_BYTES = 290_000;

for (const name of entry) {
  const bytes = statSync(path.join(ASSETS, name)).size;
  if (bytes > ENTRY_BUDGET_BYTES) {
    throw new Error(
      `the entry chunk ${name} is ${String(bytes)} bytes, over its ${String(ENTRY_BUDGET_BYTES)}-byte budget — see ENTRY_BUDGET_BYTES in scripts/check-bundle.ts`,
    );
  }
  console.log(
    `entry chunk ${name}: ${String(bytes)} of ${String(ENTRY_BUDGET_BYTES)} bytes`,
  );
}

console.log("client bundle clean");

/**
 * Sentry reads a production stack trace through the Worker's source maps
 * (#1244): CI's bundle job injects a debug id into each chunk and its map,
 * and the deploy uploads them. A build that stopped writing them would
 * leave every trace unreadable, and nothing else would say so until one
 * was needed. Only the Worker's chunks are checked: the browser does not
 * report to Sentry, and the client's assets ship without maps.
 *
 * Every chunk that names its map has it, and the Worker's entry names
 * one. A chunk with nothing of ours to map names none and is left alone:
 * the bundler's runtime, the Start manifest, a chunk of bare re-exports.
 */
const SERVER = path.join("dist", "server");
const WORKER_ENTRY = path.join(SERVER, "index.js");
const MAP_LINE = /^\/\/# sourceMappingURL=(\S+)$/m;

const workerChunks = readdirSync(SERVER, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".js"))
  .map((name) => path.join(SERVER, name));

function mapOf(file: string): string | undefined {
  const named = MAP_LINE.exec(readFileSync(file, "utf8"))?.[1];
  return named === undefined ? undefined : path.join(path.dirname(file), named);
}

if (mapOf(WORKER_ENTRY) === undefined) {
  throw new Error(
    `${WORKER_ENTRY} names no source map: the Worker build stopped writing them`,
  );
}

const unmapped = workerChunks.filter((file) => {
  const map = mapOf(file);
  return map !== undefined && !existsSync(map);
});
if (unmapped.length > 0) {
  const listed = unmapped.map((file) => "  " + file).join("\n");
  throw new Error(
    `Worker chunks whose source map is missing, which Sentry could not read:\n${listed}`,
  );
}
