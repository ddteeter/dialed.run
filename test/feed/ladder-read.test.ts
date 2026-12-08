import { beforeEach, describe, expect, it } from "vitest";

import { coreDb } from "../../src/env";
import { coverageLadder } from "../../src/modules/feed/consensus";
import { entryHalfStatement } from "../../src/modules/feed/conditions";
import { queryCounts } from "../d1-spy";
import {
  NOW,
  makeEntry,
  makeItem,
  makeObservation,
  makeRun,
  makeUser,
  resetTables,
  syncRunConditions,
} from "./helpers";

/**
 * The ladder's read. What matters here and not in `ladder.test.ts` is the
 * **gaps**: a band a runner has skipped over must come back as an empty
 * band, because the Call tab exists to ask for it. And it counts what the
 * Call counts: settled runs, from their copy in core (#1164).
 */
beforeEach(async () => {
  await resetTables();
});

async function verdictAt(
  userId: string,
  item: string,
  feelsLikeC: number,
  verdict: number,
  seq: number,
): Promise<string> {
  // A distinct place per entry, so each lands on its own observation.
  const lat = 30 + seq / 100;
  const lng = 30 + seq / 100;
  const runId = await makeRun({ userId, lat, lng, startedAt: NOW });
  await makeObservation({
    lat,
    lng,
    startedAt: NOW,
    tempC: feelsLikeC,
    feelsLikeC,
  });
  return makeEntry({
    userId,
    runId,
    audience: "runners",
    createdAt: NOW + seq,
    itemIds: [item],
    verdict,
  });
}

/**
 * A runner with `verdicts` settled dialed verdicts at 2 °C, and what their
 * ladder asked to be read.
 */
async function ladderOfSettled(verdicts: number) {
  await resetTables();
  const userId = await makeUser();
  const item = await makeItem({ userId, category: "top" });
  for (let seq = 1; seq <= verdicts; seq += 1) {
    await verdictAt(userId, item, 2, 0, seq);
  }
  await syncRunConditions();
  let bands: Awaited<ReturnType<typeof coverageLadder>> = [];
  const counts = await queryCounts(async () => {
    bands = await coverageLadder(userId, "f");
  });
  return { counts, bands };
}

describe("coverageLadder", () => {
  it("answers with nothing for a runner who has logged nothing", async () => {
    expect(await coverageLadder(await makeUser(), "f")).toStrictEqual([]);
  });

  it("renders the gap between two logged bands as an empty band", async () => {
    // 2°C lands in the 0 band and 12°C in the 10 band. The 5 band is a gap
    // the runner runs through and has never rated — the ask.
    const userId = await makeUser();
    const item = await makeItem({ userId, category: "top" });
    await verdictAt(userId, item, 2, 0, 1);
    await verdictAt(userId, item, 12, 0, 2);
    await syncRunConditions();

    const bands = await coverageLadder(userId, "f");

    expect(bands.map((band) => band.bandFloorC)).toStrictEqual([0, 5, 10]);
    const gap = bands.find((band) => band.bandFloorC === 5);
    expect(gap).toMatchObject({ cold: 0, dialed: 0, warm: 0 });
    // A gap is a row a runner reads, so it is labelled like any other.
    expect(gap?.label).toBe("41–50°");
    // Round 53 · 162.3: and said as a range.
    expect(gap?.said).toBe("41 to 50 degrees");
  });

  it("counts each verdict into the band its verdict was about", async () => {
    const userId = await makeUser();
    const item = await makeItem({ userId, category: "top" });
    await verdictAt(userId, item, 2, -1, 1);
    await verdictAt(userId, item, 3, 0, 2);
    await syncRunConditions();

    const [band] = await coverageLadder(userId, "f");

    expect(band).toMatchObject({ bandFloorC: 0, cold: 1, dialed: 1, warm: 0 });
    // The band carries its label in the reader's own unit — 0-5C is
    // 32-41F, and a band with no label is a row with nothing to read.
    expect(band?.label).toBe("32–41°");
    expect(band?.said).toBe("32 to 41 degrees");
  });

  it("labels each band in the unit it is handed", async () => {
    const userId = await makeUser();
    const item = await makeItem({ userId, category: "top" });
    await verdictAt(userId, item, 2, 0, 1);
    await syncRunConditions();

    const [band] = await coverageLadder(userId, "c");

    expect(band?.label).toBe("0–5°");
  });

  it("leaves an unrated entry out of the ladder entirely", async () => {
    // The ladder measures what the app has been told. An unrated run has
    // told it nothing, so it must not make a band look covered.
    const userId = await makeUser();
    const item = await makeItem({ userId, category: "top" });
    const lat = 40;
    const lng = 40;
    const runId = await makeRun({ userId, lat, lng, startedAt: NOW });
    await makeObservation({
      lat,
      lng,
      startedAt: NOW,
      tempC: 2,
      feelsLikeC: 2,
    });
    await makeEntry({ userId, runId, createdAt: NOW, itemIds: [item] });
    await syncRunConditions();

    expect(await coverageLadder(userId, "f")).toStrictEqual([]);
  });

  it("keeps one runner's ladder to their own entries", async () => {
    const mine = await makeUser();
    const theirs = await makeUser();
    const item = await makeItem({ userId: theirs, category: "top" });
    await verdictAt(theirs, item, 2, 0, 1);
    await syncRunConditions();

    expect(await coverageLadder(mine, "f")).toStrictEqual([]);
  });

  it("counts a run once its weather has settled into core, not when its first hour is cached", async () => {
    const userId = await makeUser();
    const item = await makeItem({ userId, category: "top" });
    const entryId = await verdictAt(userId, item, 2, 0, 1);
    // Saving the kit writes the entry's half of the copy; the weather's
    // half comes when every hour of the run has settled (D-156).
    await entryHalfStatement(coreDb(), entryId);

    expect(await coverageLadder(userId, "f")).toStrictEqual([]);

    await syncRunConditions();

    expect(await coverageLadder(userId, "f")).toMatchObject([
      { bandFloorC: 0, cold: 0, dialed: 1, warm: 0 },
    ]);
  });

  it("asks one statement of a runner with nothing counted, and never the weather", async () => {
    const userId = await makeUser();

    const counts = await queryCounts(async () => {
      expect(await coverageLadder(userId, "f")).toStrictEqual([]);
    });

    expect(counts.core).toBe(1);
    expect(counts.weather).toBe(0);
  });

  it("asks the same one statement for 1 settled verdict or 25, and never the weather", async () => {
    const one = await ladderOfSettled(1);
    const twentyFive = await ladderOfSettled(25);

    expect(one.bands).toMatchObject([{ bandFloorC: 0, dialed: 1 }]);
    expect(twentyFive.bands).toMatchObject([{ bandFloorC: 0, dialed: 25 }]);
    // The runner's counted copies: the caller hands in the unit.
    expect(one.counts.core).toBe(1);
    expect(twentyFive.counts.core).toBe(1);
    expect(twentyFive.counts.weather).toBe(0);
  });
});
