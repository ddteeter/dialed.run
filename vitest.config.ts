import { readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig, defineProject } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-pool-workers";

/**
 * Five projects: four kinds of test need four runtimes, and the
 * acceptance specs (last below) get a project of their own.
 *
 * **`worker`** is everything that touches the platform — D1, R2, queues,
 * bindings — and runs in workerd via `@cloudflare/vitest-pool-workers`.
 * That is the whole suite's history and still most of it.
 *
 * **`ui`** is component behaviour, and runs in happy-dom. It exists because
 * workerd has no DOM: the worker project can only `renderToString`, which
 * gives first paint and nothing after it — no click, no state transition,
 * no effect. So the interaction rules in CLAUDE.md's "Forms use the
 * primitives" contract (`aria-disabled` rather than `disabled`, the
 * double-submit guard, error copy from the schema, nothing animating in
 * the failure path) had no test that could reach them, and neither did
 * every other component state a journey does not walk. Playwright covers
 * journeys; it is single-worker by design (R-28) and is the wrong
 * instrument for a state space.
 *
 * happy-dom rather than jsdom because jsdom (still, at 30.0.1) does not
 * implement `HTMLDialogElement.showModal`/`close`, and `ui/Sheet.tsx` is
 * built on the native `<dialog>` — so on jsdom the one primitive whose
 * every line was uncovered stayed uncoverable.
 *
 * **`browser`** is a real Chromium, driven by playwright as a vitest
 * provider. It exists for one thing happy-dom structurally cannot do: run
 * code that fetches. `blur/detect.ts` loads 11 MB of MediaPipe WASM and a
 * `.tflite` model over HTTP, and happy-dom refuses to execute a fetched
 * script ("JavaScript file loading is disabled") while workerd has no DOM
 * and neither has an origin to fetch from. Vitest serves `public/` off its
 * own vite server, so `/mediapipe/wasm` resolves exactly as it does in
 * production.
 *
 * **`node`** is plain Node, with no DOM and no setup file, for a test
 * whose library needs Node or the disk and so cannot load in workerd:
 * the diagram generator's TypeScript reader and LikeC4's parser
 * (design 229). Before it, such a test borrowed `ui` for its Node
 * runtime, under a `.dom.test.tsx` name, and paid for happy-dom and
 * `test/dom-setup.ts` it did not use (owner, 2026-11-16).
 *
 * **It is vitest, which is the whole point.** Playwright's own runner is
 * invisible to stryker (`testRunner: "vitest"`), so an `e2e/` spec proves
 * the model works and kills zero mutants; 8 of the 16 survivors in
 * `detect.ts` live in code no non-browser test can reach. A vitest project
 * is mutated like any other.
 *
 * A test opts into a project by its name: `*.dom.test.tsx` for happy-dom,
 * `*.browser.test.ts` for Chromium and `*.node.test.ts` for Node, so files
 * migrate one at a time
 * rather than in a big bang, and the split is visible in the filename
 * rather than in this config.
 */
const DOM_TESTS = "test/**/*.dom.test.tsx";
const BROWSER_TESTS = "test/**/*.browser.test.ts";
const NODE_TESTS = "test/**/*.node.test.ts";

/**
 * The per-test deadline: 20s for any ordinary run, a minute inside stryker.
 * Why 20s at all is on the worker project below. It was not enough for
 * stryker's serial dry run: on 2026-09-25 two lanes lost six push attempts
 * between them to `Test timed out in 20000ms`, a DIFFERENT slow test each
 * time (closet photos' image encode, onboarding's naming step), each of which
 * passes in about a second alone — the same varying-victim signature that
 * moved it off 5s.
 *
 * Raised only where that harness runs. Stryker's core starts every test
 * runner in a child process with `STRYKER_MUTATOR_WORKER` set, so this reads
 * that rather than a flag someone must remember to pass. `npm test` and CI's
 * test job keep 20s, so a test that genuinely hangs still fails promptly
 * there. Owner's call, 2026-09-25.
 *
 * **Hooks share it.** Left alone, a hook keeps vitest's own 10s, half a
 * test's deadline and a sixth of it under stryker, so the same starved
 * harness that no longer fails a test still failed its `beforeEach`: twice
 * on PR #572 the `lib/contracts/thermal` shard's dry run died on `Hook
 * timed out in 10000ms` in `test/feed/run-span.test.ts`, whose table reset
 * takes milliseconds alone (#566, design 199). Every project below sets
 * `hookTimeout` beside `testTimeout`;
 * `test/architecture/harness-timeouts.test.ts` keeps a new project from
 * forgetting it.
 */
