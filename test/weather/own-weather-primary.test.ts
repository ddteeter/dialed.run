import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { env, primaryCoreDb } from "../../src/env";
import { runInD1Scope } from "../../src/lib/sql/d1-session";
import { runDeps } from "../../src/modules/api/runs";
import { attachContext } from "../../src/modules/feed/attach/attach-context";
import { verdictBacklog } from "../../src/modules/feed/attach/backlog";
import { getEntryDetail } from "../../src/modules/feed/entries/entries";
import { ownProfile } from "../../src/modules/feed/following/profiles";
import { listRunSummaries } from "../../src/modules/runs/service";
import {
  makeEntry,
  makeRun,
  makeUser,
  NOW,
  resetTables,
} from "../feed/helpers";

/**
 * A runner's own request writes weather: the band they set, and the reading
 * a retry fetches. No bookmark covers that database, so the screens that
 * show a runner their own runs read its primary, and never older than the
 * runner's last write (D-123, #2248). Locally there are no replicas, so
 * what is pinned here is the decision, not the lag.
 */
async function weatherOpenedAs(
  work: () => Promise<unknown>,
): Promise<unknown[]> {
  const opened = vi.spyOn(env.DIALED_WEATHER, "withSession");
  await runInD1Scope(undefined, work);
  return [...new Set(opened.mock.calls.map(([asked]) => asked))];
}

beforeEach(async () => {
  await resetTables();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function runnerWithRun() {
  const userId = await makeUser();
  const runId = await makeRun({ userId, startedAt: NOW, lat: 45, lng: -93 });
  return { userId, runId };
}

describe("a runner's own runs read the weather primary", () => {
  it("in the runs list and run detail", async () => {
    const { userId } = await runnerWithRun();
    expect(
      await weatherOpenedAs(() => listRunSummaries(primaryCoreDb(), userId)),
    ).toStrictEqual(["first-primary"]);
  });

  it("as a kit is attached", async () => {
    const { userId, runId } = await runnerWithRun();
    expect(
      await weatherOpenedAs(() => attachContext(userId, runId)),
    ).toStrictEqual(["first-primary"]);
  });

  it("in the verdict backlog", async () => {
    const { userId } = await runnerWithRun();
    expect(await weatherOpenedAs(() => verdictBacklog(userId))).toStrictEqual([
      "first-primary",
    ]);
  });

  it("on You, with a kit and with none yet", async () => {
    const { userId, runId } = await runnerWithRun();
    expect(await weatherOpenedAs(() => ownProfile(userId))).toStrictEqual([
      "first-primary",
    ]);
    vi.restoreAllMocks();
    await makeEntry({ userId, runId });
    expect(await weatherOpenedAs(() => ownProfile(userId))).toStrictEqual([
      "first-primary",
    ]);
  });

  it("over the API", async () => {
    const { userId } = await runnerWithRun();
    expect(
      await weatherOpenedAs(() => runDeps({}, userId).bands([userId])),
    ).toStrictEqual(["first-primary"]);
  });

  it("on their own entry, and not on an entry read by someone else", async () => {
    const { userId, runId } = await runnerWithRun();
    const entryId = await makeEntry({ userId, runId, audience: "runners" });
    const reader = await makeUser();
    expect(
      await weatherOpenedAs(() => getEntryDetail(entryId, userId)),
    ).toStrictEqual(["first-primary"]);
    vi.restoreAllMocks();
    expect(
      await weatherOpenedAs(() => getEntryDetail(entryId, reader)),
    ).toStrictEqual(["first-unconstrained"]);
  });
});
