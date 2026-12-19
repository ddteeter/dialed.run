import { describe, expect, it } from "vitest";
import type { z } from "zod";

import {
  garmentSchema,
  runDraftSchema,
  signUpSchemaFor,
  tapListSelectionSchema,
  USERNAME_SHAPE_REFUSAL,
  usernameSchema,
  weatherObservationSchema,
} from "../../src/lib/contracts";
import { INVITE_COPY, inviteCodeField } from "../../src/lib/contracts/access";
import {
  apiSessionViewSchema,
  apiSignedInSchema,
} from "../../src/lib/contracts/api-v1/auth";
import {
  apiProblemSchema,
  problemType,
} from "../../src/lib/contracts/api-v1/problems";
import {
  emailRecipientSchema,
  RECIPIENT_ID_MAX,
} from "../../src/lib/contracts/email";
import {
  VITAL_METRIC_NAMES,
  VITAL_METRICS,
  vitalMetricSchema,
} from "../../src/lib/contracts/vitals";

/**
 * Each schema states its sizes where it is built: the largest value it
 * takes, and the first it refuses. One assertion on each side of every
 * bound, so a bound that moves, or goes, fails here.
 */

/**
The messages of a failed parse, in order.
*/
function refusals(schema: z.ZodType, value: unknown): string[] {
  return (
    schema.safeParse(value).error?.issues.map(({ message }) => message) ?? []
  );
}

function doesTake(schema: z.ZodType, value: unknown): boolean {
  return schema.safeParse(value).success;
}

describe("an invite code, as typed", () => {
  const code = "DIAL-7KQ2-M9XP";

  it("is read through 64 characters of spacing, and refused past it", () => {
    expect(inviteCodeField.parse(code.padEnd(64, " "))).toBe(code);
    expect(refusals(inviteCodeField, code.padEnd(65, " "))).toStrictEqual([
      INVITE_COPY.invalid,
    ]);
  });

  it("is held to the same 64 when sign-up asks for none", () => {
    const signUp = {
      birthDate: "1990-04-12",
      email: "runner@example.com",
      password: "correct horse battery",
    };
    const open = signUpSchemaFor(false);
    expect(doesTake(open, { ...signUp, inviteCode: "a".repeat(64) })).toBe(
      true,
    );
    expect(doesTake(open, { ...signUp, inviteCode: "a".repeat(65) })).toBe(
      false,
    );
  });
});

describe("a handle, as typed", () => {
  it("is read through 64 characters of spacing, and refused past it", () => {
    expect(usernameSchema().parse("@pat_runs".padEnd(64, " "))).toBe(
      "pat_runs",
    );
    expect(
      refusals(usernameSchema(), "@pat_runs".padEnd(65, " ")),
    ).toStrictEqual([USERNAME_SHAPE_REFUSAL.shown]);
  });
});

describe("a garment", () => {
  const shoes = { category: "shoes", name: "Pegasus" };

  it("names its product in 64 characters at most", () => {
    expect(
      doesTake(garmentSchema, { ...shoes, productId: "p".repeat(64) }),
    ).toBe(true);
    expect(
      doesTake(garmentSchema, { ...shoes, productId: "p".repeat(65) }),
    ).toBe(false);
  });

  it("is rated for temperatures from -150 to 150 °C", () => {
    for (const field of ["estTempLowC", "estTempHighC"]) {
      expect(doesTake(garmentSchema, { ...shoes, [field]: -150 })).toBe(true);
      expect(doesTake(garmentSchema, { ...shoes, [field]: 150 })).toBe(true);
      expect(doesTake(garmentSchema, { ...shoes, [field]: -150.5 })).toBe(
        false,
      );
      expect(doesTake(garmentSchema, { ...shoes, [field]: 150.5 })).toBe(false);
    }
  });
});

