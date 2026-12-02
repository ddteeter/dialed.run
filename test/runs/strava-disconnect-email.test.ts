/**
 * Legal-readiness C3: disconnecting Strava in the app sends the same
 * "Strava disconnected" email a disconnect from Strava's side does, and
 * the two together send exactly one. An account deletion's disconnect
 * sends none.
 */
import { primaryCoreDb } from "../../src/env";
import { and, eq, inArray, like } from "drizzle-orm";
import { z } from "zod";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  notifications,
  outbox,
  stravaConnections,
  stravaRevocations,
} from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { deletionEffectsFromEnv } from "../../src/modules/account/data/deletion";
import { coreDb } from "../../src/modules/runs/core-db";
import { deauthorizeAthlete } from "../../src/modules/runs/strava/deauthorize";
import {
  disconnectStrava,
  disconnectStravaAndTell,
  getStravaConnection,
} from "../../src/modules/runs/strava/oauth";
import { oweInCore } from "../queue-fakes";
import { beforeNextWriteBatch } from "../before-write-batch";

/**
A connection's time as a row made before it was kept holds it.
*/
const NO_TIME = z.null().parse(JSON.parse("null"));

function reportUnexpected(error: unknown): void {
  throw new Error(`unexpected report: ${String(error)}`);
}

function noReports(): (error: unknown) => void {
  return reportUnexpected;
}

async function seedConnection(): Promise<{
  userId: string;
  athleteId: string;
  refreshToken: string;
}> {
  const userId = newUlid();
  const athleteId = `athlete-${newUlid()}`;
  const refreshToken = `refresh-${newUlid()}`;
  await coreDb()
    .insert(stravaConnections)
    .values({ userId, athleteId, refreshToken, ...SHOWN });
  return { userId, athleteId, refreshToken };
}

/**
The connection as T3 shows it: the one `seedConnection` makes.
*/
const SHOWN = { connectedAt: 1000 };

/**
Every "Strava disconnected" email owed to this runner, as outbox rows.
*/
async function disconnectEmailsTo(
  userId: string,
): Promise<{ dedupeKey: string; payload: unknown }[]> {
  const rows = await coreDb()
    .select({ dedupeKey: outbox.dedupeKey, payload: outbox.payload })
    .from(outbox)
    .where(
      and(
        eq(outbox.kind, "email"),
        like(outbox.dedupeKey, `strava_disconnected:${userId}:%`),
      ),
    );
  return rows.map((row) => {
    const payload: unknown = JSON.parse(row.payload);
    return { dedupeKey: row.dedupeKey, payload };
  });
}

describe("the runner's own disconnect tells them by email (C3)", () => {
  it("owes one email, in the batch that deletes the connection", async () => {
    const { userId, refreshToken } = await seedConnection();
    const before = nowSeconds();

    await disconnectStravaAndTell(
      primaryCoreDb(),
      undefined,
      userId,
      noReports(),
      oweInCore,
      SHOWN,
    );

    const after = nowSeconds();
    expect(await getStravaConnection(coreDb(), userId)).toBeUndefined();
    expect(
      await coreDb()
        .select({ refreshToken: stravaRevocations.refreshToken })
        .from(stravaRevocations)
        .where(eq(stravaRevocations.refreshToken, refreshToken)),
    ).toStrictEqual([{ refreshToken }]);

    const owed = await disconnectEmailsTo(userId);
    expect(owed).toHaveLength(1);
    const [row] = owed;
    // Keyed by the moment of this disconnect, the webhook's shape.
    const at = Number(row?.dedupeKey.split(":", 3)[2]);
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(after);
    expect(row?.payload).toStrictEqual({
      dedupeKey: `strava_disconnected:${userId}:${String(at)}`,
      email: { to: { userId }, template: { kind: "strava_disconnected" } },
    });
  });

  it("owes nothing when nothing is connected, and a second press owes no second email", async () => {
    const { userId } = await seedConnection();
    const press = () =>
      disconnectStravaAndTell(
        primaryCoreDb(),
        undefined,
        userId,
        noReports(),
        oweInCore,
        SHOWN,
      );

    await press();
    await press();

    expect(await disconnectEmailsTo(userId)).toHaveLength(1);

    const stranger = newUlid();
    await disconnectStravaAndTell(
      primaryCoreDb(),
      undefined,
      stranger,
      noReports(),
      oweInCore,
      SHOWN,
    );
    expect(await disconnectEmailsTo(stranger)).toStrictEqual([]);
  });

  /**
   * Our revoke makes Strava send the deauthorization for this grant. The
   * webhook finds its grant by the connection row, which the in-app
   * disconnect has already deleted, so it owes nothing — not even on a
   * redelivery.
   */
  it("sends one email in all when Strava's deauthorization follows", async () => {
    const { userId, athleteId } = await seedConnection();

    await disconnectStravaAndTell(
      primaryCoreDb(),
      undefined,
      userId,
      noReports(),
      oweInCore,
      SHOWN,
    );
    const eventTime = nowSeconds() + 5;
    await deauthorizeAthlete(primaryCoreDb(), athleteId, eventTime, oweInCore);
    await deauthorizeAthlete(primaryCoreDb(), athleteId, eventTime, oweInCore);

    expect(await disconnectEmailsTo(userId)).toHaveLength(1);
    // Nor does the webhook's in-app notice repeat what the runner did.
    expect(
      await coreDb()
        .select()
        .from(notifications)
        .where(eq(notifications.userId, userId)),
    ).toStrictEqual([]);
  });
});

