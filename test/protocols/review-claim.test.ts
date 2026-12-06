import { fc, test } from "@fast-check/vitest";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, describe, expect, vi } from "vitest";

import { notifications, reviewQueue } from "../../src/db/schema-core";
import { env } from "../../src/env";
import {
  claimForReview,
  claimLeaseSeconds,
  releaseStaleClaims,
  resolveReview,
  type ReviewDecision,
} from "../../src/modules/safety/review/review";
import { pendingReviewQueue } from "../../src/modules/safety/review/review";
import { fileReport } from "../../src/modules/safety/reports/reports";
import { moderationThresholds } from "../../src/modules/safety/screening";
import { reportersToHide } from "../../src/modules/safety/screening/thresholds";
import { noPurge } from "../purge-spy";
import { oweInCore } from "../queue-fakes";
import { makeProduct, makeUser, resetSafetyTables } from "../safety/helpers";

/**
 * A model-based test of the review queue's claim lease (#549, design 343).
 *
 * fast-check generates sequences of what two reviewer tabs and the clock
 * can do to one queued row, runs each against the real functions on D1
 * and against the model below, and checks the invariants after every
 * step. On a failure it shrinks the sequence to the shortest that still
 * breaks one.
 *
 * The model is written from the protocol as documented, not from the
 * code (the issue's rule, so the two do not share a mistake):
 *
 * - a claim lands only on a pending row, and stamps its holder and the
 *   time (`claimForReview`'s docblock, law 2);
 * - a decision takes no claim: any tab settles a row that is open
 *   (pending or reviewing), and a settled row is never settled again
 *   (SA-L11, `reviewResolution`'s docblock); a settled row carries no
 *   claim;
 * - the sweep hands back a row held longer than the lease, strictly
 *   (`releaseStaleClaims`: a claim exactly on the boundary stays);
 * - two decisions that race settle one row once, whole: one decision's
 *   notices, never both kinds;
 * - an Approve tells a product's reporters it was kept and a Remove that
 *   it was removed; a suspected-CSAM quarantine "tells nobody"
 *   (`RemovalDecision`'s docblock, D-88).
 *
 * The trial's first failure was the model's: it had a quarantine tell
 * reporters as a Remove does, until the D-88 line above was read.
 */

/**
 * The pinned seed and a small run count, so Stryker's incremental cache
 * sees the same sequences every time. Raise `RUNS` locally to search
 * further; a failure prints the seed and path to replay.
 */
const SEED = 549;
const RUNS = 20;

type Tab = "A" | "B";
type Status = "pending" | "reviewing" | "approved" | "removed";

/**
What a decided row's reporters were told: kept, removed, or nothing.
*/
type Told = "kept" | "removed" | "nobody";

interface Model {
  status: Status;
  holder: Tab | undefined;
  claimedAt: number | undefined;
  clock: number;
  told: Told;
}

interface Real {
  readonly queueId: string;
  readonly tabs: Readonly<Record<Tab, string>>;
  readonly reporters: readonly string[];
}

const SETTLED: Readonly<Record<ReviewDecision, Status>> = {
  approve: "approved",
  remove: "removed",
  quarantine: "removed",
};

const TOLD: Readonly<Record<ReviewDecision, Told>> = {
  approve: "kept",
  remove: "removed",
  quarantine: "nobody",
};

function isOpen(status: Status): boolean {
  return status === "pending" || status === "reviewing";
}

function core() {
  return drizzle(env.DIALED_CORE);
}

async function rowOf(queueId: string) {
  const [row] = await core()
    .select({
      status: reviewQueue.status,
      resolvedBy: reviewQueue.resolvedBy,
      claimedAt: reviewQueue.claimedAt,
    })
    .from(reviewQueue)
    .where(eq(reviewQueue.id, queueId));
  if (row === undefined) throw new Error("the queued row vanished");
  return row;
}

/**
How many notices of a kind this run's reporters were sent.
*/
async function noticesOf(
  real: Real,
  kind: "report_kept" | "report_removed",
): Promise<number> {
  const rows = await core()
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.kind, kind),
        inArray(notifications.userId, [...real.reporters]),
      ),
    );
  return rows.length;
}

/**
 * The invariants, after every step: the row is where the model says, its
 * claim is set exactly when the model has a holder, and a decided row
 * has told its reporters of that decision and no other.
 */
async function holdsTo(model: Model, real: Real): Promise<void> {
  const row = await rowOf(real.queueId);
  expect(row.status).toBe(model.status);
  expect(row.claimedAt === null).toBe(model.holder === undefined);
  if (model.holder !== undefined) {
    expect(row.resolvedBy).toBe(real.tabs[model.holder]);
    expect(row.claimedAt).toBe(model.claimedAt);
  }
  const kept = await noticesOf(real, "report_kept");
  const removed = await noticesOf(real, "report_removed");
  const told = real.reporters.length;
  expect([kept, removed]).toStrictEqual([
    model.told === "kept" ? told : 0,
    model.told === "removed" ? told : 0,
  ]);
}

type ClaimCommand = fc.AsyncCommand<Model, Real>;

function claim(tab: Tab): ClaimCommand {
  return {
    check: () => true,
    async run(model, real) {
      const outcome = await claimForReview(
        real.queueId,
        real.tabs[tab],
        "reports",
      );
      if (model.status === "pending") {
        expect(outcome).toBe("claimed");
        Object.assign(model, {
          status: "reviewing",
          holder: tab,
          claimedAt: model.clock,
        });
      } else {
        expect(outcome).toBe("already_taken");
      }
      await holdsTo(model, real);
    },
    toString: () => `Claim(${tab})`,
  };
}

