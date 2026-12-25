import { describe, expect, it } from "vitest";

import { isInstrumented, repoPath } from "./source-text";

/**
 * **The smoke account is invisible to runners by construction** (design
 * 193, #533; owner, 2026-11-09).
 *
 * Two floors hide it: `runnerInStanding` (search, H, the open web) and
 * the entry rules' author clause in `safety/rules/visibility.ts`
 * (`publiclyVisibleEntry`, `worldVisibleEntry`, `entryVisibleTo`). A third
 * gate, `confirmedUserId`, refuses its writes that other runners see.
 * This file keeps a new surface from going round them:
 *
 * 1. **The mark is read only by the gates and written by nothing.** No app
 *    code may set it; the owner sets it with one `wrangler d1 execute`
 *    (docs/deployment.md §9).
 * 2. **Default-deny over the tables that can show one runner to another**
 *    (`userProfiles`, `outfitEntries`, `follows`, `reactions`): every
 *    production file that imports one has a row below saying why it can't
 *    show the account. A new file fails until someone decides, and a
 *    `floor` row must actually call a floor.
 */

const production: Record<string, string> = import.meta.glob(
  ["../../src/**/*.{ts,tsx}", "!../../src/db/migrations/**"],
  { query: "?raw", import: "default", eager: true },
);

function sources(): [string, string][] {
  return Object.entries(production)
    .filter(([, source]) => !isInstrumented(source))
    .map(([path, source]) => [repoPath(path), source]);
}

/**
 * Why a file that reads runner tables can't show the smoke account:
 *
 * - `floor`: it reads through one of the floors (checked below).
 * - `own`: it reads or writes only the signed-in runner's own rows.
 * - `actor`: it names another runner only as the one who did something
 *   `verifiedUserId` gated (a follow, a Useful), which a system account is
 *   refused.
 * - `operator`: only an operator sees what it reads (the Desk, the digest).
 * - `machinery`: it shows nobody anything: a writer, a purge, an upkeep
 *   cron, or a query skeleton whose callers add the floor.
 */
type Reason = "floor" | "own" | "actor" | "operator" | "machinery";

