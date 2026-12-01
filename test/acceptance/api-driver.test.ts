import { describe, expect, it } from "vitest";
import { z } from "zod";

import { cohortRunnersOf } from "../../acceptance/drivers/api/call";
import { refusalOf } from "../../acceptance/drivers/api/refusals";
import { verdictOf } from "../../acceptance/drivers/api/verdicts";
import { PRECIP_MM, readingOf } from "../../acceptance/drivers/api/world";
import { weatherObservationSchema } from "../../src/lib/contracts";
import { precipClassOf } from "../../src/lib/contracts/temperature";
import { ForbiddenError, NotFoundError } from "../../src/lib/errors";
import type { CallResult, ScoredPiece } from "../../src/modules/call/contract";

describe("the API driver's reading of a refusal", () => {
  it("reads a schema's refusal as invalid, at the field it names", () => {
    const parsed = z
      .object({ garment: z.object({ name: z.string().min(1) }) })
      .safeParse({ garment: { name: "" } });

    expect(parsed.success).toBe(false);
    expect(refusalOf(parsed.error)).toStrictEqual({
      ok: false,
      reason: "invalid",
      field: "name",
    });
  });

  it("reads a row the runner does not own as not found", () => {
    expect(refusalOf(new NotFoundError("piece"))).toStrictEqual({
      ok: false,
      reason: "not-found",
    });
  });

  it("reads a forbidden act as forbidden", () => {
    expect(refusalOf(new ForbiddenError("not yours"))).toStrictEqual({
      ok: false,
      reason: "forbidden",
    });
  });

  it("reads anything else as no refusal, so it fails the spec as itself", () => {
    expect(refusalOf(new Error("the database is gone"))).toBeUndefined();
  });
});

describe("the API driver's reading of a stored verdict", () => {
  it("is the verdict on the scale", () => {
    expect([-2, -1, 0, 1, 2].map((value) => verdictOf(value))).toStrictEqual([
      -2, -1, 0, 1, 2,
    ]);
  });

  it("is none for no verdict or one off the scale", () => {
    expect([undefined, 3, 0.5].map((value) => verdictOf(value))).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("the API driver's held weather", () => {
  it("rains in each condition class an amount the product reads as that class", () => {
    expect({
      dry: precipClassOf(PRECIP_MM.dry),
      damp: precipClassOf(PRECIP_MM.damp),
      wet: precipClassOf(PRECIP_MM.wet),
    }).toStrictEqual({ dry: "dry", damp: "damp", wet: "wet" });
  });

  it("is a reading the product accepts, at the feel held", () => {
    const reading = readingOf({ feelsLikeC: 12, precip: "damp" });

    expect(weatherObservationSchema.parse(reading)).toStrictEqual(reading);
    expect(reading).toMatchObject({ feelsLikeC: 12, precipMm: PRECIP_MM.damp });
  });
});

function piece(
  pieceId: string,
  evidence: ScoredPiece["evidence"],
): ScoredPiece {
  return { pieceId, group: "tops", score: 1, evidence };
}

function cohort(groupRunners: number) {
  return {
    kind: "cohort-share" as const,
    group: "tops" as const,
    rung: "everyone" as const,
    groupRunners,
    bandRunners: groupRunners + 2,
    bandFloorC: 5,
  };
}

function resultWith(kit: readonly ScoredPiece[]): CallResult {
  return {
    engineVersion: "test",
    hourStart: 0,
    confidence: "probable",
    verdictsSoFar: 20,
    personalRunsInBand: 3,
    evidence: [],
    kit,
    ranking: kit,
  };
}

describe("the API driver's reading of a Call", () => {
  it("counts each cohort line of the kit, in kit order, and no other fact", () => {
    const result = resultWith([
      piece("a", [
        { kind: "estimate", pieceId: "a", range: { lowC: 0, highC: 9 } },
        cohort(7),
      ]),
      piece("b", [cohort(5)]),
    ]);

    expect(cohortRunnersOf(result)).toStrictEqual([7, 5]);
  });

  it("counts no line for a kit without a cohort fact", () => {
    const result = resultWith([piece("a", [])]);

    expect(cohortRunnersOf(result)).toStrictEqual([]);
  });
});
