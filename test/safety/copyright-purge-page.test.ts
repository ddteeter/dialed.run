import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { copyrightHolds, moderationActions } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  COPYRIGHT_PURGE_PAGE,
  sweepClaims,
} from "../../src/modules/safety/takedowns/copyright-holds";

import { resetSafetyTables } from "./helpers";

/**
 * #1523: the purge claim is read back by id, and D1 binds at most 100
 * parameters a statement. More holds due at once than that used to commit
 * the claim and then fail the read, every sweep after it the same way.
 */

function core() {
  return primaryCoreDb();
}

const NOW = 1_800_000_000;

/**
 * A copyright hold due for its purge at `purgeAt`, with the takedown it
 * records. A smaller `purgeAt` is due sooner.
 */
function dueHold(purgeAt: number) {
  const actionId = newUlid();
  const subjectId = newUlid();
  const ownerId = newUlid();
  return [
    core()
      .insert(moderationActions)
      .values({
        id: actionId,
        actorId: "desk",
        action: "takedown",
        subjectType: "photo",
        subjectId,
        subjectOwnerId: ownerId,
        reason: "copyright",
        createdAt: purgeAt - 30,
      }),
    core()
      .insert(copyrightHolds)
      .values({
        id: newUlid(),
        moderationActionId: actionId,
        subjectType: "photo",
        subjectId,
        ownerId,
        entryId: newUlid(),
        status: "hidden",
        hiddenAt: purgeAt - 30,
        purgeAt,
      }),
  ];
}

/**
 * Holds due at `NOW - 1`, `NOW - 2`, …, inserted latest-due first, so the
 * ids (ULIDs, ascending as minted) run opposite to the purge order.
 */
async function holdsDue(count: number): Promise<void> {
  const [first, ...rest] = Array.from({ length: count }, (_, index) =>
    dueHold(NOW - 1 - index),
  ).flat();
  if (first === undefined) return;
  await core().batch([first, ...rest]);
}

async function purgeAtsOf(ids: readonly string[]): Promise<number[]> {
  const rows = await Promise.all(
    ids.map(async (id) => {
      const [row] = await core()
        .select({ purgeAt: copyrightHolds.purgeAt })
        .from(copyrightHolds)
        .where(eq(copyrightHolds.id, id));
      return row?.purgeAt;
    }),
  );
  return rows.filter((purgeAt) => purgeAt !== undefined);
}

async function hiddenCount(): Promise<number> {
  return core().$count(copyrightHolds, eq(copyrightHolds.status, "hidden"));
}

beforeEach(async () => {
  await resetSafetyTables();
});

describe("the sweep's purge claim", () => {
  it("claims one page at a time when more are due than a statement binds", async () => {
    const due = 2 * COPYRIGHT_PURGE_PAGE + 1;
    await holdsDue(due);

    const first = await sweepClaims(core(), NOW);
    expect(first.purges).toHaveLength(COPYRIGHT_PURGE_PAGE);
    expect(await hiddenCount()).toBe(due - COPYRIGHT_PURGE_PAGE);

    const second = await sweepClaims(core(), NOW);
    expect(second.purges).toHaveLength(COPYRIGHT_PURGE_PAGE);
    const third = await sweepClaims(core(), NOW);
    expect(third.purges).toHaveLength(1);
    expect(await hiddenCount()).toBe(0);
    const fourth = await sweepClaims(core(), NOW);
    expect(fourth.purges).toStrictEqual([]);
  });

  it("claims the soonest purges first", async () => {
    await holdsDue(COPYRIGHT_PURGE_PAGE + 2);

    const { purges } = await sweepClaims(core(), NOW);

    const claimed = await purgeAtsOf(purges.map((hold) => hold.id));
    const soonest = Array.from(
      { length: COPYRIGHT_PURGE_PAGE },
      (_, index) => NOW - COPYRIGHT_PURGE_PAGE - 2 + index,
    );
    expect(claimed.toSorted((a, b) => a - b)).toStrictEqual(soonest);
  });
});