describe("the runner's own disconnect holds to the connection shown (#1408)", () => {
  it("leaves a connection made since, and owes no revoke and no email", async () => {
    const { userId, refreshToken } = await seedConnection();
    // The runner reconnected in another tab: a new grant, a new time.
    await coreDb()
      .update(stravaConnections)
      .set({ connectedAt: 2000, refreshToken: "refresh-new" })
      .where(eq(stravaConnections.userId, userId));

    await expect(
      disconnectStravaAndTell(
        primaryCoreDb(),
        undefined,
        userId,
        noReports(),
        oweInCore,
        SHOWN,
      ),
    ).rejects.toThrow("This changed since the page loaded.");

    expect(await getStravaConnection(coreDb(), userId)).toMatchObject({
      connectedAt: 2000,
      refreshToken: "refresh-new",
    });
    expect(
      await coreDb()
        .select({ refreshToken: stravaRevocations.refreshToken })
        .from(stravaRevocations)
        .where(
          inArray(stravaRevocations.refreshToken, [
            refreshToken,
            "refresh-new",
          ]),
        ),
    ).toStrictEqual([]);
    expect(await disconnectEmailsTo(userId)).toStrictEqual([]);
  });

  it("is done when the connection went another way between its read and its batch (#1408)", async () => {
    const { userId, refreshToken } = await seedConnection();
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    const gone = () =>
      beforeNextWriteBatch(() =>
        coreDb()
          .delete(stravaConnections)
          .where(eq(stravaConnections.userId, userId)),
      );

    // The runner's own press, and an account deletion's.
    gone();
    await disconnectStravaAndTell(
      primaryCoreDb(),
      undefined,
      userId,
      noReports(),
      oweInCore,
      SHOWN,
    );
    vi.restoreAllMocks();
    await coreDb()
      .insert(stravaConnections)
      .values({ userId, athleteId: "again", refreshToken, ...SHOWN });
    gone();
    await disconnectStrava(primaryCoreDb(), undefined, userId, noReports());

    expect(await disconnectEmailsTo(userId)).toStrictEqual([]);
    expect(
      await coreDb()
        .select()
        .from(stravaRevocations)
        .where(eq(stravaRevocations.refreshToken, refreshToken)),
    ).toStrictEqual([]);
  });

  it("refuses when a reconnect replaced the connection between its read and its batch (#1408)", async () => {
    const { userId } = await seedConnection();
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    beforeNextWriteBatch(() =>
      coreDb()
        .update(stravaConnections)
        .set({ connectedAt: 2000 })
        .where(eq(stravaConnections.userId, userId)),
    );

    await expect(
      disconnectStravaAndTell(
        primaryCoreDb(),
        undefined,
        userId,
        noReports(),
        oweInCore,
        SHOWN,
      ),
    ).rejects.toThrow("This changed since the page loaded.");
    expect(await getStravaConnection(coreDb(), userId)).toMatchObject({
      connectedAt: 2000,
    });
  });

  it("disconnects one made before its time was kept, shown as none", async () => {
    const { userId } = await seedConnection();
    await coreDb()
      .update(stravaConnections)
      .set({ connectedAt: NO_TIME })
      .where(eq(stravaConnections.userId, userId));

    await disconnectStravaAndTell(
      primaryCoreDb(),
      undefined,
      userId,
      noReports(),
      oweInCore,
      { connectedAt: NO_TIME },
    );

    expect(await getStravaConnection(coreDb(), userId)).toBeUndefined();
    expect(await disconnectEmailsTo(userId)).toHaveLength(1);
  });

  it("refuses a time on a connection that has none", async () => {
    const { userId } = await seedConnection();
    await coreDb()
      .update(stravaConnections)
      .set({ connectedAt: NO_TIME })
      .where(eq(stravaConnections.userId, userId));

    await expect(
      disconnectStravaAndTell(
        primaryCoreDb(),
        undefined,
        userId,
        noReports(),
        oweInCore,
        SHOWN,
      ),
    ).rejects.toThrow("This changed since the page loaded.");
    expect(await getStravaConnection(coreDb(), userId)).toBeDefined();
  });
});

describe("an account deletion's disconnect sends no Strava email", () => {
  it("owes none from the primitive the request and the purge bind to", async () => {
    const { userId, athleteId } = await seedConnection();

    await disconnectStrava(primaryCoreDb(), undefined, userId, noReports());
    // And Strava's deauthorization, which our revoke prompts, finds no
    // connection to tell anyone about.
    await deauthorizeAthlete(
      primaryCoreDb(),
      athleteId,
      nowSeconds(),
      oweInCore,
    );

    expect(await getStravaConnection(coreDb(), userId)).toBeUndefined();
    expect(await disconnectEmailsTo(userId)).toStrictEqual([]);
  });

  it("owes none from the deletion request's own wiring", async () => {
    const { userId } = await seedConnection();

    await deletionEffectsFromEnv().disconnectStrava(userId);

    expect(await getStravaConnection(coreDb(), userId)).toBeUndefined();
    expect(await disconnectEmailsTo(userId)).toStrictEqual([]);
  });
});
