---
paths:
  - "src/**"
  - "test/**"
  - "e2e/**"
---

# The web app: stack and architecture

Loaded when you touch the web app or a test. These two sections were the
root `CLAUDE.md`'s until iOS joined the repo, and code comments still cite
them there.

## Stack (fixed — do not substitute)

- **Language**: TypeScript, strict. No `any`, no `as` casts at trust boundaries.
- **Framework**: TanStack Start (React) on Cloudflare Workers via
  `@cloudflare/vite-plugin`. SSR-first; file-based typed routes; server functions
  for all mutations and data loading.
- **Client state**: server-first via route loaders. TanStack Query only where a
  route loader genuinely can't serve (polling fragments). No Redux/Zustand/etc.
- **Data**: D1 via Drizzle ORM. Migrations via drizzle-kit.
- **Storage**: R2 for photos. **Queues** for async work (imports, webhooks).
  **Cron Triggers** for scheduled work.
- **Auth**: Better Auth (email/password, Google, Strava OAuth).
- **Validation**: zod at every trust boundary.
- **Styling**: Tailwind v4 + the brand tokens. **`src/styles.css`'s `@theme
inline` block is the index of what you may type** — Tailwind's defaults
  (`text-sm`, `rounded-md`) are cleared (`.claude/rules/ui.md`).
- **Tests**: Vitest, in the projects `vitest.config.ts` defines — `worker`
  (workerd), `ui` (`*.dom.test.tsx`, happy-dom), `browser`
  (`*.browser.test.ts`, Chromium), `node` (`*.node.test.ts`, Node, for
  libraries workerd cannot load), `acceptance` (`acceptance/`, #1039's
  shared specs through the in-process API driver) — plus Playwright in CI
  (`.claude/rules/testing.md`).

## Architecture rules (enforced by dependency-cruiser)

```
src/
  env/        # ONLY module that reads bindings/env. Everything else imports from here.
  db/         # Drizzle schema + migrations. See .claude/rules/schema.md.
  routes/     # TanStack file routes, thin. One directory per lane. Loaders/actions
              # call module server functions and render module components.
  modules/    # Feature modules. Public API = the module's index.ts only.
    auth/  closet/  products/  runs/  weather/  feed/  onboarding/  enrichment/  …
  ui/         # Layout, shared components, design tokens, bracket-notation primitives.
  lib/        # Shared code, foldered by WHERE IT MAY RUN, not by topic:
    contracts/  # domain truth + derive-don't-mirror tables (barrel: lib/contracts.ts). Isomorphic.
    sql/        # drizzle/D1 helpers + the server plumbing they serve. Server-only.
    browser/    # localStorage, the inline head script. Client-only.
    *.ts        # pure, isomorphic utilities (dates, ids, now, errors, photo keys, …).
```

- A module may import `db`, `env`, `lib`, `ui`, and **other modules only via
  their `index.ts`**. Never deep-import another module's internals.
- **Sub-modules.** A folder in a module with its own `index.ts` is a
  sub-module: the rest of the module, and other modules, reach its files
  only through that `index.ts`. Propose one in your design doc when your
  lane adds a concern with its own tables or vocabulary to a module that
  already holds several, when the module ratchet
  (`test/architecture/module-shape.node.test.ts`) would go over a budget
  or a pin, or when you are about to hand a dependency in through
  `src/server.ts` because a barrel cannot export it. A new top-level
  module is for code that belongs to no area: ask the owner. A pin is
  never raised to pass the test.
- **Import the narrowest door** (design 261, ruling 2). From another
  module, take a name from the door of the sub-module it lives on
  (`../ops/outbox`, `../safety/takedowns`), not from the parent's
  `index.ts`. A parent door keeps only the names of files outside its
  sub-modules, so a new import through it of a sub-module's name does not
  compile.
- **The modules have a direction** (D-207): no module reaches itself
  through what it imports, components and type imports included. The
  module ratchet counts the fewest imports to cut, and the count only
  falls; `npm run modules:pin -- --print` names them. Each `functions.ts`
  and the composers are outside it, and the floor units count apart from
  their parents, so any module may import them: both lists are in
  `scripts/modules/direction.ts`. A floor unit imports no feature module.
- **A component never imports a server function.** `modules/*/functions.ts`
  pulls TanStack Start's virtual entry, so anything that reaches it cannot be
  imported by a test. Routes wire server functions and pass them down as props.
- Nothing imports from `routes/`; route files import modules, never each other.
  Each lane owns its `src/routes/<lane>/` directory exclusively.
- **A route is in the client bundle**, so what it imports at module scope must
  be reachable without `env` — and **construct on first use, never at module
  scope**. Nothing but the production build sees a violation
  (`.claude/rules/routes.md`).
- `lib/sql/` is server-only and `lib/browser/` client-only; a new `lib` file
  goes where its runtime constraint puts it. No circular imports. Only
  `src/env/` touches Workers bindings.
- **Every D1 query goes through `coreDb()`, `weatherDb()` or `primaryCoreDb()`**
  from `src/env`; a check that authorizes a write reads the primary
  (`.claude/rules/server.md`).
