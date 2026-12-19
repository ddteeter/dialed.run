import { describe, expect, it } from "vitest";

import { coreDb, env } from "../../src/env";
import type { ApiTokenScope } from "../../src/lib/contracts/api-tokens";
import {
  kitSelect,
  pieceRunsSelect,
  runsSelect,
  type RunWindow,
} from "../../src/modules/api/runs";
import { holderOf, runReads } from "./helpers";

/**
 * The run reads seek their indexes (D1 bills rows scanned,
 * `.claude/rules/server.md`): each statement's plan, read from SQLite
 * itself, has no scan of a table.
 */
const AN_ID = "01J0ABCDEFGHJKMNPQRSTVWXYZ";

const SCOPES: readonly ApiTokenScope[] = ["everything", "shared_and_public"];

/**
Every part of a window at once, so each clause is in the plan read.
*/
const WHOLE: RunWindow = {
  from: 1,
  since: 2,
  through: 3,
  cursor: { startedAt: 3, id: AN_ID },
  limit: 50,
};

async function planOf(statement: {
  toSQL: () => { sql: string; params: unknown[] };
}): Promise<string[]> {
  const { sql: text, params } = statement.toSQL();
  const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${text}`)
    .bind(...params)
    .all<{ detail: string }>();
  return plan.results.map(({ detail }) => detail);
}

function scansOf(details: readonly string[]): string[] {
  return details.filter((detail) => detail.startsWith("SCAN "));
}

/**
The plan's reads of the statement's own tables, in the order it makes them.
*/
function readsOf(details: readonly string[]): string[] {
  return details.filter((detail) =>
    /^SEARCH (?:runs|outfit_entries|outfit_entry_items|wardrobe_items) /u.test(
      detail,
    ),
  );
}

/**
 * What else a plan may hold: the visibility rules' own lookups of the
 * kit's runner, each a search by that runner's id, and a sort.
 */
function restOf(details: readonly string[]): string[] {
  const reads = new Set(readsOf(details));
  return details.filter(
    (detail) =>
      !reads.has(detail) &&
      !/^(?:CORRELATED )?SCALAR SUBQUERY \d+$/u.test(detail) &&
      !/^SEARCH (?:user_profiles|account_deletions) USING .*\(user_id=\?\)$/u.test(
        detail,
      ),
  );
}

describe.each(SCOPES)("the run reads' plans under %s", (scope) => {
  it.each([
    ["with no window", {}],
    ["with every part of a window", WHOLE],
  ])(
    "reads the holder's runs by their owner and start, newest first, and each kit by its run, %s",
    async (_, window) => {
      const details = await planOf(
        runsSelect(coreDb(), holderOf(AN_ID, scope), window, runReads(false)),
      );
      expect(scansOf(details)).toStrictEqual([]);
      expect(readsOf(details)).toStrictEqual([
        expect.stringMatching(
          /^SEARCH runs USING INDEX runs_user_started \(user_id=\?/u,
        ),
        expect.stringMatching(
          /^SEARCH outfit_entries USING INDEX entries_run \(run_id=\?\)/u,
        ),
      ]);
      // The index gives the starts in order; only runs of one second are
      // sorted, by id.
      expect(restOf(details)).toStrictEqual([
        "USE TEMP B-TREE FOR LAST TERM OF ORDER BY",
      ]);
    },
  );

  it("bounds the runs read by the window's dates, in the index", async () => {
    const details = await planOf(
      runsSelect(coreDb(), holderOf(AN_ID, scope), WHOLE, runReads(false)),
    );
    expect(readsOf(details)[0]).toContain(
      "(user_id=? AND started_at>? AND started_at<?)",
    );
  });

  it.each([
    ["with no window", {}],
    ["with every part of a window", WHOLE],
  ])(
    "reads a piece's runs from the piece: its kits, each kit by id, each run by id, %s",
    async (_, window) => {
      const details = await planOf(
        pieceRunsSelect(
          coreDb(),
          holderOf(AN_ID, scope),
          AN_ID,
          window,
          runReads(false),
        ),
      );
      expect(scansOf(details)).toStrictEqual([]);
      expect(readsOf(details)).toStrictEqual([
        expect.stringMatching(
          /^SEARCH outfit_entry_items USING COVERING INDEX entry_items_item \(item_id=\?\)$/u,
        ),
        expect.stringMatching(/^SEARCH outfit_entries USING .*\(id=\?\)$/u),
        expect.stringMatching(/^SEARCH runs USING .*\(id=\?\)$/u),
      ]);
      // A piece's runs are sorted after they are found: one piece's kits,
      // never a runner's whole history.
      expect(restOf(details)).toStrictEqual(["USE TEMP B-TREE FOR ORDER BY"]);
    },
  );

  it("reads a page's kits by the kit, and each piece by its id", async () => {
    const details = await planOf(
      kitSelect(coreDb(), holderOf(AN_ID, scope), [AN_ID, AN_ID]),
    );
    expect(scansOf(details)).toStrictEqual([]);
    const reads = readsOf(details).map((detail) =>
      /^SEARCH (\w+) USING .*\((\w+)=\?\)$/u.exec(detail)?.slice(1),
    );
    // The capped scope asks of each piece's kit whether it is still
    // read, before it reads the piece.
    expect(reads).toStrictEqual(
      scope === "everything"
        ? [
            ["outfit_entry_items", "entry_id"],
            ["wardrobe_items", "id"],
          ]
        : [
            ["outfit_entry_items", "entry_id"],
            ["outfit_entries", "id"],
            ["wardrobe_items", "id"],
          ],
    );
  });
});