const TEST_TIMEOUT_MS =
  process.env.STRYKER_MUTATOR_WORKER === undefined ? 20_000 : 60_000;

/**
 * The acceptance project's shuffle seed (#1039 group 4). Vitest prints a
 * seed only for a root-level shuffle, so the project pins its own and
 * hands it to each spec, which names it beside a failure
 * (`acceptance/drivers/api/index.ts`). `ACCEPTANCE_SEED=<n>` replays an
 * order.
 */
const ACCEPTANCE_SEED = Number(process.env.ACCEPTANCE_SEED ?? Date.now());

export default defineConfig(async () => {
  const coreMigrations = await readD1Migrations("src/db/migrations/core");
  const weatherMigrations = await readD1Migrations("src/db/migrations/weather");
  const opsMigrations = await readD1Migrations("src/db/migrations/ops");

  /**
   * The workers pool, with the migrations each test file's D1 starts from.
   * The `worker` and `acceptance` projects both run in it.
   */
  function workersPool() {
    return cloudflareTest({
      wrangler: { configPath: "./test/wrangler.test.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS_CORE: coreMigrations,
          TEST_MIGRATIONS_WEATHER: weatherMigrations,
          TEST_MIGRATIONS_OPS: opsMigrations,
          // Stryker activates a mutant by setting this on the child
          // process, and stryker's instrumented code reads it from
          // `globalThis.process.env`. Inside the workers pool that
          // object is not the parent's environment — it is the
          // Worker's bindings, which is why every mutant otherwise
          // survives. This config file runs in Node, where the
          // variable *is* visible, so forwarding it as a binding is
          // what carries it across.
          ...(process.env.__STRYKER_ACTIVE_MUTANT__ !== undefined && {
            __STRYKER_ACTIVE_MUTANT__: process.env.__STRYKER_ACTIVE_MUTANT__,
          }),
        },
      },
    });
  }

  return {
    test: {
      // better-auth's dispatch floats a duplicate rejection for expected
      // auth failures (the awaited path still rejects/responds correctly —
      // covered by test/auth.test.ts). Ignore ONLY that shape. It sits at
      // the root because vitest resolves unhandled errors against the root
      // config, not the project that raised them. The second code is the
      // ban gate's refusal (task 128, `safety/runners/ban-gate.ts`), which reaches
      // the same dispatch the same way. The third is the OAuth callback's
      // own redirect: every `throw c.redirect(…)` in better-auth 1.7.2's
      // `/callback/:id` floats the same duplicate after answering 302 —
      // measured on a success, a refused consent and a ban alike
      // (`test/safety/ban-gate.test.ts`).
      onUnhandledError(error: unknown): boolean | undefined {
        if (
          typeof error === "object" &&
          error !== null &&
          "statusCode" in error &&
          error.statusCode === 302 &&
          "status" in error &&
          error.status === "FOUND"
        ) {
          return false;
        }
        if (
          typeof error === "object" &&
          error !== null &&
          "body" in error &&
          typeof error.body === "object" &&
          error.body !== null &&
          "code" in error.body &&
          (error.body.code === "INVALID_EMAIL_OR_PASSWORD" ||
            error.body.code === "ACCOUNT_CLOSED")
        ) {
          return false;
        }
        return undefined;
      },
      projects: [
        defineProject({
          plugins: [workersPool()],
          assetsInclude: ["**/*.bin"],
          test: {
            name: "worker",
            // Vitest's default is 5s, and that is a budget for a quiet
            // machine. The slowest harness these tests must survive is
            // stryker's: its vitest runner forces `maxWorkers: 1` and
            // `maxConcurrency: 1`, so the whole suite runs serially in one
            // thread, and the dry run it does before any mutant measured
            // 1221 tests in 2m08s — 31.8s of net test time against 96.5s of
            // harness overhead. At 5s the image tests (real encode/decode,
            // the heaviest thing the suite does) sit near the line and one
            // crosses it on almost every run: four consecutive dry runs
            // failed with exactly one `Test timed out in 5000ms`, on a
            // DIFFERENT test each time, each of which passes in about a
            // second on its own. A varying victim is the environment, not
            // the test. 20s is the value `test/closet/photos.test.ts` had
            // already reached for inline on one case; this makes it the
            // rule rather than that one file's private workaround. It
            // weakens no assertion — every test still runs and still has to
            // pass — it only moves the deadline at which we call the
            // harness wedged. Stryker gets longer still: see
            // TEST_TIMEOUT_MS.
            testTimeout: TEST_TIMEOUT_MS,
            hookTimeout: TEST_TIMEOUT_MS,
            include: ["test/**/*.test.{ts,tsx}"],
            exclude: [DOM_TESTS, BROWSER_TESTS, NODE_TESTS],
            setupFiles: ["test/apply-migrations.ts"],
          },
        }),
        defineProject({
          test: {
            name: "ui",
            testTimeout: TEST_TIMEOUT_MS,
            hookTimeout: TEST_TIMEOUT_MS,
            environment: "happy-dom",
            include: [DOM_TESTS],
            setupFiles: ["test/dom-setup.ts"],
          },
        }),
        defineProject({
          test: {
            name: "node",
            testTimeout: TEST_TIMEOUT_MS,
            hookTimeout: TEST_TIMEOUT_MS,
            environment: "node",
            include: [NODE_TESTS],
          },
        }),
        defineProject({
          test: {
            name: "browser",
            testTimeout: TEST_TIMEOUT_MS,
            hookTimeout: TEST_TIMEOUT_MS,
            include: [BROWSER_TESTS],
            // Under Stryker, after every other project (#1668, design 363).
            // Stryker runs with bail, so the first failing test cancels the
            // run. When that was a browser test, the cancel could reach
            // @cloudflare/vitest-pool-workers before it had started, which
            // asserts "Message sent to Worker before initialisation" and
            // takes the test runner down: a mutant a test failed on came
            // out RuntimeError instead of Killed, on a race. Run second,
            // the workerd tests have started and finished before a browser
            // test can fail. Not under `npm test`, where it would only make
            // the browser tests wait. The lasting fix is #502.
            ...(process.env.STRYKER_MUTATOR_WORKER !== undefined && {
              sequence: { groupOrder: 1 },
            }),
            browser: {
              enabled: true,
              headless: true,
              // One instance. Firefox and WebKit would double the runtime
              // to tell us about browsers that have no Shape Detection API
              // either, and MediaPipe's WASM is the same bytes everywhere.
              instances: [{ browser: "chromium" }],
              provider: playwright(),
            },
          },
        }),
        // **`acceptance`** is #1039's fast tier (design 282): the specs in
        // `acceptance/specs/`, run by one host file per feature against the
        // in-process API driver, in the workers pool so each host gets its
        // own D1. Shuffled, with the seed named, so a spec that leans on
        // another's order fails on the run that shows it. Left out when
        // Stryker is the harness (owner decision 4 on #1039): the specs
        // neither kill mutants nor lengthen the dry run.
        ...(process.env.STRYKER_MUTATOR_WORKER === undefined
          ? [
              defineProject({
                plugins: [workersPool()],
                test: {
                  name: "acceptance",
                  testTimeout: TEST_TIMEOUT_MS,
                  hookTimeout: TEST_TIMEOUT_MS,
                  include: ["acceptance/hosts/**/*.host.ts"],
                  setupFiles: ["test/apply-migrations.ts"],
                  sequence: { shuffle: true, seed: ACCEPTANCE_SEED },
                  provide: { acceptanceSeed: ACCEPTANCE_SEED },
                },
              }),
            ]
          : []),
      ],
    },
  };
});
