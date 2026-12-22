/**
 * Starter dependency-cruiser configuration, seeded once by `guardrails init`.
 * guardrails never rewrites this file — tune it freely.
 *
 * `guardrails verify` runs `depcruise --output-type json .` from the repo
 * root with no --config, so this file's own `exclude`/`doNotFollow` and each
 * rule's from/to matchers are what scope the cruise.
 *
 * Module-boundary rules encode docs/architecture.md ("Module dependency
 * graph") and CLAUDE.md ("Architecture rules"). Most src/ directories they
 * reference (env/, db/, lib/, ui/, modules/) don't exist yet; the rules are
 * inert until they do.
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "No circular dependencies within the module graph.",
      from: {},
      to: { circular: true },
    },
    {
      name: "only-env-touches-cloudflare",
      severity: "error",
      comment:
        "src/env/ is the only module that may import cloudflare:workers or read bindings. " +
        "Everything else gets its environment via src/env/.",
      from: { pathNot: "^src/env/" },
      to: { path: "^cloudflare:workers$" },
    },
    {
      name: "no-cross-module-deep-imports",
      severity: "error",
      comment:
        "Cross-module imports go through a door only: the target module's index.ts, " +
        "or the index.ts of one of its sub-modules (design 240; owner-approved, " +
        "2026-11-18). Never deep-import another module's internals. The two doors are " +
        "two patterns because dependency-cruiser refuses the one pattern with an " +
        "optional group as an unsafe regular expression.",
      from: { path: "^src/modules/([^/]+)/" },
      to: {
        path: "^src/modules/(?!$1/)[^/]+/",
        pathNot: [
          "^src/modules/[^/]+/index\\.tsx?$",
          "^src/modules/[^/]+/[^/]+/index\\.ts$",
        ],
      },
    },
    {
      name: "sub-modules-meet-at-the-door",
      severity: "error",
      comment:
        "Inside one module, a file in one folder reaches another folder only through " +
        "that folder's index.ts: a sub-module is a folder with its own index.ts, and " +
        "that file is its door. Components are the exception as importers, in a " +
        "module's components/ folder or a sub-module's: they import files, never a " +
        "door, because a door may reach env and a component is in the client bundle " +
        "(the R-50 bug class). A file beside the module's own index.ts is not held by " +
        "this rule, which is how functions.ts reaches the sub-modules it wires. " +
        "Type-only imports are not seen, as with every rule here. Measured at 0 " +
        "violations when added, and at 3 with the components exemptions taken out " +
        "(safety/components/PhotoBlur.tsx into safety/blur/). Added with design 240 " +
        "(owner-approved, 2026-11-18).",
      from: {
        path: "^src/modules/([^/]+)/([^/]+)/",
        pathNot: [
          "^src/modules/[^/]+/components/",
          "^src/modules/[^/]+/[^/]+/components/",
        ],
      },
      to: {
        path: "^src/modules/$1/(?!$2/)[^/]+/",
        pathNot: "^src/modules/[^/]+/[^/]+/index\\.ts$",
      },
    },
    {
      name: "client-side-reaches-no-server",
      severity: "error",
      comment:
        "A module's client.ts and its components are in the client bundle, so nothing " +
        "they import, however indirectly, may reach server code: env, lib/sql, db, " +
        "drizzle-orm or a cloudflare: module. Until this rule only `npm run build` " +
        "(check:bundle) saw it, after the fact (the R-50 bug class). Reachability over " +
        "value imports: the cruise does not follow type-only ones, so a type from a " +
        "server file stays allowed. It cannot see where an import is used, so a route " +
        "calling a door's export in client code is still check:bundle's to catch. " +
        "Measured at 0 violations when added. Added with design 255 (owner-approved, " +
        "2026-11-20, #888).",
      from: {
        path: [
          "^src/modules/[^/]+/client\\.ts$",
          "^src/modules/[^/]+/components/",
          "^src/modules/[^/]+/[^/]+/components/",
        ],
      },
      to: {
        reachable: true,
        path: [
          "^src/env/",
          "^src/lib/sql/",
          "^src/db/",
          "^cloudflare:",
          "drizzle-orm",
        ],
      },
    },
    {
      name: "routes-enter-through-doors",
      severity: "error",
      comment:
        "A route reaches a module through four entries only: its functions.ts, a file " +
        "in a components/ folder (the module's or a sub-module's), its client.ts, or a " +
        "door (the module's index.ts or a sub-module's). client.ts is for what a route " +
        "uses at module scope; a door is for what it calls inside server.handlers or a " +
        "server function, whose body the Start plugin strips. Anything else is a " +
        "service file reached past its door. Measured at 0 violations when added. " +
        "Added with design 255 (owner-approved, 2026-11-20, #888).",
      from: { path: "^src/routes/" },
      to: {
        path: "^src/modules/",
        pathNot: [
          "^src/modules/[^/]+/functions\\.ts$",
          "^src/modules/[^/]+/components/",
          "^src/modules/[^/]+/[^/]+/components/",
          "^src/modules/[^/]+/client\\.ts$",
          "^src/modules/[^/]+/index\\.tsx?$",
          "^src/modules/[^/]+/[^/]+/index\\.ts$",
        ],
      },
    },
    {
      name: "no-importing-routes",
      severity: "error",
      comment:
        "Route files import modules and are imported by nothing — not even by other " +
        "route files. Sole exceptions: the TanStack-generated route tree and the router " +
        "that mounts it.",
      from: { pathNot: "^src/(routeTree\\.gen\\.ts|router\\.tsx)$" },
      to: { path: "^src/routes/" },
    },
    {
      name: "foundation-stays-foundation",
      severity: "error",
      comment:
        "src/ui/ and src/lib/ are foundation: they must not import from modules, " +
        "routes, db, or env. (src/lib/ is further split by where code may run — see " +
        "lib-sql-is-server-only and lib-browser-is-client-only below.)",
      from: { path: "^src/(ui|lib)/" },
      to: { path: "^src/(modules|routes|db|env)/" },
    },
    {
      name: "d1-handles-come-from-env",
      severity: "error",
      comment:
        "Only src/env/ and src/lib/sql/ may import drizzle-orm/d1 as a value. A query " +
        "reaches D1 through src/env/d1.ts (coreDb, weatherDb, primaryCoreDb), which " +
        "decides per query whether it reads the request's D1 session (maybe a read " +
        "replica) or the primary (design 143, D-123). A handle built straight on a " +
        "binding goes around that decision silently: it works, it just reads the " +
        "primary, or a replica nobody chose. `import type { drizzle }` for " +
        "`ReturnType<typeof drizzle>` stays allowed. test/architecture/d1-access.test.ts " +
        "covers what an import rule cannot see: raw binding access. Added with design " +
        "143 (owner-approved, 2026-10-17).",
      from: { path: "^src/", pathNot: "^src/(env|lib/sql)/" },
      to: { path: "drizzle-orm/d1", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "lib-sql-is-server-only",
      severity: "error",
      comment:
        "src/lib/sql/ holds the drizzle/D1 helpers and the server plumbing they serve " +
        "(outbox, queue batches, R2 paging). A route file or any .tsx component is in the " +
        "client bundle, so it may not import it: server code reaching the browser chunk is " +
        "the R-50 bug class that tsc, eslint and the test suite cannot see (only " +
        "`npm run check:bundle` can, after a build). Server functions reach lib/sql through " +
        "their handler bodies, which the Start plugin strips; this rule is about a plain " +
        "top-level import. Added with the lib-by-constraint restructure (owner-approved " +
        "one-time edit, 2026-09-30).",
      from: { path: "^src/routes/|^src/.+\\.tsx$" },
      to: { path: "^src/lib/sql/" },
    },
    {
      name: "lib-browser-is-client-only",
      severity: "error",
      comment:
        "src/lib/browser/ holds code that only means something in the browser (localStorage, " +
        "the inline head script). A server-side entry point may not import it — the mirror " +
        "of lib-sql-is-server-only, and the other half of R-50's lesson that which side of " +
        "the build a file runs on must be visible in where it lives. Added with the " +
        "lib-by-constraint restructure (owner-approved one-time edit, 2026-09-30). " +
        "APPROXIMATION: dependency-cruiser has no notion of an entry point, so 'server-side " +
        "entry' is spelled out by path — the Worker entry (src/server.ts), every server-" +
        "function module (src/modules/*/functions.ts), and the queue consumers and cron " +
        "handlers src/server.ts wires (the whole dispatch/ module, runs/consumer.ts, " +
        "enrichment/consume.ts, account/data/export-queue.ts, and the whole account/export-build/ " +
        "and account/purge/ sub-modules, which hold no components (owner-approved edit for the " +
        "account move, 2026-11-19, #796). A new consumer or cron handler joins this list by name. 'Module files " +
        "that are not .tsx' was measured and rejected as the approximation: auth/credentials.ts " +
        "and account/route-decisions.ts are plain .ts that run in the browser and legitimately " +
        "import lib/browser/session-memo. The rule checks direct imports only: a server-function " +
        "module reaches session-memo transitively (account/functions.ts -> inputs.ts -> " +
        "route-decisions.ts), which is sound because session-memo remembers nothing outside the " +
        "browser, and SSR renders every route, so reachability cannot be the test.",
      from: {
        path:
          "^src/server\\.ts$" +
          "|^src/modules/[^/]+/functions\\.ts$" +
          "|^src/modules/dispatch/" +
          "|^src/modules/runs/consumer\\.ts$" +
          "|^src/modules/enrichment/consume\\.ts$" +
          "|^src/modules/account/(export-build|purge)/" +
          "|^src/modules/account/data/export-queue\\.ts$",
      },
      to: { path: "^src/lib/browser/" },
    },
    {
      name: "db-imports-lib-only",
      severity: "error",
      comment:
        "src/db/ may import from src/lib/ only (besides its own files and external " +
        "packages) — no reaching into modules, routes, ui, or env.",
      from: { path: "^src/db/" },
      to: { path: "^src/", pathNot: "^src/(db|lib)/" },
    },
    // The acceptance suite's four layers (#1039 group 1, design 282;
    // owner's grant, 2026-11-26): specs speak the DSL, the DSL knows no
    // surface, drivers reach no database, and drivers meet at the DSL.
    {
      name: "acceptance-specs-speak-dsl-only",
      severity: "error",
      comment:
        "An acceptance spec states a behaviour in the DSL's words, so the same spec " +
        "runs on every surface (#1039 group 1, design 282). It imports acceptance/dsl " +
        "and nothing else: no driver, no src/, no test runner.",
      from: { path: "^acceptance/specs/" },
      to: { pathNot: "^acceptance/dsl/" },
    },
    {
      name: "dsl-knows-no-surface",
      severity: "error",
      comment:
        "The DSL is what every surface shares, so it knows none of them: nothing from " +
        "src/, a driver, a host or Playwright (#1039 group 1, design 282). The " +
        "product's words it restates are pinned to src/ by " +
        "test/acceptance/vocabulary.test.ts instead.",
      from: { path: "^acceptance/dsl/" },
      to: {
        path: [
          "^src/",
          "^acceptance/(drivers|hosts)/",
          "^node_modules/(@playwright|playwright|playwright-core)/",
        ],
      },
    },
    {
      name: "dsl-knows-no-surface",
      severity: "error",
      comment:
        "The same rule's Node half: no node:* or other core module. Its own entry " +
        "because a dependency type and a path list cannot share one `to`.",
      from: { path: "^acceptance/dsl/" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "drivers-reach-no-db",
      severity: "error",
      comment:
        "A driver acts and reads through the product's own service layer, so a given " +
        "or a then cannot go around the writes and reads a runner's request takes " +
        "(#1039 group 1, design 282). No src/db and no drizzle-orm.",
      from: { path: "^acceptance/drivers/" },
      to: { path: ["^src/db/", "^node_modules/drizzle-orm/"] },
    },
    {
      name: "drivers-meet-at-the-dsl",
      severity: "error",
      comment:
        "One surface's driver never imports another's; a surface that falls back to " +
        "the API driver for a given does so through acceptance/dsl (#1039 group 1, " +
        "design 282).",
      from: { path: "^acceptance/drivers/([^/]+)/" },
      to: { path: "^acceptance/drivers/(?!$1/)[^/]+/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // The trailing alternatives exclude whole second copies of the repo.
    // dependency-cruiser does not read .gitignore, so without them it cruises
    // every one.
    //
    // `.claude/worktrees/` is where Claude Code puts nested git worktrees.
    //
    // `.stryker-tmp/` is stryker's sandbox — a full copy of the tree, made
    // per concurrent runner and left behind by an interrupted run. Without
    // this, `npm run mutate` fails the commit gate with
    // `only-env-touches-cloudflare` against a *copied* `src/env/index.ts`:
    // a real architecture rule, naming a file nobody wrote. Verified by
    // planting a sandbox copy and watching the gate flip. Reported upstream
    // as agentic-guardrails-scaffolding#55, since `guardrails init` seeds
    // both this config and stryker's.
    // `node_modules` is not excluded, only not followed (above): excluding
    // it drops every edge to a package, so a rule about an npm import
    // (d1-handles-come-from-env) silently never fires. Measured when it was
    // removed (design 143): the whole-repo cruise went 7.9s -> 8.5s, and a
    // planted `import { drizzle } from "drizzle-orm/d1"` in a module failed.
    exclude: {
      // `ios/` is the iOS app (design 375): no module it could cruise, and
      // SwiftPM's `.build/` and DerivedData once built.
      path: "(^|/)(dist|build|coverage)/|^\\.claude/worktrees/|^\\.stryker-tmp/|^ios/",
    },
  },
};
