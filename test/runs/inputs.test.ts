import { afterEach, describe, expect, it, vi } from "vitest";

import { newUlid } from "../../src/lib/ids";
import {
  ImportUploadError,
  MAX_IMPORT_BYTES,
} from "../../src/modules/runs/imports/imports";
import {
  newRunSearch,
  conditionsBandInput,
  garminImportInput,
  disconnectStravaInput,
  importIdInput,
  importUploadFrom,
  MAX_START_AHEAD_SECONDS,
  manualRunInput,
  retimeRunInput,
  runIdInput,
  runListDeps,
  runListInput,
  runListSearch,
  stravaCallbackInput,
  stravaCallbackSearch,
} from "../../src/modules/runs/inputs";

/**
 * The trust boundaries `functions.ts` sits behind (R-41).
 *
 * They used to be declared inline in the server-function file, which
 * cannot be imported by a test — so the rules about what the outside world
 * may send were the one part of the module nothing could check.
 */

const draft = {
  startedAt: 1_755_000_000,
  durationS: 1800,
  distanceM: 5000,
  indoor: true,
  title: "Evening run",
};

describe("newRunSearch (Round 55 · 183)", () => {
  it("keeps a calendar day", () => {
    expect(newRunSearch.parse({ date: "2026-11-12" })).toStrictEqual({
      date: "2026-11-12",
    });
    expect(newRunSearch.parse({})).toStrictEqual({});
  });

  it("drops anything that is not a day", () => {
    expect(newRunSearch.parse({ date: "2026-11-12T07:30" })).toStrictEqual({});
    expect(newRunSearch.parse({ date: "Thursday" })).toStrictEqual({});
    expect(newRunSearch.parse("nonsense")).toStrictEqual({});
  });
});

describe("manualRunInput", () => {
  it("takes a run draft with its idempotency key, and refuses one without (#1409)", () => {
    const key = newUlid();
    expect(
      manualRunInput().parse({ ...draft, idempotencyKey: key }),
    ).toMatchObject({
      idempotencyKey: key,
    });
    expect(manualRunInput().safeParse(draft).success).toBe(false);
  });

  it("refuses a key that is not a ULID", () => {
    // Law 8b: the key is the UNIQUE index's other half, so a client that
    // invents its own format must not be able to widen it.
    expect(() =>
      manualRunInput().parse({ ...draft, idempotencyKey: "not-a-ulid" }),
    ).toThrow();
  });

  it("still enforces the run contract underneath", () => {
    expect(() => manualRunInput().parse({ ...draft, durationS: 0 })).toThrow();
  });

  it("drops moving time and a climb, which only a file can say (D-111)", () => {
    const parsed = manualRunInput().parse({
      ...draft,
      idempotencyKey: newUlid(),
      movingS: 1700,
      elevationGainM: 42,
    });
    expect(parsed).not.toHaveProperty("movingS");
    expect(parsed).not.toHaveProperty("elevationGainM");
  });
});

describe("the id inputs", () => {
  it("take a non-empty id and refuse an empty one", () => {
    expect(importIdInput.parse({ importId: "abc" })).toStrictEqual({
      importId: "abc",
    });
    expect(runIdInput.parse({ runId: "abc" })).toStrictEqual({ runId: "abc" });
    expect(() => importIdInput.parse({ importId: "" })).toThrow();
    expect(() => runIdInput.parse({ runId: "" })).toThrow();
    expect(() => runIdInput.parse({})).toThrow();
  });
});

