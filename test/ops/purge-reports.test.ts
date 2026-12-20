import { beforeEach, describe, expect, it, vi } from "vitest";

import { userProfiles } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import type { PurgeTags } from "../../src/lib/cache-tags";
import { newUlid } from "../../src/lib/ids";
import { forceRename } from "../../src/modules/account/handles";
import {
  claimUsername,
  isReservedHandle,
} from "../../src/modules/account/handles/username";
import { retractEntry } from "../../src/modules/feed/entries/retract";
import { setPublicProfile } from "../../src/modules/onboarding/public-profile";
import { banUser } from "../../src/modules/safety/runners/bans";
import { purgeFailures, reporterSpy } from "../reporter-spy";
import {
  makeEntry,
  makeRun,
  makeUser,
  makeVerifiedUser,
  resetSafetyTables,
} from "../safety/helpers";

/**
 * What the reporter is told when the edge fails a purge (law 7): ids, and
 * never a runner's handle. Each step that purges a runner's pages runs
 * with an edge that refuses, rejects or throws, quoting the tags it was
 * given, and everything the reporter is handed is read as text.
 */
const core = () => primaryCoreDb();

const quiet = vi.fn();

const CLEAR = () => Promise.resolve("clear" as const);

/**
 * A handle no other text in a report could contain by chance, and one a
 * runner may take: about one random draw in 500 reads back as a reserved
 * or listed word (`sm` between two digits), which the claim and the
 * rename refuse before they purge (#2044), so a refused draw is drawn
 * again.
 */
function markerHandle(): string {
  const handle = `mk_${newUlid().slice(-12).toLowerCase()}`;
  return isReservedHandle(handle) ? markerHandle() : handle;
}

/**
 * What a step leaves for the test to read: the handles the runner held or
 * took, and the ones the step's purge names to the edge.
 */
interface Stepped {
  readonly handles: readonly string[];
  readonly purged: readonly string[];
}

type Step = (purge: PurgeTags) => Promise<Stepped>;

const STEPS: Readonly<Record<string, Step>> = {
  "a new handle": async (purge) => {
    const held = markerHandle();
    const typed = markerHandle();
    const userId = await makeUser({ username: held });
    expect(
      await claimUsername(core(), userId, typed, CLEAR, purge),
    ).toStrictEqual({ kind: "claimed", username: typed });
    return { handles: [held, typed], purged: [typed] };
  },
  "a moderator's rename": async (purge) => {
    const held = markerHandle();
    const typed = markerHandle();
    const userId = await makeUser({ username: held });
    const renamed = await forceRename(
      core(),
      {
        userId,
        shown: held,
        typed,
        reason: "Offensive or sexual",
        recordedAs: () => core().select().from(userProfiles).limit(0),
      },
      purge,
    );
    // Any other answer returned before the purge: say which.
    expect(renamed).toStrictEqual({ kind: "renamed", username: typed });
    return { handles: [held, typed], purged: [typed] };
  },
  "the public profile switched off": async (purge) => {
    const held = markerHandle();
    const userId = await makeUser({ username: held });
    await setPublicProfile(
      core(),
      userId,
      { publicProfile: false, seenRevision: 0 },
      purge,
    );
    return { handles: [held], purged: [held] };
  },
  "a closed account": async (purge) => {
    const held = markerHandle();
    const userId = await makeUser({ username: held });
    await banUser(
      { userId, reason: "spam", rule: "spam", bannedBy: "moderator" },
      purge,
    );
    return { handles: [held], purged: [] };
  },
  "a deleted kit": async (purge) => {
    const held = markerHandle();
    const userId = await makeVerifiedUser({ username: held });
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId, audience: "world" });
    await retractEntry(core(), userId, entryId, quiet, purge);
    return { handles: [held], purged: [] };
  },
};

beforeEach(async () => {
  await resetSafetyTables();
});

describe.each(purgeFailures())("when the edge %s a purge", (failure) => {
  it.each(Object.entries(STEPS))(
    "%s tells the reporter once, and never a handle",
    async (_name, step) => {
      const spy = reporterSpy(failure);

      const { handles, purged } = await step(spy.purge);
      await spy.settled();

      // The edge was asked for the handle's page, so it had it to quote.
      expect(spy.named.flat()).toStrictEqual(
        expect.arrayContaining(purged.map((handle) => `handle:${handle}`)),
      );
      expect(spy.reports).toHaveLength(1);
      expect(
        handles.filter((handle) =>
          spy.reports.some((text) => text.includes(handle)),
        ),
      ).toStrictEqual([]);
    },
  );
});