function settle(model: Model, decision: ReviewDecision): void {
  Object.assign(model, {
    status: SETTLED[decision],
    holder: undefined,
    claimedAt: undefined,
    told: TOLD[decision],
  });
}

function resolve(tab: Tab, decision: ReviewDecision): ClaimCommand {
  return {
    check: () => true,
    async run(model, real) {
      const outcome = await resolveReview(
        real.queueId,
        real.tabs[tab],
        decision,
      );
      if (isOpen(model.status)) {
        expect(outcome).toBe("resolved");
        settle(model, decision);
      } else {
        expect(outcome).toBe("already_resolved");
      }
      await holdsTo(model, real);
    },
    toString: () => `Resolve(${tab}, ${decision})`,
  };
}

function resolveRace(
  decisions: readonly [ReviewDecision, ReviewDecision],
): ClaimCommand {
  return {
    check: () => true,
    async run(model, real) {
      const outcomes = await Promise.all([
        resolveReview(real.queueId, real.tabs.A, decisions[0]),
        resolveReview(real.queueId, real.tabs.B, decisions[1]),
      ]);
      if (isOpen(model.status)) {
        // One lands and one is told it was decided, in either order.
        expect(outcomes).toContain("resolved");
        expect(outcomes).toContain("already_resolved");
        const won = outcomes[0] === "resolved" ? 0 : 1;
        settle(model, decisions[won]);
        const row = await rowOf(real.queueId);
        expect(row.resolvedBy).toBe(real.tabs[won === 0 ? "A" : "B"]);
      } else {
        expect(outcomes).toStrictEqual([
          "already_resolved",
          "already_resolved",
        ]);
      }
      await holdsTo(model, real);
    },
    toString: () => `ResolveRace(A ${decisions[0]}, B ${decisions[1]})`,
  };
}

function advance(seconds: number): ClaimCommand {
  return {
    check: () => true,
    async run(model, real) {
      model.clock += seconds;
      vi.setSystemTime(model.clock * 1000);
      await holdsTo(model, real);
    },
    toString: () => `Advance(${String(seconds)})`,
  };
}

function sweep(): ClaimCommand {
  return {
    check: () => true,
    async run(model, real) {
      const { released } = await releaseStaleClaims();
      const isStale =
        model.status === "reviewing" &&
        model.claimedAt !== undefined &&
        model.claimedAt < model.clock - claimLeaseSeconds;
      expect(released).toBe(isStale ? 1 : 0);
      if (isStale) {
        Object.assign(model, {
          status: "pending",
          holder: undefined,
          claimedAt: undefined,
        });
      }
      await holdsTo(model, real);
    },
    toString: () => "Sweep",
  };
}

const tab = fc.constantFrom<Tab>("A", "B");
const decision = fc.constantFrom<ReviewDecision>(
  "approve",
  "remove",
  "quarantine",
);

/**
 * Steps around the lease's edge as often as anywhere else: a second
 * either side of it, the lease itself, and small steps.
 */
const seconds = fc.oneof(
  {
    arbitrary: fc.constantFrom(
      claimLeaseSeconds - 1,
      claimLeaseSeconds,
      claimLeaseSeconds + 1,
    ),
    weight: 3,
  },
  { arbitrary: fc.integer({ min: 1, max: 120 }), weight: 1 },
);

/**
 * A decision ends the lease's story (a settled row holds no claim), so
 * the lease's own steps are listed twice: a sequence then reaches a
 * claim, a wait and a sweep before a decision more often than not.
 */
const claimStep = tab.map(claim);
const advanceStep = seconds.map(advance);
const sweepStep = fc.constant(sweep());
const commands = fc.commands(
  [
    claimStep,
    claimStep,
    advanceStep,
    advanceStep,
    sweepStep,
    sweepStep,
    fc.tuple(tab, decision).map(([who, what]) => resolve(who, what)),
    fc.tuple(decision, decision).map(resolveRace),
  ],
  { maxCommands: 12 },
);

/**
 * A product reported up to the hiding threshold, so one row is queued and
 * its reporters are owed a notice when it is decided.
 */
async function queuedRow(): Promise<Real> {
  const productId = await makeProduct();
  const reporters: string[] = [];
  const threshold = reportersToHide("spam", moderationThresholds());
  for (let n = 0; n < threshold; n += 1) {
    const reporterId = await makeUser();
    reporters.push(reporterId);
    await fileReport(
      {
        reporterId,
        subjectType: "product",
        subjectId: productId,
        reason: "spam",
      },
      oweInCore,
      noPurge,
    );
  }
  const [queued] = await pendingReviewQueue();
  if (queued === undefined) throw new Error("nothing queued");
  return {
    queueId: queued.id,
    tabs: { A: await makeUser(), B: await makeUser() },
    reporters,
  };
}

/**
A whole second, so the model's clock and the stored one agree.
*/
const START_SECONDS = 1_800_000_000;

describe("the review claim lease, as a model (#549)", () => {
  beforeEach(() => {
    // Only Date: D1 and the pool keep their own timers.
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test.prop([commands], { seed: SEED, numRuns: RUNS })(
    "two tabs, the clock and the sweep keep one row honest",
    async (sequence) => {
      vi.setSystemTime(START_SECONDS * 1000);
      await resetSafetyTables();
      const real = await queuedRow();
      const model: Model = {
        status: "pending",
        holder: undefined,
        claimedAt: undefined,
        clock: START_SECONDS,
        told: "nobody",
      };
      await holdsTo(model, real);
      await fc.asyncModelRun(() => ({ model, real }), sequence);
    },
  );
});