describe("a tap-list selection", () => {
  const idempotencyKey = "01J0ABCDEFGHJKMNPQRSTVWXYZ";

  it("takes a thousand keys in one press, and no more", () => {
    const keys = Array.from({ length: 1000 }, (_, at) => `key-${String(at)}`);
    expect(doesTake(tapListSelectionSchema, { keys, idempotencyKey })).toBe(
      true,
    );
    expect(
      doesTake(tapListSelectionSchema, {
        keys: [...keys, "one-more"],
        idempotencyKey,
      }),
    ).toBe(false);
  });

  it("takes a key of 64 characters, and none longer", () => {
    expect(
      doesTake(tapListSelectionSchema, {
        keys: ["k".repeat(64)],
        idempotencyKey,
      }),
    ).toBe(true);
    expect(
      doesTake(tapListSelectionSchema, {
        keys: ["k".repeat(65)],
        idempotencyKey,
      }),
    ).toBe(false);
  });
});

describe("a run's draft", () => {
  const draft = {
    startedAt: 1_757_000_000,
    durationS: 1800,
    distanceM: 5000,
    title: "Morning shakeout",
  };
  const year = 366 * 86_400;

  it("takes a year of running, and asks again for more", () => {
    expect(doesTake(runDraftSchema(), { ...draft, durationS: year })).toBe(
      true,
    );
    expect(
      refusals(runDraftSchema(), { ...draft, durationS: year + 1 }),
    ).toStrictEqual(["How many minutes did it take?"]);
  });

  it("takes a hundred thousand kilometres, and asks again for more", () => {
    expect(
      doesTake(runDraftSchema(), { ...draft, distanceM: 100_000_000 }),
    ).toBe(true);
    expect(
      refusals(runDraftSchema(), { ...draft, distanceM: 100_000_000.5 }),
    ).toStrictEqual(["How far did you go?"]);
  });

  it("holds moving time to the year and climb to a thousand kilometres", () => {
    expect(doesTake(runDraftSchema(), { ...draft, movingS: year })).toBe(true);
    expect(doesTake(runDraftSchema(), { ...draft, movingS: year + 1 })).toBe(
      false,
    );
    expect(
      doesTake(runDraftSchema(), { ...draft, elevationGainM: 1_000_000 }),
    ).toBe(true);
    expect(
      doesTake(runDraftSchema(), { ...draft, elevationGainM: 1_000_000.5 }),
    ).toBe(false);
  });
});

describe("an hour's weather", () => {
  const hour = {
    tempC: 4,
    feelsLikeC: 1,
    humidity: 80,
    windKph: 12,
    precipMm: 0,
    condition: "Overcast",
  };

  it("takes each reading at its largest", () => {
    expect(
      doesTake(weatherObservationSchema, {
        tempC: 150,
        feelsLikeC: -150,
        humidity: 100,
        windKph: 1000,
        precipMm: 5000,
        condition: "c".repeat(500),
        timeZone: "America/Argentina/ComodRivadavia",
      }),
    ).toBe(true);
  });

  it.each([
    ["tempC", 150.5],
    ["tempC", -150.5],
    ["feelsLikeC", 150.5],
    ["feelsLikeC", -150.5],
    ["windKph", 1000.5],
    ["precipMm", 5000.5],
    ["condition", "c".repeat(501)],
    ["timeZone", `Etc/${"U".repeat(61)}`],
  ])("refuses %s past its bound", (field, value) => {
    expect(
      doesTake(weatherObservationSchema, { ...hour, [field]: value }),
    ).toBe(false);
  });
});

describe("a speed metric", () => {
  it("takes every metric at its own largest value, with all its parts", () => {
    for (const name of VITAL_METRIC_NAMES) {
      const { max, parts } = VITAL_METRICS[name];
      expect(
        doesTake(vitalMetricSchema, {
          name,
          value: max,
          parts: parts.map(() => max),
        }),
      ).toBe(true);
    }
  });

  it("refuses a value or a list of parts past any metric's", () => {
    expect(doesTake(vitalMetricSchema, { name: "LCP", value: 120_000.5 })).toBe(
      false,
    );
    expect(
      doesTake(vitalMetricSchema, {
        name: "LCP",
        value: 1,
        parts: [1, 1, 1, 1, 1],
      }),
    ).toBe(false);
  });

  it("refuses a part past its own metric's largest, under the longest of any", () => {
    const INP_MAX = VITAL_METRICS.INP.max;
    expect(INP_MAX).toBeLessThan(VITAL_METRICS.LCP.max);
    const parts = [1, 1, INP_MAX + 1];
    expect(
      refusals(vitalMetricSchema, { name: "INP", value: 1, parts }),
    ).toStrictEqual(["parts do not match the metric"]);
  });
});

