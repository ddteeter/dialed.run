import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outfitEntries, userProfiles } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  PUBLIC_DEFAULT_NEEDS_PROFILE,
  publicProfileInput,
  sharingDefaultRule,
} from "../../src/modules/onboarding/inputs";
import { currentSettings } from "../../src/modules/onboarding/profile";
import {
  saveSharing,
  setPublicProfile,
} from "../../src/modules/onboarding/public-profile";
import { beforeNextRead } from "../before-next-read";
import { noPurge } from "../purge-spy";
import { makeEntry, makeRun, makeUser, resetTables } from "../feed/helpers";

/**
 * D-151's profile switches and the rule tying them to the sharing default
 * (round 41 #86b; design 163 step 4).
 */
function coreDb() {
  return primaryCoreDb();
}

async function profileOf(userId: string) {
  const [row] = await coreDb()
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return row;
}

async function audienceOf(entryId: string) {
  const [row] = await coreDb()
    .select({ audience: outfitEntries.audience })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId));
  return row?.audience;
}

/**
What a refused save throws, as the form reads it: the issues zod carries.
*/
async function refusalOf(save: Promise<unknown>): Promise<unknown> {
  try {
    await save;
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

const REFUSED = {
  issues: [
    expect.objectContaining({
      path: ["defaultAudience"],
      message: PUBLIC_DEFAULT_NEEDS_PROFILE,
    }),
  ],
};

/**
 * A press from a page loaded just now: it holds each control's revision
 * as stored (design 321, #1403).
 */
async function loaded(userId: string) {
  const { revisions } = await currentSettings(coreDb(), userId);
  return revisions;
}

async function switchProfile(
  userId: string,
  choice: { publicProfile: boolean } | { publicCloset: boolean },
) {
  const revisions = await loaded(userId);
  const seenRevision =
    "publicProfile" in choice
      ? revisions.publicProfile
      : revisions.publicCloset;
  return setPublicProfile(
    coreDb(),
    userId,
    { ...choice, seenRevision },
    noPurge,
  );
}

async function share(
  userId: string,
  defaultAudience: "private" | "runners" | "world",
) {
  const revisions = await loaded(userId);
  return saveSharing(coreDb(), userId, {
    defaultAudience,
    seenRevision: revisions.defaultAudience,
  });
}

beforeEach(async () => {
  await resetTables();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("saveSharing", () => {
  it("saves a shared or private default for a runner with no row, as any upsert does", async () => {
    const userId = newUlid();
    await share(userId, "private");
    expect(await profileOf(userId)).toMatchObject({
      defaultAudience: "private",
    });
    await share(userId, "runners");
    expect(await profileOf(userId)).toMatchObject({
      defaultAudience: "runners",
    });
  });

  it("refuses a PUBLIC default while the profile is off, on the field, and writes nothing", async () => {
    const userId = await makeUser({ defaultAudience: "private" });

    const refusal = await refusalOf(share(userId, "world"));
    expect(refusal).toMatchObject(REFUSED);
    expect(await profileOf(userId)).toMatchObject({
      defaultAudience: "private",
    });
  });

  it("refuses a PUBLIC default for a runner with no row, and creates none", async () => {
    const userId = newUlid();
    const refusal = await refusalOf(share(userId, "world"));
    expect(refusal).toMatchObject(REFUSED);
    expect(await profileOf(userId)).toBeUndefined();
  });

  it("saves a PUBLIC default once the profile is public", async () => {
    const userId = await makeUser();
    await switchProfile(userId, { publicProfile: true });

    await share(userId, "world");
    expect(await profileOf(userId)).toMatchObject({ defaultAudience: "world" });
  });

  it("refuses for the runner whose profile is off, not for another runner's", async () => {
    const open = await makeUser();
    const closed = await makeUser({ defaultAudience: "private" });
    await switchProfile(open, { publicProfile: true });

    const refusal = await refusalOf(share(closed, "world"));
    expect(refusal).toMatchObject(REFUSED);
    expect(await profileOf(open)).toMatchObject({ defaultAudience: "runners" });
  });
});

describe("setPublicProfile", () => {
  it("turns the profile on for a runner with no row, closet off, default shared", async () => {
    const userId = newUlid();
    expect(await switchProfile(userId, { publicProfile: true })).toStrictEqual({
      publicProfile: true,
      publicCloset: false,
      defaultAudience: "runners",
      revisions: { publicProfile: 1, publicCloset: 0, defaultAudience: 0 },
    });
  });

  it("keeps Show my closet while the profile is off, and the profile while the closet changes", async () => {
    const userId = await makeUser();
    expect(await switchProfile(userId, { publicCloset: true })).toMatchObject({
      publicProfile: false,
      publicCloset: true,
    });

    expect(await switchProfile(userId, { publicProfile: true })).toMatchObject({
      publicProfile: true,
      publicCloset: true,
    });

    expect(await switchProfile(userId, { publicCloset: false })).toMatchObject({
      publicProfile: true,
      publicCloset: false,
    });

    await switchProfile(userId, { publicCloset: true });
    expect(await switchProfile(userId, { publicProfile: false })).toMatchObject(
      { publicProfile: false, publicCloset: true },
    );
    expect(await profileOf(userId)).toMatchObject({
      publicProfile: false,
      publicCloset: true,
    });
  });

  it("moves a PUBLIC default to SHARED when the profile goes off, and leaves PUBLIC kits public", async () => {
    const userId = await makeUser();
    await switchProfile(userId, { publicProfile: true });
    await share(userId, "world");
    const kit = await makeEntry({
      userId,
      runId: await makeRun({ userId }),
      audience: "world",
    });

    expect(await switchProfile(userId, { publicProfile: false })).toStrictEqual(
      {
        publicProfile: false,
        publicCloset: false,
        defaultAudience: "runners",
        // The default moved, so its revision moved with it.
        revisions: { publicProfile: 2, publicCloset: 0, defaultAudience: 2 },
      },
    );
    expect(await profileOf(userId)).toMatchObject({
      defaultAudience: "runners",
    });
    expect(await audienceOf(kit)).toBe("world");
  });

  it("leaves a shared or private default where it was when the profile goes off", async () => {
    const quiet = await makeUser({ defaultAudience: "private" });
    const open = await makeUser({ defaultAudience: "runners" });
    for (const userId of [quiet, open]) {
      await switchProfile(userId, { publicProfile: true });
    }

    expect(await switchProfile(quiet, { publicProfile: false })).toMatchObject({
      defaultAudience: "private",
    });
    expect(await switchProfile(open, { publicProfile: false })).toMatchObject({
      defaultAudience: "runners",
    });
  });

  it("keeps a PUBLIC default while the profile stays on", async () => {
    const userId = await makeUser();
    await switchProfile(userId, { publicProfile: true });
    await share(userId, "world");

    expect(await switchProfile(userId, { publicProfile: true })).toMatchObject({
      defaultAudience: "world",
    });
    expect(await switchProfile(userId, { publicCloset: true })).toMatchObject({
      defaultAudience: "world",
    });
  });

  it("keeps a PUBLIC default, and its revision, when Show my closet goes off", async () => {
    const userId = await makeUser();
    await switchProfile(userId, { publicProfile: true });
    await share(userId, "world");
    await switchProfile(userId, { publicCloset: true });

    expect(await switchProfile(userId, { publicCloset: false })).toStrictEqual({
      publicProfile: true,
      publicCloset: false,
      defaultAudience: "world",
      revisions: { publicProfile: 1, publicCloset: 2, defaultAudience: 1 },
    });
  });

  it("changes only the runner it was given", async () => {
    const userId = await makeUser();
    const other = await makeUser();
    await switchProfile(userId, { publicProfile: true });
    expect(await profileOf(other)).toMatchObject({ publicProfile: false });
  });
});

/**
The refusal's words, read when a test runs, not while the file is collected (#1844).
*/
function changedMessage(): string {
  return changedSinceLoaded().message;
}

describe("a press held to the revision its page saw (design 321, #1403)", () => {
  it("refuses a late duplicate of an earlier on after the profile went off, and leaves it off", async () => {
    const userId = await makeUser();
    const earlierOn = { publicProfile: true, seenRevision: 0 };
    await setPublicProfile(coreDb(), userId, earlierOn, noPurge);
    await switchProfile(userId, { publicProfile: false });
    await switchProfile(userId, { publicProfile: true });
    await switchProfile(userId, { publicProfile: false });

    await expect(
      setPublicProfile(
        coreDb(),
        userId,
        { publicProfile: true, seenRevision: 2 },
        noPurge,
      ),
    ).rejects.toThrow(changedMessage());
    expect(await profileOf(userId)).toMatchObject({
      publicProfile: false,
      publicProfileRevision: 4,
    });
  });

  it("purges nothing for a press that wrote nothing", async () => {
    const userId = await makeUser();
    await switchProfile(userId, { publicProfile: true });
    const purged: unknown[] = [];
    await setPublicProfile(
      coreDb(),
      userId,
      { publicProfile: true, seenRevision: 0 },
      (tags) => {
        purged.push(tags);
      },
    );
    expect(purged).toStrictEqual([]);
  });

  it("answers a retry of a press that landed with the group as it stands", async () => {
    const userId = await makeUser();
    const on = { publicCloset: true, seenRevision: 0 };
    await setPublicProfile(coreDb(), userId, on, noPurge);
    expect(await setPublicProfile(coreDb(), userId, on, noPurge)).toStrictEqual(
      {
        publicProfile: false,
        publicCloset: true,
        defaultAudience: "runners",
        revisions: { publicProfile: 0, publicCloset: 1, defaultAudience: 0 },
      },
    );
  });

  it("holds each switch to its own revision, so one never refuses the other", async () => {
    const userId = await makeUser();
    await setPublicProfile(
      coreDb(),
      userId,
      { publicProfile: true, seenRevision: 0 },
      noPurge,
    );
    expect(
      await setPublicProfile(
        coreDb(),
        userId,
        { publicCloset: true, seenRevision: 0 },
        noPurge,
      ),
    ).toMatchObject({
      publicProfile: true,
      publicCloset: true,
      revisions: { publicProfile: 1, publicCloset: 1, defaultAudience: 0 },
    });
  });

  it("makes no row for a press that saw a revision a missing row cannot have", async () => {
    const userId = newUlid();
    await expect(
      setPublicProfile(
        coreDb(),
        userId,
        { publicProfile: true, seenRevision: 1 },
        noPurge,
      ),
    ).rejects.toThrow(changedMessage());
    expect(await profileOf(userId)).toBeUndefined();
  });

  it("answers a missing row's defaults for a press asking what they already are", async () => {
    expect(
      await setPublicProfile(
        coreDb(),
        newUlid(),
        { publicCloset: false, seenRevision: 3 },
        noPurge,
      ),
    ).toStrictEqual({
      publicProfile: false,
      publicCloset: false,
      defaultAudience: "runners",
      revisions: { publicProfile: 0, publicCloset: 0, defaultAudience: 0 },
    });
  });

  it("refuses a late duplicate of an earlier SHARED default after PRIVATE, SHARED and PRIVATE", async () => {
    const userId = await makeUser({ defaultAudience: "private" });
    await share(userId, "runners");
    const earlierShared = {
      defaultAudience: "runners",
      seenRevision: 0,
    } as const;
    await share(userId, "private");
    await share(userId, "runners");
    await share(userId, "private");

    await expect(saveSharing(coreDb(), userId, earlierShared)).rejects.toThrow(
      changedMessage(),
    );
    expect(await profileOf(userId)).toMatchObject({
      defaultAudience: "private",
      defaultAudienceRevision: 4,
    });
  });

  it("answers each save with the revision it left, and a retry of a landed one with the same", async () => {
    const userId = await makeUser();
    const press = { defaultAudience: "private", seenRevision: 0 } as const;
    expect(await saveSharing(coreDb(), userId, press)).toStrictEqual({
      revision: 1,
    });
    expect(await saveSharing(coreDb(), userId, press)).toStrictEqual({
      revision: 1,
    });
  });

  it("answers the revision it left, not a later save's that lands before the answer", async () => {
    const userId = await makeUser();
    // Read only for a save that wrote nothing.
    const window = beforeNextRead(/^select .*from "user_profiles"/u, () =>
      saveSharing(coreDb(), userId, {
        defaultAudience: "runners",
        seenRevision: 1,
      }),
    );
    expect(
      await saveSharing(coreDb(), userId, {
        defaultAudience: "private",
        seenRevision: 0,
      }),
    ).toStrictEqual({ revision: 1 });
    expect(window.fired()).toBe(false);
  });

  it("refuses a stale PUBLIC default as changed, while the profile is on", async () => {
    const userId = await makeUser();
    await switchProfile(userId, { publicProfile: true });
    await share(userId, "private");

    await expect(
      saveSharing(coreDb(), userId, {
        defaultAudience: "world",
        seenRevision: 0,
      }),
    ).rejects.toThrow(changedMessage());
    expect(await profileOf(userId)).toMatchObject({
      defaultAudience: "private",
    });
  });

  it("refuses a first save over a row whose default has moved since", async () => {
    const userId = await makeUser();
    await share(userId, "private");
    await expect(
      saveSharing(coreDb(), userId, {
        defaultAudience: "world",
        seenRevision: 0,
      }),
    ).rejects.toMatchObject(REFUSED);
    await expect(
      saveSharing(coreDb(), userId, {
        defaultAudience: "runners",
        seenRevision: 0,
      }),
    ).rejects.toThrow(changedMessage());
  });
});

describe("currentSettings reads the switches and the handle", () => {
  it("off, off and no handle for a runner with no row", async () => {
    expect(await currentSettings(coreDb(), newUlid())).toMatchObject({
      publicProfile: false,
      publicCloset: false,
      username: undefined,
    });
  });

  it("as stored", async () => {
    const userId = await makeUser({ username: "maya_runs" });
    await switchProfile(userId, { publicProfile: true });
    await switchProfile(userId, { publicCloset: true });
    expect(await currentSettings(coreDb(), userId)).toMatchObject({
      publicProfile: true,
      publicCloset: true,
      username: "maya_runs",
    });
  });
});

describe("sharingDefaultRule", () => {
  it("takes PUBLIC only with a public profile, and the others either way", () => {
    expect(
      sharingDefaultRule.safeParse({
        defaultAudience: "world",
        publicProfile: true,
      }).success,
    ).toBe(true);
    for (const defaultAudience of ["private", "runners"]) {
      for (const isPublicProfile of [true, false]) {
        expect(
          sharingDefaultRule.safeParse({
            defaultAudience,
            publicProfile: isPublicProfile,
          }).success,
        ).toBe(true);
      }
    }
    const refused = sharingDefaultRule.safeParse({
      defaultAudience: "world",
      publicProfile: false,
    });
    expect(refused.error?.issues).toMatchObject([
      { path: ["defaultAudience"], message: PUBLIC_DEFAULT_NEEDS_PROFILE },
    ]);
  });

  it("says where PUBLIC comes from, in the board's words", () => {
    expect(PUBLIC_DEFAULT_NEEDS_PROFILE).toBe(
      "Public is a choice here once your profile is public.",
    );
  });
});

describe("publicProfileInput", () => {
  it("takes one switch at a time with the revision it saw, and nothing else", () => {
    expect(
      publicProfileInput.parse({ publicProfile: true, seenRevision: 2 }),
    ).toStrictEqual({ publicProfile: true, seenRevision: 2 });
    expect(
      publicProfileInput.parse({ publicCloset: false, seenRevision: 0 }),
    ).toStrictEqual({ publicCloset: false, seenRevision: 0 });
    for (const refused of [
      {},
      { publicProfile: true },
      { publicCloset: false },
      { publicProfile: true, publicCloset: true, seenRevision: 0 },
      { publicProfile: "yes", seenRevision: 0 },
      { publicCloset: true, seenRevision: -1 },
      { publicCloset: true, defaultAudience: "world", seenRevision: 0 },
    ]) {
      expect(publicProfileInput.safeParse(refused).success).toBe(false);
    }
  });
});
