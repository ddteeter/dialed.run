import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { userProfiles } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  countsInTotals,
  setCountInTotals,
} from "../../src/modules/onboarding/aggregate-prefs";
import { countInTotalsInput } from "../../src/modules/onboarding/inputs";
import {
  completeOnboarding,
  currentSettings,
  saveCalibration,
} from "../../src/modules/onboarding/profile";
import { beforeNextRead } from "../before-next-read";
import { addAccount, makeUser, resetTables } from "../feed/helpers";
import { NO_ZONE } from "./zone-deps";

/**
 * D-108 D's per-runner setting: whether the runner's runs count in
 * published anonymous totals. One writer, Settings › Sharing's switch, and
 * one narrow reader, A3's private line.
 */
function coreDb() {
  return drizzle(env.DIALED_CORE);
}

async function profileOf(userId: string) {
  const [row] = await coreDb()
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return row;
}

beforeEach(async () => {
  await resetTables();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("add_profile_count_in_totals", () => {
  it("counts a fresh profile in totals", async () => {
    // The migration's default, read back: on by default (D-108 D).
    const row = await profileOf(await makeUser());
    expect(row?.countInTotals).toBe(true);
  });
});

const db = () => primaryCoreDb();

describe("setCountInTotals", () => {
  it("creates the profile row for an account that has none, and answers with what it saved", async () => {
    const userId = newUlid();
    expect(
      await setCountInTotals(db(), userId, {
        countInTotals: false,
        seenRevision: 0,
      }),
    ).toStrictEqual({ countInTotals: false, revision: 1 });
    const row = await profileOf(userId);
    expect(row?.countInTotals).toBe(false);
    expect(row?.countInTotalsRevision).toBe(1);
  });

  it("turns back on, and touches nothing else on the row", async () => {
    const userId = await makeUser({
      username: "ada",
      defaultAudience: "private",
    });
    await saveCalibration(coreDb(), userId, { thermalLevel: 1 }, NO_ZONE);
    await completeOnboarding(coreDb(), userId, new Headers());

    await setCountInTotals(db(), userId, {
      countInTotals: false,
      seenRevision: 0,
    });
    expect(
      await setCountInTotals(db(), userId, {
        countInTotals: true,
        seenRevision: 1,
      }),
    ).toStrictEqual({ countInTotals: true, revision: 2 });

    expect(await profileOf(userId)).toMatchObject({
      username: "ada",
      defaultAudience: "private",
      thermalLevel: 1,
      onboardingComplete: true,
      countInTotals: true,
      countInTotalsRevision: 2,
      publicProfileRevision: 0,
      publicClosetRevision: 0,
      defaultAudienceRevision: 0,
    });
  });

  it("refuses a late duplicate of an earlier on, after off, on and off again (#1403)", async () => {
    // The issue's own case is an ABA: the value the first press saw (off)
    // is the value again, so only the revision tells the two apart.
    const userId = await makeUser();
    await setCountInTotals(db(), userId, {
      countInTotals: false,
      seenRevision: 0,
    });
    const earlierOn = { countInTotals: true, seenRevision: 1 };
    await setCountInTotals(db(), userId, earlierOn);
    await setCountInTotals(db(), userId, {
      countInTotals: false,
      seenRevision: 2,
    });

    await expect(setCountInTotals(db(), userId, earlierOn)).rejects.toThrow(
      changedSinceLoaded().message,
    );
    expect(await profileOf(userId)).toMatchObject({
      countInTotals: false,
      countInTotalsRevision: 3,
    });
  });

  it("answers a retry of a press that landed with the switch as it stands", async () => {
    const userId = await makeUser();
    const off = { countInTotals: false, seenRevision: 0 };
    await setCountInTotals(db(), userId, off);
    expect(await setCountInTotals(db(), userId, off)).toStrictEqual({
      countInTotals: false,
      revision: 1,
    });
    const row = await profileOf(userId);
    expect(row?.countInTotalsRevision).toBe(1);
  });

  it("answers what it wrote, not a later press that lands before the answer", async () => {
    const userId = await makeUser();
    // Read only for a press that wrote nothing: one that landed answers
    // its own write, whatever the switch says by then.
    const window = beforeNextRead(/^select .*from "user_profiles"/u, () =>
      setCountInTotals(db(), userId, { countInTotals: true, seenRevision: 1 }),
    );
    expect(
      await setCountInTotals(db(), userId, {
        countInTotals: false,
        seenRevision: 0,
      }),
    ).toStrictEqual({ countInTotals: false, revision: 1 });
    expect(window.fired()).toBe(false);
  });

  it("makes no row for a press that saw a revision a missing row cannot have", async () => {
    const userId = newUlid();
    await expect(
      setCountInTotals(db(), userId, { countInTotals: false, seenRevision: 2 }),
    ).rejects.toThrow(changedSinceLoaded().message);
    expect(await profileOf(userId)).toBeUndefined();
  });

  it("answers success with no row when the default is what was asked", async () => {
    const userId = newUlid();
    expect(
      await setCountInTotals(db(), userId, {
        countInTotals: true,
        seenRevision: 5,
      }),
    ).toStrictEqual({ countInTotals: true, revision: 0 });
    expect(await profileOf(userId)).toBeUndefined();
  });

  it("saves for a runner whose address is not confirmed yet (owner, 2026-10-11)", async () => {
    // Opting out never waits on the confirm sheet: the server function
    // takes `requireUserId` (pinned in verification-class.test.ts), and the
    // writer itself asks nothing of the address.
    const userId = await makeUser();
    await addAccount(userId, false);

    await setCountInTotals(db(), userId, {
      countInTotals: false,
      seenRevision: 0,
    });

    const row = await profileOf(userId);
    expect(row?.countInTotals).toBe(false);
  });

  it("takes a boolean and the revision seen, and nothing else", () => {
    expect(
      countInTotalsInput.parse({
        countInTotals: false,
        seenRevision: 3,
        extra: 1,
      }),
    ).toStrictEqual({ countInTotals: false, seenRevision: 3 });
    expect(
      countInTotalsInput.safeParse({ countInTotals: "no", seenRevision: 0 })
        .success,
    ).toBe(false);
    expect(countInTotalsInput.safeParse({ countInTotals: false }).success).toBe(
      false,
    );
    expect(
      countInTotalsInput.safeParse({ countInTotals: false, seenRevision: -1 })
        .success,
    ).toBe(false);
    expect(
      countInTotalsInput.safeParse({ countInTotals: false, seenRevision: 1.5 })
        .success,
    ).toBe(false);
  });
});

describe("countsInTotals", () => {
  it("counts a runner with no profile row, as the column's default does", async () => {
    expect(await countsInTotals(coreDb(), newUlid())).toStrictEqual({
      countInTotals: true,
      revision: 0,
    });
  });

  it("says what was saved, and its revision, and nothing else", async () => {
    const userId = await makeUser();
    await setCountInTotals(primaryCoreDb(), userId, {
      countInTotals: false,
      seenRevision: 0,
    });
    expect(await countsInTotals(coreDb(), userId)).toStrictEqual({
      countInTotals: false,
      revision: 1,
    });
  });
});

describe("currentSettings reads it", () => {
  it("says counted, at revision 0 everywhere, for an account with no row", async () => {
    const settings = await currentSettings(coreDb(), newUlid());
    expect(settings.countInTotals).toBe(true);
    expect(settings.revisions).toStrictEqual({
      countInTotals: 0,
      publicProfile: 0,
      publicCloset: 0,
      defaultAudience: 0,
    });
  });

  it("says what was saved, and each revision", async () => {
    const userId = await makeUser();
    await setCountInTotals(primaryCoreDb(), userId, {
      countInTotals: false,
      seenRevision: 0,
    });
    await coreDb()
      .update(userProfiles)
      .set({
        publicProfileRevision: 4,
        publicClosetRevision: 5,
        defaultAudienceRevision: 6,
      })
      .where(eq(userProfiles.userId, userId));
    const settings = await currentSettings(coreDb(), userId);
    expect(settings.countInTotals).toBe(false);
    expect(settings.revisions).toStrictEqual({
      countInTotals: 1,
      publicProfile: 4,
      publicCloset: 5,
      defaultAudience: 6,
    });
  });
});
