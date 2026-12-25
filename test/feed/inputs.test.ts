import { describe, expect, it } from "vitest";

import { entryTagSchema } from "../../src/lib/contracts";
import { newUlid, ROW_ID_MAX } from "../../src/lib/ids";
import { allowedPhotoTypes } from "../../src/lib/photo-constraints";
import { LAST_SECOND } from "../../src/lib/sized";
import { bandRunsInput } from "../../src/modules/feed/entries/band-runs";
import {
  attachKitInput,
  saveBacklogRowInput,
  bandCountsInput,
  bandSignalsInput,
  coordinatesInput,
  entryIdInput,
  judgeBacklogKitInput,
  publicKitInput,
  publicProfileInput,
  handleInput,
  usefulInput,
  feedInput,
  itemBandStatInput,
  searchInput,
  MAX_KIT_ITEMS,
  submitVerdictInput,
  uploadPhotoFields,
  unfollowInput,
  userIdInput,
} from "../../src/modules/feed/inputs";
import { account } from "../auth/app-sessions";

/**
 * The feed's input contracts. They lived in `functions.ts`, which no test
 * can import (R-41), so every bound in them — the kit cap, the caption
 * length, the coordinate range — was unasserted.
 */

describe("attachKitInput", () => {
  it("takes a run and the kit worn on it", () => {
    expect(
      attachKitInput.safeParse({
        idempotencyKey: newUlid(),
        runId: newUlid(),
        itemIds: [newUlid()],
      }).success,
    ).toBe(true);
    expect(
      attachKitInput.safeParse({
        idempotencyKey: newUlid(),
        runId: newUlid(),
        itemIds: [],
      }).success,
    ).toBe(true);
  });

  it("caps the kit at forty pieces", () => {
    // The list reaches an ownership read and an insert. A kit is a handful
    // of pieces; anything near this is a bug or an attack.
    const ids = Array.from({ length: 40 }, () => newUlid());
    expect(
      attachKitInput.safeParse({
        idempotencyKey: newUlid(),
        runId: newUlid(),
        itemIds: ids,
      }).success,
    ).toBe(true);
    const over = attachKitInput.safeParse({
      idempotencyKey: newUlid(),
      runId: newUlid(),
      itemIds: [...ids, newUlid()],
    });
    expect(over.error?.issues.map((issue) => issue.message)).toStrictEqual([
      "Pick 40 pieces or fewer.",
    ]);
  });

  it("needs law 8b's key, and a ULID for it (design 321, #1404)", () => {
    const press = { runId: newUlid(), itemIds: [] };
    expect(attachKitInput.safeParse(press).success).toBe(false);
    expect(
      attachKitInput.safeParse({ ...press, idempotencyKey: "retry-1" }).success,
    ).toBe(false);
    const key = newUlid();
    expect(
      attachKitInput.parse({ ...press, idempotencyKey: key }).idempotencyKey,
    ).toBe(key);
  });

  it("refuses ids that are not ULIDs", () => {
    expect(
      attachKitInput.safeParse({
        idempotencyKey: newUlid(),
        runId: "12",
        itemIds: [],
      }).success,
    ).toBe(false);
    expect(
      attachKitInput.safeParse({
        idempotencyKey: newUlid(),
        runId: newUlid(),
        itemIds: ["nope"],
      }).success,
    ).toBe(false);
  });
});

describe("the coordinate inputs", () => {
  it("takes a real WGS84 pair, and refuses one outside the globe", () => {
    expect(
      coordinatesInput().safeParse({ lat: 44.98, lng: -93.27 }).success,
    ).toBe(true);
    expect(coordinatesInput().safeParse({ lat: 91, lng: 0 }).success).toBe(
      false,
    );
    expect(coordinatesInput().safeParse({ lat: 0, lng: -181 }).success).toBe(
      false,
    );
  });

  it("requires both coordinates where a conditions lookup needs them", () => {
    expect(coordinatesInput().safeParse({ lat: 44.98 }).success).toBe(false);
  });
});

/**
 * A whole verdict submission, built when a test runs, not while the file is
 * collected (#1844).
 */
function submission() {
  return {
    entryId: newUlid(),
    verdict: 0,
    audience: "runners",
    tags: [],
    itemFlags: [],
    seenRevision: 0,
  };
}