describe("conditionsBandInput", () => {
  it("takes one of the bands R2b offers, at either end", () => {
    const runId = newUlid();
    expect(
      conditionsBandInput.parse({ runId, bandFloorC: -20, sky: "dry" }),
    ).toStrictEqual({
      runId,
      bandFloorC: -20,
      sky: "dry",
    });
    expect(
      conditionsBandInput.parse({ runId, bandFloorC: 35, sky: "snow" })
        .bandFloorC,
    ).toBe(35);
  });

  it("refuses a number R2b never offered — a typed one, or one off the list", () => {
    const runId = newUlid();
    for (const bandFloorC of [12, -25, 40, 12.5]) {
      const result = conditionsBandInput.safeParse({
        runId,
        bandFloorC,
        sky: "rain",
      });
      expect(result.success, String(bandFloorC)).toBe(false);
      expect(result.error?.issues[0]?.message).toBe("Pick one of the ranges.");
    }
    expect(
      conditionsBandInput.safeParse({
        runId: "01RUN",
        bandFloorC: 10,
        sky: "rain",
      }).success,
    ).toBe(false);
  });

  it("requires one of the four skies (round 26, item 2)", () => {
    const runId = newUlid();
    expect(
      conditionsBandInput.safeParse({ runId, bandFloorC: 10 }).success,
    ).toBe(false);
    expect(
      conditionsBandInput.safeParse({ runId, bandFloorC: 10, sky: "fog" })
        .success,
    ).toBe(false);
  });
});

describe("a typed start is not in the future (SA-M31)", () => {
  const NOW = 1_800_000_000;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function startIssues(
    schema:
      ReturnType<typeof manualRunInput> | ReturnType<typeof retimeRunInput>,
    startedAt: number,
  ) {
    vi.spyOn(Date, "now").mockReturnValue(NOW * 1000);
    const result = schema.safeParse({ ...draft, runId: newUlid(), startedAt });
    return result.success
      ? []
      : result.error.issues
          .filter((issue) => issue.path[0] === "startedAt")
          .map((issue) => issue.message);
  }

  it("takes a start up to a day past the clock, and refuses one after", () => {
    for (const schema of [manualRunInput(), retimeRunInput()]) {
      expect(startIssues(schema, NOW)).toStrictEqual([]);
      expect(startIssues(schema, NOW + MAX_START_AHEAD_SECONDS)).toStrictEqual(
        [],
      );
      expect(
        startIssues(schema, NOW + MAX_START_AHEAD_SECONDS + 1),
      ).toStrictEqual(["Pick a start that isn't in the future."]);
    }
  });

  it("allows a day", () => {
    expect(MAX_START_AHEAD_SECONDS).toBe(86_400);
  });
});

describe("retimeRunInput: no zone", () => {
  it("drops a zone an older card still sends", () => {
    const runId = newUlid();
    expect(
      retimeRunInput().parse({
        runId,
        startedAt: 1,
        shownStartedAt: 2,
        timeZone: "Pacific/Kiritimati",
      }),
    ).toStrictEqual({ runId, startedAt: 1, shownStartedAt: 2 });
  });
});

describe("retimeRunInput", () => {
  it("takes the new start itself, in whole seconds, never a shift", () => {
    const shown = { runId: newUlid(), shownStartedAt: 1_755_000_600 };
    expect(
      retimeRunInput().parse({ ...shown, startedAt: 1_755_000_000 }).startedAt,
    ).toBe(1_755_000_000);
    // A run's start, as runDraftSchema takes it: positive.
    expect(retimeRunInput().parse({ ...shown, startedAt: 1 }).startedAt).toBe(
      1,
    );
    for (const refused of [
      { startedAt: 0 },
      { startedAt: 1.5 },
      { shiftS: 600 },
    ]) {
      expect(retimeRunInput().safeParse({ ...shown, ...refused }).success).toBe(
        false,
      );
    }
  });

  it("needs the start the card showed (#1832)", () => {
    expect(
      retimeRunInput().safeParse({ runId: newUlid(), startedAt: 1 }).success,
    ).toBe(false);
  });
});

describe("stravaCallbackSearch", () => {
  it("takes the three params Strava can send back", () => {
    expect(
      stravaCallbackSearch.parse({ code: "c", state: "s", error: "e" }),
    ).toStrictEqual({ code: "c", state: "s", error: "e" });
  });

  it("takes an empty param, and so does the POST input (#2248)", () => {
    // `validateSearch` runs before anything else and throws if it refuses,
    // so a redirect carrying `?code=` with nothing after it would blow up
    // the route rather than reach `stravaCallbackOutcome`, whose whole job
    // is to answer "no" politely. The input that follows it takes one too,
    // or the loader would throw instead.
    expect(stravaCallbackSearch.parse({ code: "" })).toStrictEqual({
      code: "",
    });
    const empty = { code: "", state: "" };
    expect(stravaCallbackInput.parse(empty)).toStrictEqual(empty);
  });

  it("takes a callback with nothing on it at all", () => {
    expect(stravaCallbackSearch.parse({})).toStrictEqual({});
  });

  it("still refuses a param of the wrong type", () => {
    expect(() => stravaCallbackSearch.parse({ code: 7 })).toThrow();
  });
});

