import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { runs } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { signedIn } from "../auth/app-sessions";
import {
  makeEntry,
  makeManualBand,
  makeObservation,
  makeRun,
  NOW,
  resetTables,
} from "../feed/helpers";
import { answeredBy, bodyOf, call } from "./helpers";

/**
`GET /v1/runs/{runId}` (design 379), through the real frame.
*/
const db = primaryCoreDb();

beforeEach(resetTables);

describe("GET /v1/runs/{runId}", () => {
  it("says a run's weather is on its way, in UTC for a runner with no zone", async () => {
    const { userId, bearer } = await signedIn();
    const id = await makeRun({ userId, weatherStatus: "pending" });
    expect(await bodyOf(`/v1/runs/${id}`, bearer)).toStrictEqual({
      data: {
        id,
        source: "manual",
        startedAt: "2025-09-04T15:33:20Z",
        durationS: 1800,
        distanceM: 5000,
        indoor: false,
        weatherStatus: "pending",
        canSetConditions: false,
        hasPlace: true,
      },
    });
  });

  it("answers its conditions on its own clock, its kit and its verdict", async () => {
    const { userId, bearer } = await signedIn();
    await makeObservation({
      lat: 1,
      lng: 1,
      startedAt: NOW,
      tempC: 5,
      feelsLikeC: 3,
      precipMm: 1,
      timeZone: "America/Anchorage",
    });
    const id = await makeRun({
      userId,
      lat: 1,
      lng: 1,
      weatherStatus: "attached",
    });
    await db
      .update(runs)
      .set({ source: "garmin", deviceName: "Garmin" })
      .where(eq(runs.id, id));
    const kitId = await makeEntry({ userId, runId: id, verdict: 1 });
    expect(await bodyOf(`/v1/runs/${id}`, bearer)).toMatchObject({
      data: {
        source: "garmin",
        device: "Garmin",
        startedAt: "2025-09-04T07:33:20-08:00",
        timeZone: "America/Anchorage",
        weatherStatus: "attached",
        conditions: {
          tempC: 5,
          feelsLikeC: 3,
          humidity: 50,
          windKph: 10,
          precipMm: 1,
          condition: "clear",
          source: "visualcrossing",
        },
        kitId,
        verdict: "a_bit_warm",
      },
    });
  });

  it("says a band the runner set is theirs, with the sky they picked", async () => {
    const { userId, bearer } = await signedIn();
    const id = await makeRun({ userId, weatherStatus: "manual" });
    await makeManualBand(id, 7, "damp");
    expect(await bodyOf(`/v1/runs/${id}`, bearer)).toMatchObject({
      data: {
        weatherStatus: "manual",
        conditions: { source: "manual", sky: "damp" },
      },
    });
  });

  it("offers a band for a run with no place", async () => {
    const { userId, bearer } = await signedIn();
    const id = await makeRun({ userId, weatherStatus: "failed" });
    await db
      .update(runs)
      .set({ lat: sql`NULL`, lng: sql`NULL` })
      .where(eq(runs.id, id));
    expect(await bodyOf(`/v1/runs/${id}`, bearer)).toMatchObject({
      data: { canSetConditions: true, hasPlace: false },
    });
  });

  it("answers through a table built for the call", async () => {
    const { userId } = await signedIn();
    const runId = await makeRun({ userId, weatherStatus: "pending" });
    expect(
      await answeredBy("run", userId, { params: { runId } }),
    ).toMatchObject({
      body: { data: { id: runId, weatherStatus: "pending" } },
    });
  });

  it("answers another runner's run as one that is not there", async () => {
    const { bearer } = await signedIn();
    const other = await signedIn();
    const theirs = await makeRun({ userId: other.userId });
    for (const id of [theirs, newUlid()]) {
      const { status, body } = await call(`/v1/runs/${id}`, bearer);
      expect(status).toBe(404);
      expect(body).toMatchObject({ code: "NOT_FOUND" });
    }
  });
});