describe("submitVerdictInput: the runner's effort (G5)", () => {
  it("takes an effort only when one was tapped", () => {
    expect(submitVerdictInput.parse(submission())).not.toHaveProperty("effort");
    expect(
      submitVerdictInput.parse({ ...submission(), effort: "race" }).effort,
    ).toBe("race");
  });

  it("refuses an effort that is not one of the four", () => {
    expect(
      submitVerdictInput.safeParse({ ...submission(), effort: "tempo" })
        .success,
    ).toBe(false);
  });
});

describe("submitVerdictInput", () => {
  it("needs the revision A3 loaded: a whole number, zero or more (design 321)", () => {
    expect(
      submitVerdictInput.safeParse({ ...submission(), seenRevision: undefined })
        .success,
    ).toBe(false);
    expect(
      submitVerdictInput.parse({ ...submission(), seenRevision: 3 }),
    ).toMatchObject({ seenRevision: 3 });
    expect(
      submitVerdictInput.safeParse({ ...submission(), seenRevision: -1 })
        .success,
    ).toBe(false);
    expect(
      submitVerdictInput.safeParse({ ...submission(), seenRevision: 1.5 })
        .success,
    ).toBe(false);
  });

  it("takes the whole submission", () => {
    expect(submitVerdictInput.safeParse(submission()).success).toBe(true);
    expect(
      submitVerdictInput.safeParse({ ...submission(), audience: "private" })
        .success,
    ).toBe(true);
  });

  it("refuses groups, which are storable but not yet writable (D-109)", () => {
    expect(
      submitVerdictInput.safeParse({ ...submission(), audience: "groups" })
        .success,
    ).toBe(false);
  });

  it("refuses the old boolean in place of an audience", () => {
    // A tab still holding the previous bundle posts `isPublic`; it is
    // refused with a form error rather than guessed at (design 131).
    expect(
      submitVerdictInput.safeParse({
        entryId: submission().entryId,
        verdict: submission().verdict,
        isPublic: true,
        tags: [],
        itemFlags: [],
      }).success,
    ).toBe(false);
  });

  it("holds the verdict to the −2..+2 scale", () => {
    expect(
      submitVerdictInput.safeParse({ ...submission(), verdict: -2 }).success,
    ).toBe(true);
    expect(
      submitVerdictInput.safeParse({ ...submission(), verdict: 3 }).success,
    ).toBe(false);
  });

  it("no longer takes a caption: cut for v1 (D-167)", () => {
    // Stripped, so it can never reach the write.
    const parsed = submitVerdictInput.parse({
      ...submission(),
      caption: "Windy",
    });
    expect(parsed).not.toHaveProperty("caption");
  });

  it("caps the tags at the number of tags there are", () => {
    // Derived from the enum rather than a number written here: a request
    // naming more tags than exist is a repeat or a bug either way.
    const every = [...entryTagSchema.options];
    expect(
      submitVerdictInput.safeParse({ ...submission(), tags: every }).success,
    ).toBe(true);
    expect(
      submitVerdictInput.safeParse({
        ...submission(),
        tags: [...every, every[0]],
      }).success,
    ).toBe(false);
  });

  it("refuses a tag it has never heard of", () => {
    expect(
      submitVerdictInput.safeParse({ ...submission(), tags: ["too_cold"] })
        .success,
    ).toBe(false);
  });

  it("takes a per-item flag, and drops a note sent beside it (D-160)", () => {
    const itemId = newUlid();
    const parsed = submitVerdictInput.parse({
      ...submission(),
      itemFlags: [{ itemId, flag: "too_much", note: "a".repeat(281) }],
    });
    expect(parsed.itemFlags).toStrictEqual([{ itemId, flag: "too_much" }]);
  });

  it("refuses a flag that is not one of the two", () => {
    expect(
      submitVerdictInput.safeParse({
        ...submission(),
        itemFlags: [{ itemId: newUlid(), flag: "meh" }],
      }).success,
    ).toBe(false);
  });
});

describe("the id inputs", () => {
  it("take the id sign-up gives a runner, which is no ULID (#2144)", async () => {
    const { userId } = await account();
    // `followAction` and `runnerHandleQuery` read the first, `unfollowAction`
    // the second.
    expect(userIdInput.parse({ userId })).toStrictEqual({ userId });
    const shown = { userId, followedAt: 1_755_000_000 };
    expect(unfollowInput.parse(shown)).toStrictEqual(shown);
  });

  it("bound a runner's id, and need a ULID for an entry's", () => {
    expect(entryIdInput.safeParse({ entryId: newUlid() }).success).toBe(true);
    expect(entryIdInput.safeParse({ entryId: "12" }).success).toBe(false);
    expect(userIdInput.safeParse({ userId: newUlid() }).success).toBe(true);
    expect(userIdInput.safeParse({ userId: "" }).success).toBe(false);
    expect(
      userIdInput.safeParse({ userId: "a".repeat(ROW_ID_MAX + 1) }).success,
    ).toBe(false);
  });
});