const READERS: Readonly<Record<string, Reason>> = {
  "src/modules/account/access/accounts.ts": "operator",
  // The deletion link's own account, to the holder of its token, and to
  // the Desk (round 64).
  "src/modules/account/data/deletion-link.ts": "own",
  "src/modules/account/export-build/export.ts": "own",
  "src/modules/account/handles/handle-rescreen.ts": "machinery",
  "src/modules/account/handles/handle-review.ts": "operator",
  "src/modules/account/access/invites.ts": "operator",
  "src/modules/account/purge/purge.ts": "machinery",
  "src/modules/account/theme.ts": "own",
  "src/modules/account/handles/username.ts": "own",
  // The read API's pieces: the token holder's own closet, and their own
  // kits' audience through the entry rules.
  "src/modules/api/pieces.ts": "own",
  // The read API's runs: the token holder's own runs and kits, and
  // their kits' audience through the entry rules.
  "src/modules/api/runs.ts": "own",
  // The token gate reads its own holder's ban, and shows it to nobody.
  "src/modules/auth/api-tokens/holder.ts": "own",
  "src/modules/auth/d1-bookmark.ts": "own",
  "src/modules/auth/system-account.ts": "own",
  "src/modules/call/request/history.ts": "own",
  "src/modules/call/request/runner.ts": "own",
  // `/out` (#1680): the kit check reads through the entry rules.
  "src/modules/closet/out/out.ts": "floor",
  "src/modules/closet/service.ts": "own",
  "src/modules/feed/attach/backlog.ts": "own",
  "src/modules/feed/attach/pieces.ts": "own",
  "src/modules/feed/entries/band-runs.ts": "own",
  "src/modules/feed/entries/band-signals.ts": "own",
  "src/modules/feed/consensus/consensus.ts": "floor",
  "src/modules/feed/conditions/entries-query.ts": "machinery",
  // Keeps a deleted photo's upload key, naming its owner (design 321).
  "src/modules/ops/create-keys/create-keys.ts": "machinery",
  "src/modules/feed/entries/entries.ts": "floor",
  "src/modules/feed/following/feed.ts": "floor",
  "src/modules/feed/following/follow-notices.ts": "actor",
  "src/modules/feed/following/follows.ts": "actor",
  "src/modules/feed/consensus/garment-bands.ts": "own",
  "src/modules/feed/consensus/home.ts": "own",
  "src/modules/feed/moderation/moderation.ts": "operator",
  "src/modules/feed/conditions/own-history.ts": "own",
  "src/modules/feed/entries/photos.ts": "floor",
  "src/modules/feed/following/profiles.ts": "floor",
  "src/modules/feed/public-web/public-kit.ts": "floor",
  "src/modules/feed/public-web/public-profile.ts": "floor",
  "src/modules/feed/entries/reactions.ts": "floor",
  "src/modules/feed/entries/retract.ts": "own",
  "src/modules/feed/conditions/run-conditions-entry.ts": "machinery",
  "src/modules/feed/conditions/runner-visibility.ts": "floor",
  "src/modules/feed/following/search.ts": "floor",
  "src/modules/feed/entries/share-default.ts": "own",
  "src/modules/feed/conditions/units.ts": "own",
  "src/modules/notifications/service.ts": "actor",
  "src/modules/notifications/viewer-zone.ts": "own",
  "src/modules/onboarding/aggregate-prefs.ts": "own",
  "src/modules/onboarding/held-write.ts": "own",
  "src/modules/onboarding/privacy-review.ts": "own",
  "src/modules/onboarding/profile.ts": "own",
  "src/modules/onboarding/public-profile.ts": "own",
  "src/modules/onboarding/starter-list.ts": "own",
  "src/modules/onboarding/time-zone.ts": "machinery",
  "src/modules/ops/desk/desk.ts": "operator",
  "src/modules/ops/desk/gave-up.ts": "operator",
  "src/modules/ops/desk/owner-handles.ts": "operator",
  // Whether the kit a clean-up is for is still there.
  "src/modules/ops/outbox/storage-handlers.ts": "machinery",
  // Whether an owed email still holds, about the runner it goes to: it
  // shows nobody anything (#1334).
  "src/modules/ops/owed-email/still-true.ts": "machinery",
  "src/modules/ops/public-web/public-photos.ts": "floor",
  "src/modules/products/correction-queue.ts": "operator",
  "src/modules/runs/awaiting/awaiting-verdict.ts": "own",
  "src/modules/runs/service.ts": "own",
  "src/modules/safety/runners/bans.ts": "operator",
  // The blocker's own list, of runners they found to block.
  "src/modules/safety/reports/blocks.ts": "own",
  // The breaker's count names no runner: it counts distinct uploaders.
  "src/modules/safety/limits/breakers.ts": "machinery",
  "src/modules/safety/takedowns/copyright-holds.ts": "operator",
  "src/modules/safety/review/desk-kit.ts": "operator",
  // The Desk's list of denied domains names who added each (#1166).
  "src/modules/safety/rules/denylist.ts": "operator",
  "src/modules/safety/review/held-photos.ts": "own",
  "src/modules/safety/rules/kit-cache-tags.ts": "machinery",
  // A notice tells a runner about their own kit, or a reporter about
  // their own report.
  "src/modules/safety/notices/notices.ts": "own",
  "src/modules/safety/review/other-photos.ts": "operator",
  "src/modules/safety/review/photo-matches.ts": "operator",
  "src/modules/safety/takedowns/quarantine.ts": "operator",
  // Answers whether a report may name a subject, and shows nothing.
  "src/modules/safety/reports/reportable.ts": "machinery",
  // Writes the owner's own record of their delete, and shows nothing.
  "src/modules/safety/review/withdrawn.ts": "own",
  "src/modules/safety/review/removed-fingerprints.ts": "operator",
  "src/modules/safety/reports/reports.ts": "machinery",
  "src/modules/safety/review/review-audit.ts": "operator",
  "src/modules/safety/review/review.ts": "operator",
  "src/modules/safety/runners/runners.ts": "operator",
  "src/modules/safety/takedowns/takedown-requests.ts": "operator",
  "src/modules/safety/rules/runner-standing.ts": "floor",
  "src/modules/safety/rules/visibility.ts": "floor",
};

