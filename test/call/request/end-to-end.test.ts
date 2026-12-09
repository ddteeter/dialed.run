import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { env, primaryCoreDb } from "../../../src/env";
import { runDraftSchema } from "../../../src/lib/contracts/runs";
import type { Garment, VerdictValue } from "../../../src/lib/contracts";
import { newUlid, ulidSchema } from "../../../src/lib/ids";
import type { ItemFlag } from "../../../src/modules/call/contract";
import { homeConditions } from "../../../src/modules/call/request/conditions";
import { callRequestFor } from "../../../src/modules/call/request/build";
import { score } from "../../../src/modules/call/scorer";
import { createItem } from "../../../src/modules/closet/service";
import { attachKit, submitVerdict } from "../../../src/modules/feed/entries";
import { saveCalibration } from "../../../src/modules/onboarding/profile";
import { purgePublicPages } from "../../../src/modules/ops/public-web";
import { createManualRun } from "../../../src/modules/runs/service";
import {
  attachObservation,
  recordManualObservation,
} from "../../../src/modules/weather";
import { NO_ZONE } from "../../onboarding/zone-deps";
import { mockVisualCrossing } from "../../weather/fixtures/visual-crossing-observation";
import { NO_DROPS, resetTables } from "./fixtures";
import { revisionOf } from "../../feed/helpers";

/**
 * The path a Call takes, end to end: a runner made by the app's own
 * services (calibration, the closet, a run, its weather, its kit and its
 * verdict), the request read back through the door, and the real scorer's
 * answer. Nothing here writes a row by hand.
 *
 * The provider is the weather tests' stand-in. Its three hours are one
 * Minneapolis morning; an hour on any later day answers with the last of
 * them, -8.5 °C and dry.
 */
const HOME = { lat: 44.98, lng: -93.27 };
const DAY = 86_400;
/**
2026-01-16 14:00 UTC: the day after the stand-in's morning.
*/
const FIRST_RUN = 1_768_485_600 + DAY + 3600;
const THE_HOUR = FIRST_RUN + 40 * DAY;

beforeEach(async () => {
  await resetTables();
  mockVisualCrossing();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function core() {
  return drizzle(env.DIALED_CORE);
}

async function aCalibratedRunner(thermalLevel: number): Promise<string> {
  const userId = newUlid();
  await saveCalibration(core(), userId, { thermalLevel, ...HOME }, NO_ZONE);
  return userId;
}

async function aPiece(userId: string, garment: Garment): Promise<string> {
  const piece = await createItem(primaryCoreDb(), userId, garment);
  return piece.id;
}

interface Outing {
  /**
  Days after the first run.
  */
  day: number;
  verdict: VerdictValue;
  worn: readonly { itemId: string; flag?: ItemFlag }[];
  /**
  The feel the runner typed, for a run the provider is never asked about.
  */
  typedC?: number;
}

/**
One run as a runner logs it: the run, its weather, the kit, the verdict.
*/
async function logged(userId: string, outing: Outing): Promise<void> {
  const draft = runDraftSchema().parse({
    startedAt: FIRST_RUN + outing.day * DAY,
    durationS: 1800,
    distanceM: 8000,
    title: "Morning run",
    ...HOME,
  });
  const run = await createManualRun(primaryCoreDb(), userId, draft);
  const runId = ulidSchema.parse(run.id);
  await (outing.typedC === undefined
    ? attachObservation(runId)
    : recordManualObservation(runId, outing.typedC));
  const entryId = await attachKit({
    idempotencyKey: newUlid(),
    userId,
    runId,
    itemIds: outing.worn.map((piece) => piece.itemId),
  });
  await submitVerdict(
    {
      seenRevision: await revisionOf(entryId),
      userId,
      entryId,
      verdict: outing.verdict,
      audience: "private",
      tags: [],
      itemFlags: outing.worn,
    },
    purgePublicPages,
  );
}

/**
The Call for the hour, asked the way a route would: conditions, request, score.
*/
async function theCall(userId: string) {
  const conditions = await homeConditions(userId, THE_HOUR, {
    fetch: () =>
      Promise.resolve({
        tempC: -3.9,
        feelsLikeC: -8.5,
        humidity: 78.6,
        windKph: 15.8,
        precipMm: 0,
        condition: "Overcast",
      }),
    report: vi.fn(),
  });
  const request = await callRequestFor(
    userId,
    {
      hourStart: THE_HOUR,
      conditions,
    },
    NO_DROPS,
  );
  return { request, result: score(request) };
}

describe("a Call from the app's own data", () => {
  it("is below the threshold for a runner with three verdicts, and counts them", async () => {
    const userId = await aCalibratedRunner(1);
    const base = await aPiece(userId, {
      category: "top",
      name: "Thermal base",
      layer: "base",
      weight: "heavy",
    });
    for (const day of [0, 1, 2]) {
      await logged(userId, { day, verdict: 0, worn: [{ itemId: base }] });
    }

    const { request, result } = await theCall(userId);

    expect(request.runner).toStrictEqual({ thermalLevel: 1 });
    expect(request.conditions).toMatchObject({ kind: "forecast" });
    expect(request.history).toHaveLength(3);
    expect(result.confidence).toBe("below-threshold");
    expect(result.verdictsSoFar).toBe(3);
  });

  it("is past the threshold at seventeen verdicts, and leaves out the piece the runner flagged", async () => {
    const userId = await aCalibratedRunner(0);
    const base = await aPiece(userId, {
      category: "top",
      name: "Thermal base",
      layer: "base",
      weight: "heavy",
    });
    const tights = await aPiece(userId, {
      category: "bottom",
      name: "Winter tights",
      weight: "heavy",
    });
    const shoes = await aPiece(userId, { category: "shoes", name: "Trainers" });
    const vest = await aPiece(userId, {
      category: "top",
      name: "Wind vest",
      layer: "outer",
      weight: "light",
    });
    const always = [{ itemId: base }, { itemId: tights }, { itemId: shoes }];
    // Eleven dialed mornings without the vest, on the provider's weather.
    for (let day = 0; day < 11; day += 1) {
      await logged(userId, { day, verdict: 0, worn: always });
    }
    // Five too-warm ones in it, each flagged.
    for (let day = 11; day < 16; day += 1) {
      await logged(userId, {
        day,
        verdict: 1,
        worn: [...always, { itemId: vest, flag: "too_much" }],
      });
    }
    // And one more dialed morning whose weather the runner typed.
    await logged(userId, { day: 16, verdict: 0, worn: always, typedC: -8 });

    const { request, result } = await theCall(userId);

    expect(request.history).toHaveLength(17);
    expect(
      request.history.filter((run) => run.source === "manual"),
    ).toHaveLength(1);
    expect(new Set(request.closet.map((piece) => piece.pieceId))).toStrictEqual(
      new Set([base, tights, shoes, vest]),
    );
    expect(result.verdictsSoFar).toBe(17);
    expect(["probable", "confident"]).toContain(result.confidence);
    const chosen = result.kit.map((piece) => piece.pieceId);
    expect(chosen).toContain(base);
    expect(chosen).not.toContain(vest);
  });
});