describe("unfollowInput", () => {
  it("needs the follow the page showed, by its time (#1831)", () => {
    const userId = newUlid();
    const shown = { userId, followedAt: 1_755_000_000 };
    expect(unfollowInput.parse(shown)).toStrictEqual(shown);
    expect(unfollowInput.safeParse({ userId }).success).toBe(false);
    expect(unfollowInput.safeParse({ userId, followedAt: -1 }).success).toBe(
      false,
    );
  });
});

describe("usefulInput", () => {
  it("carries the state the viewer wants, and needs it", () => {
    const entryId = newUlid();
    expect(usefulInput.parse({ entryId, useful: false })).toStrictEqual({
      entryId,
      useful: false,
    });
    expect(usefulInput.safeParse({ entryId }).success).toBe(false);
    expect(usefulInput.safeParse({ entryId: "12", useful: true }).success).toBe(
      false,
    );
  });
});

describe("the band inputs", () => {
  it("take a floor, and an entry to leave out of its own comparison", () => {
    expect(bandCountsInput.safeParse({ bandFloorC: -5 }).success).toBe(true);
    expect(
      bandCountsInput.safeParse({ bandFloorC: 0, excludeEntryId: newUlid() })
        .success,
    ).toBe(true);
    expect(bandCountsInput.safeParse({}).success).toBe(false);
  });

  it("need the entry whose kit the chips are for, and its band", () => {
    expect(
      bandSignalsInput.safeParse({ bandFloorC: 5, entryId: newUlid() }).success,
    ).toBe(true);
    expect(bandSignalsInput.safeParse({ bandFloorC: 5 }).success).toBe(false);
    expect(bandSignalsInput.safeParse({ entryId: newUlid() }).success).toBe(
      false,
    );
    expect(
      bandSignalsInput.safeParse({ bandFloorC: 5, entryId: "not-a-ulid" })
        .success,
    ).toBe(false);
  });

  it.each([
    [
      "the counts",
      (bandFloorC: number) => bandCountsInput.safeParse({ bandFloorC }).success,
    ],
    [
      "the chips",
      (bandFloorC: number) =>
        bandSignalsInput.safeParse({ bandFloorC, entryId: newUlid() }).success,
    ],
    [
      "an item's stat",
      (bandFloorC: number) =>
        itemBandStatInput.safeParse({ bandFloorC, itemId: newUlid() }).success,
    ],
    [
      "the runs in a band",
      (bandFloorC: number) => bandRunsInput.safeParse({ bandFloorC }).success,
    ],
  ])("%s take a floor from -150 to 150, and none past either", (_of, takes) => {
    expect([-150, 150].map((floor) => takes(floor))).toEqual([true, true]);
    expect([-150.5, 150.5, Infinity].map((floor) => takes(floor))).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("need the item the stat is about", () => {
    expect(
      itemBandStatInput.safeParse({ itemId: newUlid(), bandFloorC: 0 }).success,
    ).toBe(true);
    expect(itemBandStatInput.safeParse({ bandFloorC: 0 }).success).toBe(false);
  });
});

describe("feedInput", () => {
  it("takes a first page with no cursor", () => {
    expect(feedInput.safeParse({}).success).toBe(true);
  });

  it("takes a cursor of a whole-second timestamp and an id", () => {
    expect(
      feedInput.safeParse({ cursor: { createdAt: 1_768_485_600, id: "abc" } })
        .success,
    ).toBe(true);
    // Fractional seconds are not a timestamp this app writes.
    expect(
      feedInput.safeParse({ cursor: { createdAt: 1.5, id: "abc" } }).success,
    ).toBe(false);
    expect(feedInput.safeParse({ cursor: { createdAt: 1 } }).success).toBe(
      false,
    );
  });

  it("takes a cursor up to the last second a date holds, and none after", () => {
    expect(
      feedInput.safeParse({ cursor: { createdAt: LAST_SECOND, id: "abc" } })
        .success,
    ).toBe(true);
    expect(
      feedInput.safeParse({ cursor: { createdAt: LAST_SECOND + 1, id: "abc" } })
        .success,
    ).toBe(false);
  });
});

describe("searchInput", () => {
  it("takes a prefix and bounds it", () => {
    expect(searchInput.safeParse({ prefix: "" }).success).toBe(true);
    expect(searchInput.safeParse({ prefix: "a".repeat(60) }).success).toBe(
      true,
    );
    expect(searchInput.safeParse({ prefix: "a".repeat(61) }).success).toBe(
      false,
    );
  });
});

describe("handleInput", () => {
  it("takes the URL segment as the handle to look up", () => {
    expect(handleInput.parse({ handle: "maya" })).toStrictEqual({
      handle: "maya",
    });
  });

  it("shares its bound with the search prefix, sixty characters", () => {
    expect(handleInput.safeParse({ handle: "a".repeat(60) }).success).toBe(
      true,
    );
    expect(handleInput.safeParse({ handle: "a".repeat(61) }).success).toBe(
      false,
    );
  });

  it("refuses a non-string handle, and needs one at all", () => {
    expect(handleInput.safeParse({ handle: 12 }).success).toBe(false);
    expect(handleInput.safeParse({}).success).toBe(false);
  });
});

describe("uploadPhotoFields", () => {
  it("takes each photo type the app accepts, and nothing else", () => {
    // Derived from `lib/photo-constraints` rather than listed again — the
    // feed had its own copy of this list before.
    for (const contentType of allowedPhotoTypes) {
      expect(
        uploadPhotoFields.safeParse({
          entryId: newUlid(),
          contentType,
          idempotencyKey: newUlid(),
        }).success,
        contentType,
      ).toBe(true);
    }
    expect(
      uploadPhotoFields.safeParse({
        entryId: newUlid(),
        contentType: "image/gif",
        idempotencyKey: newUlid(),
      }).success,
    ).toBe(false);
  });

  it("needs an idempotency key, and needs it to be a ULID", () => {
    // Required since design 321 (#1404): its row outlives the photo.
    expect(
      uploadPhotoFields.safeParse({
        entryId: newUlid(),
        contentType: "image/jpeg",
      }).success,
    ).toBe(false);
    expect(
      uploadPhotoFields.safeParse({
        entryId: newUlid(),
        contentType: "image/jpeg",
        idempotencyKey: newUlid(),
      }).success,
    ).toBe(true);
    expect(
      uploadPhotoFields.safeParse({
        entryId: newUlid(),
        contentType: "image/jpeg",
        idempotencyKey: "retry-1",
      }).success,
    ).toBe(false);
  });
});

describe("saveBacklogRowInput", () => {
  it("takes a run, a kit and a verdict — and nothing else", () => {
    // DS2's row is A3's three inputs laid flat, so its schema is those
    // two screens' own fields rather than a third list. A parsed row that
    // came back empty would send `attachKit` a kit for no run at all.
    const idempotencyKey = newUlid();
    const parsed = saveBacklogRowInput.safeParse({
      runId: newUlid(),
      itemIds: [newUlid()],
      verdict: -1,
      idempotencyKey,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.verdict).toBe(-1);
    expect(parsed.success && parsed.data.idempotencyKey).toBe(idempotencyKey);
  });

  it("needs the row's own key (design 321)", () => {
    expect(
      saveBacklogRowInput.safeParse({
        runId: newUlid(),
        itemIds: [],
        verdict: 0,
      }).success,
    ).toBe(false);
  });

  it("rejects a verdict off the scale, because it reads the scale", () => {
    // `verdict` is `submitVerdictInput.shape.verdict`, not a copy — so the
    // table cannot drift from the sheet. −3 is off the −2..+2 end.
    expect(
      saveBacklogRowInput.safeParse({
        runId: newUlid(),
        itemIds: [],
        verdict: -3,
        idempotencyKey: newUlid(),
      }).success,
    ).toBe(false);
  });

  it("rejects a run id that is not a ULID", () => {
    expect(
      saveBacklogRowInput.safeParse({
        runId: "the-monday-one",
        itemIds: [],
        verdict: 0,
        idempotencyKey: newUlid(),
      }).success,
    ).toBe(false);
  });
});

/**
A backlog kit's verdict, built when a test runs.
*/
function backlogVerdict() {
  return { entryId: newUlid(), verdict: 1, seenRevision: 2 };
}

describe("judgeBacklogKitInput (design 321, #1404)", () => {
  it("takes the entry, the verdict and the revision the row loaded", () => {
    const input = backlogVerdict();
    expect(judgeBacklogKitInput.parse(input)).toStrictEqual(input);
  });

  it("needs each of the three", () => {
    const noEntry = { ...backlogVerdict(), entryId: undefined };
    const noVerdict = { ...backlogVerdict(), verdict: undefined };
    const noRevision = { ...backlogVerdict(), seenRevision: undefined };
    expect(judgeBacklogKitInput.safeParse(noEntry).success).toBe(false);
    expect(judgeBacklogKitInput.safeParse(noVerdict).success).toBe(false);
    expect(judgeBacklogKitInput.safeParse(noRevision).success).toBe(false);
  });

  it("reads the scale, the id and the revision from the sheet's own fields", () => {
    expect(
      judgeBacklogKitInput.safeParse({ ...backlogVerdict(), verdict: 3 })
        .success,
    ).toBe(false);
    expect(
      judgeBacklogKitInput.safeParse({ ...backlogVerdict(), entryId: "12" })
        .success,
    ).toBe(false);
    expect(
      judgeBacklogKitInput.safeParse({ ...backlogVerdict(), seenRevision: -1 })
        .success,
    ).toBe(false);
  });
});

describe("publicKitInput", () => {
  it("takes any path segment, since one that is not an id is a kit that never existed", () => {
    const id = newUlid();
    expect(publicKitInput.parse({ entryId: id })).toStrictEqual({
      entryId: id,
    });
    expect(publicKitInput.parse({ entryId: "not-an-id" })).toStrictEqual({
      entryId: "not-an-id",
    });
  });

  it("reads a segment too long to be an id, or none, as no id rather than an error", () => {
    expect(publicKitInput.parse({ entryId: "x".repeat(201) })).toStrictEqual({
      entryId: "",
    });
    expect(publicKitInput.parse({ entryId: "x".repeat(200) })).toStrictEqual({
      entryId: "x".repeat(200),
    });
    expect(publicKitInput.parse({})).toStrictEqual({ entryId: "" });
  });
});

describe("publicProfileInput", () => {
  it("takes any segment and whether to list every kit", () => {
    expect(
      publicProfileInput.parse({ handle: "maya_runs", all: true }),
    ).toStrictEqual({ handle: "maya_runs", all: true });
    expect(publicProfileInput.parse({ handle: "Not A Handle!" })).toStrictEqual(
      { handle: "Not A Handle!" },
    );
  });

  it("reads a segment too long to be a handle, or none, as no handle, and a stray all as none", () => {
    expect(
      publicProfileInput.parse({ handle: "x".repeat(61), all: "yes" }),
    ).toStrictEqual({ handle: "", all: undefined });
    expect(publicProfileInput.parse({ handle: "x".repeat(60) })).toStrictEqual({
      handle: "x".repeat(60),
    });
    expect(publicProfileInput.parse({})).toStrictEqual({ handle: "" });
  });
});

/**
A verdict naming these item flags, parsed.
*/
function verdict(itemFlags: unknown[]) {
  return submitVerdictInput.safeParse({
    entryId: newUlid(),
    verdict: 0,
    audience: "private",
    tags: [],
    itemFlags,
    seenRevision: 0,
  });
}

function isCursorAccepted(id: string): boolean {
  return feedInput.safeParse({ cursor: { createdAt: 1, id } }).success;
}

describe("the bounds on a verdict and a page cursor (SA-M17)", () => {
  it("takes as many item flags as a kit holds, and refuses one more", () => {
    const flag = { itemId: newUlid(), flag: "too_much" };
    expect(MAX_KIT_ITEMS).toBe(40);
    expect(
      verdict(Array.from({ length: MAX_KIT_ITEMS }, () => flag)).success,
    ).toBe(true);
    expect(
      verdict(Array.from({ length: MAX_KIT_ITEMS + 1 }, () => flag)).success,
    ).toBe(false);
  });

  it("holds a kit's picker to the same cap", () => {
    const ids = (n: number) => Array.from({ length: n }, () => newUlid());
    expect(
      attachKitInput.safeParse({
        idempotencyKey: newUlid(),
        runId: newUlid(),
        itemIds: ids(MAX_KIT_ITEMS),
      }).success,
    ).toBe(true);
    expect(
      attachKitInput.safeParse({
        idempotencyKey: newUlid(),
        runId: newUlid(),
        itemIds: ids(MAX_KIT_ITEMS + 1),
      }).success,
    ).toBe(false);
  });

  it("bounds a cursor's id", () => {
    expect(isCursorAccepted("x".repeat(64))).toBe(true);
    expect(isCursorAccepted("x".repeat(65))).toBe(false);
    expect(isCursorAccepted("")).toBe(false);
  });
});