const RUNNER_TABLES = new Set([
  "userProfiles",
  "outfitEntries",
  "follows",
  "reactions",
]);

const SCHEMA_IMPORT =
  /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"[./]*\/db\/schema-core"/gu;

/**
The runner tables a file imports from the core schema.
*/
function runnerTablesIn(source: string): string[] {
  const tables: string[] = [];
  for (const match of source.matchAll(SCHEMA_IMPORT)) {
    const names = (match[1] ?? "").split(",");
    for (const name of names) {
      const imported = name.trim().split(/\s/u, 1)[0] ?? "";
      if (RUNNER_TABLES.has(imported)) tables.push(imported);
    }
  }
  return tables;
}

const FLOOR_CALL =
  /\b(?:runnerInStanding|runnerVisibleToViewer|runnersVisibleTo|publiclyVisibleEntry|worldVisibleEntry|entryVisibleTo)\(/u;

const MARK = /\b(?:systemAccount|system_account)\b/gu;

const COLUMN_READ = /\buserProfiles\.systemAccount\b/gu;

function countOf(pattern: RegExp, source: string): number {
  // Neither pattern captures, so the pieces between matches are one more
  // than the matches.
  return source.split(pattern).length - 1;
}

/**
Where the column is declared, the one reader allowed to write its name as a key.
*/
const SCHEMA = "src/db/schema-core.ts";

/**
Where the mark may be named: its column, the two floors and the write gate.
*/
const MARK_READERS = [
  "src/db/schema-core.ts",
  "src/modules/auth/system-account.ts",
  "src/modules/safety/rules/runner-standing.ts",
  "src/modules/safety/rules/visibility.ts",
];

describe("the system-account mark", () => {
  it("is named only by its column, the two floors and the write gate", () => {
    const naming = sources()
      .filter(([, source]) => countOf(MARK, source) > 0)
      .map(([path]) => path)
      .toSorted((a, b) => a.localeCompare(b));
    expect(naming).toStrictEqual(MARK_READERS);
  });

  it("is read there as a column and never set", () => {
    // `systemAccount:` is how drizzle names a column in `.set({…})` and
    // `.values({…})`, so outside the schema every mention must be a read
    // of the column.
    const gates = sources().filter(
      ([path]) => MARK_READERS.includes(path) && path !== SCHEMA,
    );
    expect(gates).toHaveLength(MARK_READERS.length - 1);
    for (const [path, source] of gates) {
      expect({ path, reads: countOf(COLUMN_READ, source) }).toStrictEqual({
        path,
        reads: countOf(MARK, source),
      });
    }
  });
});

describe("every reader of a runner table", () => {
  const readers = sources().filter(
    ([path, source]) =>
      !path.startsWith("src/db/") && runnerTablesIn(source).length > 0,
  );

  it("finds the readers it classifies", () => {
    // An empty scan would pass everything below.
    expect(readers.map(([path]) => path)).toContain(
      "src/modules/feed/following/search.ts",
    );
  });

  it("says why it can't show a system account", () => {
    const unclassified = readers
      .map(([path]) => path)
      .filter((path) => READERS[path] === undefined);
    expect(unclassified).toStrictEqual([]);
  });

  it("has no row for a file that no longer reads one", () => {
    const reading = new Set(readers.map(([path]) => path));
    const stale = Object.keys(READERS).filter((path) => !reading.has(path));
    expect(stale).toStrictEqual([]);
  });

  it("reads through a floor wherever its row says it does", () => {
    const skipping = readers
      .filter(
        ([path, source]) =>
          READERS[path] === "floor" && !FLOOR_CALL.test(source),
      )
      .map(([path]) => path);
    expect(skipping).toStrictEqual([]);
  });
});