describe("mail's recipient", () => {
  it("names an account by any id a deploy's configuration could hold, and none longer", () => {
    expect(RECIPIENT_ID_MAX).toBe(5120);
    const longest = "u".repeat(RECIPIENT_ID_MAX);
    expect(doesTake(emailRecipientSchema(), { userId: longest })).toBe(true);
    expect(doesTake(emailRecipientSchema(), { userId: `${longest}u` })).toBe(
      false,
    );
    expect(doesTake(emailRecipientSchema(), { userId: "" })).toBe(false);
  });
});

/**
A session's runner, with the id and address given.
*/
function runner(id: string, email: string) {
  return { id, email, emailConfirmed: true };
}

/**
Sign-in's answer for that runner.
*/
function signedIn(id: string, email: string) {
  return { user: runner(id, email) };
}

/**
`GET /v1/session`'s answer for that runner.
*/
function view(id: string, email: string) {
  return { user: { ...runner(id, email), hasPassword: true } };
}

describe("a session's runner, as the app reads it", () => {
  const longestId = "u".repeat(64);
  const longestEmail = `${"a".repeat(254 - 13)}@example.test`;

  it("takes an id of 64 characters and an address of 254 on sign-in, and none longer", () => {
    expect(longestEmail).toHaveLength(254);
    expect(
      doesTake(apiSignedInSchema(), signedIn(longestId, longestEmail)),
    ).toBe(true);
    expect(
      doesTake(apiSignedInSchema(), signedIn(`${longestId}u`, longestEmail)),
    ).toBe(false);
    expect(
      doesTake(apiSignedInSchema(), signedIn(longestId, `a${longestEmail}`)),
    ).toBe(false);
  });

  it("holds the session's answer to the same sizes", () => {
    expect(
      doesTake(apiSessionViewSchema(), view(longestId, longestEmail)),
    ).toBe(true);
    expect(
      doesTake(apiSessionViewSchema(), view(`${longestId}u`, longestEmail)),
    ).toBe(false);
    expect(
      doesTake(apiSessionViewSchema(), view(longestId, `a${longestEmail}`)),
    ).toBe(false);
  });
});

const problem = () => ({
  type: problemType("NOT_FOUND"),
  title: "Not found",
  status: 404,
  code: "NOT_FOUND",
});

describe("a problem body, as a caller reads it", () => {
  const issue = { path: ["limit"], code: "too_big" };

  it("takes each member at its largest", () => {
    expect(
      doesTake(apiProblemSchema, {
        ...problem(),
        type: `https://api.dialed.run/${"p".repeat(2048 - 23)}`,
        title: "t".repeat(200),
        status: 599,
        detail: "d".repeat(2000),
        issues: Array.from({ length: 100 }, () => ({
          path: Array.from({ length: 32 }, () => "p".repeat(200)),
          code: "c".repeat(200),
        })),
      }),
    ).toBe(true);
    expect(doesTake(apiProblemSchema, { ...problem(), status: 100 })).toBe(
      true,
    );
  });

  it.each([
    ["type", `https://api.dialed.run/${"p".repeat(2048 - 22)}`],
    ["type", "not a link"],
    ["title", "t".repeat(201)],
    ["status", 600],
    ["status", 99],
    ["detail", "d".repeat(2001)],
    ["issues", Array.from({ length: 101 }, () => issue)],
    ["issues", [{ ...issue, code: "c".repeat(201) }]],
    ["issues", [{ ...issue, path: ["p".repeat(201)] }]],
    ["issues", [{ ...issue, path: Array.from({ length: 33 }, () => "p") }]],
  ])("refuses %s past its bound", (member, value) => {
    expect(doesTake(apiProblemSchema, { ...problem(), [member]: value })).toBe(
      false,
    );
  });
});
