# Design: 337 dependency and tooling upkeep

## Problem

Several dev and build tools pin a transitive dependency to an exact older
version even at their latest release, so the weekly Dependabot PR can never
move it (design 317's `pinned`). Separately, a few tooling and test scripts
check that a file exists and then read or write it as a second step, and
the Dependabot classifier writes its step outputs without keeping each
reason to one line. This lane (wave 27, 27e) moves the pinned versions
forward with `overrides` and makes those scripts read and write in one step.
Nothing a runner sees changes.

## Approach

**Overrides** (package.json `overrides`, each with its line in
`docs/dependencies.md` §Overrides, which `test/architecture/overrides.node.test.ts`
reads and holds to the lockfile):

| override                                              | holds it back                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------- |
| `miniflare` › `undici`, `miniflare` › `sharp`         | the alpha miniflare under `@cloudflare/vitest-pool-workers` (#502)     |
| `ws`                                                  | `@cloudflare/vite-plugin` and both miniflare builds pin exact versions |
| `minimatch`                                           | `@stryker-mutator/core`, two ESLint plugins (10.x ranges)              |
| `typed-rest-client` › `qs`                            | Stryker's dashboard client pins an exact version                       |
| `@tailwindcss/typography` › `postcss-selector-parser` | the typography plugin pins an exact version                            |

Each forces an exact version, so the override test fails as soon as every
dependent's own range takes it, and the override is removed then. Every
version forced is at least seven days old (the Dependabot cooldown).

**Tooling, one step instead of two:**

- `scripts/read-if-present.ts`: a file's text, or `undefined` when there is
  none, in one read; `scripts/open-source-list.ts` and
  `scripts/module-shape.ts` use it where they checked first.
- `playwright.config.ts` reads `.git` once and treats EISDIR as "a plain
  checkout", instead of a `stat` then a read.
- `test/ops/og.test.tsx` gains a test that runner text reaches a share
  card only as drawn glyphs.
- `e2e/support/speech.ts` writes a hosted render to a sibling and renames
  it into the cache, so a stopped run never leaves a torn file for the
  cache to serve.
- `scripts/dependabot-classify.ts`: `stepOutputs()` writes one `- held:`
  line per reason, folding a reason's line breaks.

## Contract touches

- Schema changes needed: **none**
- New route files: **none**
- New bindings/queues/crons: **none**
- Screens: none. The built CSS is byte-identical before and after.

## Test plan

- Overrides: the override test (node) on the new lockfile; `npm run build`
  with the CSS compared byte for byte against main's; the `worker` project
  whole (miniflare); `npm run lint` over the tree (minimatch); one small
  Stryker run (minimatch, typed-rest-client loads); one e2e leg (ws in the
  dev server and the workers pool).
- `test/scripts/read-if-present.node.test.ts` (node): a file, a missing
  file, a folder still throws.
- `test/e2e-support/speech.node.test.ts` (node): the cache folder holds
  only the render, and a leftover partial is replaced.
- `test/scripts/dependabot-classify.test.ts`: `stepOutputs` with no
  reasons, two reasons, and a reason with `\n`, `\r\n` and `\r` in it.
- `test/ops/og.test.tsx` (worker): a share card with markup characters in
  every runner-supplied field renders an SVG with no text element and none
  of those characters (each goes in as a text child, drawn as outlines).
- `playwright.config.ts`: by hand, the port from a worktree's `.git` file,
  a plain `.git` folder and no `.git` at all.

## Issues

- Closes: none (the work items are private drafts in the Project).
- Opens: none expected.

## Open questions

- `package.json` `overrides` and the files under `scripts/` and
  `playwright.config.ts` are protected paths: the PR needs the
  `owner-approved` label (asked through the coordinator, 2026-12-05).
