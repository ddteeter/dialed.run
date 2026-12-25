import { beforeEach, describe, expect, it, vi } from "vitest";

import { rateLimits } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import {
  GLOBAL_SUBJECT,
  RATE_LIMIT_KINDS,
  RATE_LIMIT_KINDS_BY_SUBJECT,
  SEND_LIMIT_KINDS,
} from "../../src/lib/contracts/rate-limits";
import { newUlid } from "../../src/lib/ids";
import {
  claimLimit,
  claimRunnerChange,
  claimSignInTry,
  countLimit,
  isWithinRateLimit,
  countSend,
} from "../../src/modules/ops/limits";
import {
  canSpendProductProxyCall,
  claimModelCall,
  claimPageFetch,
  claimProxyCall,
  canSpendRunnerRequest,
} from "../../src/modules/enrichment/spend-limit";
import { cspReportDepsFromEnv } from "../../src/modules/ops/edge/csp-report";
import { isWithinUploadCap } from "../../src/modules/runs/imports/imports";
import { saveHealthRun } from "../../src/modules/runs/ops";
import { createManualRun } from "../../src/modules/runs/service";
import {
  isWithinAtOnceLimit,
  countReport,
} from "../../src/modules/safety/reports/reportable";
import { runnerWeatherBudget } from "../../src/modules/weather/budget";
import { countedKeys, groupKeys } from "../rate-limit-rows";

/**
 * `RATE_LIMIT_KINDS` is the closed set `rate_limits.kind` stores: every
 * count the app makes writes one of them, and every one of them is
 * written by something. Each is written here by the code that counts it,
 * for a subject of the kind `RATE_LIMIT_KINDS_BY_SUBJECT` files it under,
 * and the row is read back: a kind filed under the wrong subject is
 * stored under another one than its group says.
 */

const db = primaryCoreDb();
const NOW = 1_800_000_000;

beforeEach(async () => {
  await db.delete(rateLimits);
});

const ADDRESS = "Someone@Example.test";
const VISITOR = "2001:db8:1:2::7";

describe("the rate-limit kinds", () => {
  it("are exactly the kinds the app counts, each under its group's subject", async () => {
    const runner = newUlid();
    const product = newUlid();
    await countSend(db, "verify", ADDRESS, NOW);
    await countSend(db, "reset", ADDRESS, NOW);
    await countSend(db, "change", ADDRESS, NOW);
    await countSend(db, "access", VISITOR, NOW);
    await countSend(db, "takedown", VISITOR, NOW);
    await claimRunnerChange(db, runner, NOW);
    await canSpendRunnerRequest(db, runner, NOW);
    await claimPageFetch(db, NOW);
    await claimProxyCall(db, NOW);
    await canSpendProductProxyCall(db, product, NOW);
    await claimModelCall(db, NOW);
    await claimSignInTry(db, ADDRESS, NOW);
    await cspReportDepsFromEnv().isWithinLimit(VISITOR);
    await isWithinUploadCap(db, runner, NOW);
    await countReport(db, runner, NOW);
    await isWithinAtOnceLimit(db, runner, NOW);
    await claimLimit(db, "resend-visitor", VISITOR, NOW);
    await claimLimit(db, "takedown-to", "someone@example.test", NOW);
    await runnerWeatherBudget(runner)();
    await claimLimit(db, "photo-runner", runner, NOW);
    await isWithinRateLimit(db, "purge-runner", runner, 2, 60, NOW);
    await countLimit(db, "deletion-notice", runner, NOW);
    await countLimit(db, "access-to", "someone@example.test", NOW);
    await countLimit(db, "access-confirm-to", "someone@example.test", NOW);
    await isWithinRateLimit(db, "correction-runner", runner, 20, 86_400, NOW);
    await isWithinRateLimit(db, "strava-connect-runner", runner, 5, 3600, NOW);
    await claimLimit(db, "google-start", GLOBAL_SUBJECT, NOW);
    await claimLimit(db, "shared-row-runner", runner, NOW);
    await createManualRun(db, runner, {
      title: "Morning run",
      startedAt: NOW - 3600,
      durationS: 1800,
      distanceM: 5000,
      indoor: true,
    });
    await saveHealthRun(
      db,
      runner,
      {
        externalId: crypto.randomUUID(),
        startedAt: NOW - 86_400,
        durationS: 1800,
        distanceM: 5000,
        indoor: true,
      },
      newUlid(),
      { attach: vi.fn(), keepAlive: vi.fn(), report: vi.fn() },
    );
    await claimLimit(db, "handle-runner", runner, NOW);
    await countLimit(db, "api-token-runner", runner, NOW);
    await countLimit(db, "takedown-valve", runner, NOW);

    // What a count of each group is stored under: the address lowercased,
    // the visitor's network, the ids as they are.
    const expected = [
      ...groupKeys("address", "someone@example.test"),
      ...groupKeys("visitor", "2001:db8:1:2::/64"),
      ...groupKeys("runner", runner),
      ...groupKeys("global", GLOBAL_SUBJECT),
      ...groupKeys("product", product),
    ];
    expect(await countedKeys(db)).toStrictEqual(
      expected.toSorted((a, b) => a.localeCompare(b)),
    );
    // Every group was asked about, so no kind went unread.
    expect(expected).toHaveLength(RATE_LIMIT_KINDS.length);
  });

  it("are the groups in turn, with no kind in two", () => {
    const grouped: string[] = Object.values(RATE_LIMIT_KINDS_BY_SUBJECT).flat();
    expect([...RATE_LIMIT_KINDS]).toStrictEqual(grouped);
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  it("name the sends, and count a global spend under one subject", () => {
    expect(SEND_LIMIT_KINDS).toStrictEqual([
      "verify",
      "reset",
      "change",
      "access",
      "takedown",
    ]);
    expect(GLOBAL_SUBJECT).toBe("global");
  });
});
