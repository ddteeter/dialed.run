import { beforeEach, describe, expect, it } from "vitest";

import {
  ACCOUNTS_PAGE,
  listAccounts,
} from "../../src/modules/account/access/accounts";
import { core, measure } from "../feed/feed-scaling";
import { resetForTableSize, seedOtherRunners } from "../feed/table-size";

/**
 * Design 334 part 2 (#565): the Desk's runner list, its first page with
 * no filter, beside five hundred and then a thousand accounts. It reads
 * `ACCOUNTS_PAGE` accounts newest first through `user_created_at`, which
 * #565 added; before it, each page scanned every account and sorted them.
 * Checked once with the index dropped, and failed.
 *
 * Its filters (Reported, Closed, Flagged) and its counts still walk every
 * account: their own issue, linked from #565.
 */

beforeEach(resetForTableSize);

/**
The first page, no filter, no search.
*/
async function firstPage() {
  return listAccounts(core(), {});
}

describe("the Desk's runner list beside a thousand accounts", () => {
  it("listAccounts' first page reads the same rows (user_created_at)", async () => {
    await seedOtherRunners(500);
    const half = await measure(firstPage);
    await seedOtherRunners(500);
    const beside = await measure(firstPage);

    expect(half.result).toHaveLength(ACCOUNTS_PAGE);
    expect(beside.result).toHaveLength(ACCOUNTS_PAGE);
    expect(beside.counts.core).toBe(half.counts.core);
    expect(beside.counts.coreRowsRead).toBe(half.counts.coreRowsRead);
  });
});