describe("stravaCallbackInput", () => {
  it("takes a callback with everything, and one with nothing", () => {
    expect(stravaCallbackInput.parse({ code: "c", state: "s" })).toStrictEqual({
      code: "c",
      state: "s",
    });
    // Strava sends `error=access_denied` with no code or state when the
    // user declines, so every field has to be optional.
    expect(stravaCallbackInput.parse({ error: "access_denied" })).toStrictEqual(
      {
        error: "access_denied",
      },
    );
    expect(stravaCallbackInput.parse({})).toStrictEqual({});
  });

  it("refuses a value longer than any of Strava's", () => {
    for (const field of ["code", "state", "error"]) {
      expect(() =>
        stravaCallbackInput.parse({ [field]: "a".repeat(10_000) }),
      ).toThrow();
    }
  });
});

/**
An upload's form: the file under `field`, and the press's key.
*/
function upload(
  file?: File | string,
  field = "file",
  key: string = newUlid(),
): FormData {
  const form = new FormData();
  if (file !== undefined) form.append(field, file);
  form.append("idempotencyKey", key);
  return form;
}

function fileOfSize(bytes: number): File {
  return new File([new Uint8Array(bytes)], "run.gpx");
}

describe("importUploadFrom", () => {
  it("pulls the file out of a multipart body", () => {
    const file = fileOfSize(10);
    expect(importUploadFrom(upload(file)).file).toBe(file);
  });

  it("refuses a body that is not multipart at all", () => {
    expect(() => importUploadFrom({ file: "run.gpx" })).toThrow(
      ImportUploadError,
    );
    expect(() => importUploadFrom(undefined)).toThrow(
      /Expected multipart form data/,
    );
  });

  it("refuses a form with no file on it", () => {
    expect(() => importUploadFrom(upload())).toThrow(/No file was attached/);
    // A text field named `file` is not a file.
    expect(() => importUploadFrom(upload("run.gpx"))).toThrow(
      /No file was attached/,
    );
    // Neither is a file under some other name.
    const underAnotherName = upload(fileOfSize(10), "run");
    expect(() => importUploadFrom(underAnotherName)).toThrow(
      /No file was attached/,
    );
  });

  it("takes a file of exactly the cap and refuses one byte more", () => {
    // `>`, not `>=`, and checked before the bytes are read — an oversized
    // upload is refused without being allocated.
    const atTheCap = upload(fileOfSize(MAX_IMPORT_BYTES));
    const overIt = upload(fileOfSize(MAX_IMPORT_BYTES + 1));

    expect(importUploadFrom(atTheCap).file.size).toBe(MAX_IMPORT_BYTES);
    expect(() => importUploadFrom(overIt)).toThrow(/larger than 25 MB/);
  });

  it("carries the key a retry of the same upload is sent under", () => {
    const key = newUlid();
    const form = upload(fileOfSize(10), "file", key);

    expect(importUploadFrom(form).idempotencyKey).toBe(key);
  });

  it("refuses an upload with no key (#1409), or one that is not a ULID", () => {
    const keyless = new FormData();
    keyless.append("file", fileOfSize(10));
    expect(() => importUploadFrom(keyless)).toThrow();
    const form = upload(fileOfSize(10), "file", "not-a-key");
    expect(() => importUploadFrom(form)).toThrow();
  });
});

describe("garminImportInput", () => {
  it("takes a Garmin activity id and the tap's key", () => {
    const key = newUlid();
    expect(
      garminImportInput.parse({
        activityId: "20123456789",
        idempotencyKey: key,
      }),
    ).toEqual({ activityId: "20123456789", idempotencyKey: key });
  });

  it.each(["", "12a", "1/../2", "1".repeat(21)])(
    "refuses %j, which would not be an id in a URL path",
    (activityId) => {
      expect(
        garminImportInput.safeParse({ activityId, idempotencyKey: newUlid() })
          .success,
      ).toBe(false);
    },
  );

  it("takes the longest id there is", () => {
    expect(
      garminImportInput.safeParse({
        activityId: "9".repeat(20),
        idempotencyKey: newUlid(),
      }).success,
    ).toBe(true);
  });

  it("needs the key", () => {
    expect(garminImportInput.safeParse({ activityId: "1" }).success).toBe(
      false,
    );
  });
});

describe("the runs list's show (R58·299)", () => {
  it("reads show from the URL, fifty at a time up to a thousand", () => {
    expect(runListSearch.parse({ show: "100" })).toEqual({ show: 100 });
    expect(runListSearch.parse({ show: "50" })).toEqual({ show: 50 });
    expect(runListSearch.parse({ show: "1000" })).toEqual({ show: 1000 });
  });

  it("reads anything else as the first fifty", () => {
    for (const show of ["49", "1001", "75.5", "many"]) {
      expect(runListSearch.parse({ show })).toEqual({ show: undefined });
    }
    expect(runListSearch.parse({})).toEqual({ show: undefined });
  });

  it("asks the loader for fifty unless the URL says more", () => {
    expect(runListDeps({ show: undefined })).toStrictEqual({ show: 50 });
    expect(runListDeps({ show: 150 })).toStrictEqual({ show: 150 });
  });

  it("lets the read ask for fifty to a thousand, whole", () => {
    expect(runListInput.parse({ show: 50 })).toEqual({ show: 50 });
    expect(runListInput.parse({ show: 1000 })).toEqual({ show: 1000 });
    for (const show of [49, 1001, 50.5]) {
      expect(() => runListInput.parse({ show })).toThrow(/show/u);
    }
  });
});

describe("the bounds on ids and Strava's callback (SA-M17)", () => {
  it("bounds a run's and an import's id", () => {
    expect(runIdInput.safeParse({ runId: "x".repeat(64) }).success).toBe(true);
    expect(runIdInput.safeParse({ runId: "x".repeat(65) }).success).toBe(false);
    expect(importIdInput.safeParse({ importId: "x".repeat(64) }).success).toBe(
      true,
    );
    expect(importIdInput.safeParse({ importId: "x".repeat(65) }).success).toBe(
      false,
    );
  });

  it("bounds each callback value at 1024 characters", () => {
    for (const key of ["code", "state", "error"]) {
      expect(
        stravaCallbackInput.safeParse({ [key]: "x".repeat(1024) }).success,
      ).toBe(true);
      expect(
        stravaCallbackInput.safeParse({ [key]: "x".repeat(1025) }).success,
      ).toBe(false);
    }
  });

  it("holds the callback's search params to the same length", () => {
    for (const key of ["code", "state", "error"]) {
      expect(
        stravaCallbackSearch.safeParse({ [key]: "x".repeat(1024) }).success,
      ).toBe(true);
      expect(
        stravaCallbackSearch.safeParse({ [key]: "x".repeat(1025) }).success,
      ).toBe(false);
    }
  });

  it("holds a band to a temperature before asking which band it is", () => {
    const runId = newUlid();
    for (const bandFloorC of [151, -151, Number.MAX_VALUE]) {
      const result = conditionsBandInput.safeParse({
        runId,
        bandFloorC,
        sky: "dry",
      });
      expect(result.success, String(bandFloorC)).toBe(false);
    }
  });
});

describe("disconnectStravaInput (#1408)", () => {
  it("takes the time the connection shown was made, or none for one made before it was kept", () => {
    expect(
      disconnectStravaInput.parse({ connectedAt: 1_700_000_000 }),
    ).toStrictEqual({ connectedAt: 1_700_000_000 });
    const none: unknown = JSON.parse('{"connectedAt":null}');
    expect(disconnectStravaInput.parse(none)).toStrictEqual(none);
  });

  it("refuses a Disconnect that names no connection", () => {
    for (const data of [{}, { connectedAt: -1 }, { connectedAt: 1.5 }]) {
      expect(disconnectStravaInput.safeParse(data).success).toBe(false);
    }
  });
});
