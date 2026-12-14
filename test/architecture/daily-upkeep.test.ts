import { describe, expect, it } from "vitest";

import queuesSource from "../../src/modules/dispatch/queues.ts?raw";
import scheduledSource from "../../src/modules/dispatch/scheduled.ts?raw";
import serverSource from "../../src/server.ts?raw";
import { withoutComments } from "./source-text";

/**
 * The firings' jobs from other modules are the dispatch's own imports
 * (design 253): account deletion's purge (task 126, ACC-9), the data
 * export's sweep (ACC-10), the handle re-ask (task 126 PR B), the product
 * link a confirmation owes (design 133), the auth rows' and the answered
 * access requests' sweeps, and the copyright holds' (D-130). The dead
 * invite claims' sweep is called straight from the daily firing.
 * `handleScheduled` spreads what a test hands it over them, so every test
 * of a firing can replace one. What no test of a firing can see is the
 * wiring of the real ones, so it is read from the source here. Without it,
 * a job dropped from `liveUpkeep` never runs, and every test that hands in
 * a fake still passes.
 *
 * `src/server.ts` cannot be imported by a test (it pulls TanStack Start's
 * server entry), so it is read the same way: it hands in only the two speed
 * checks, which read the route names this tree could have written.
 */
describe("the firings and the queue get their jobs from the dispatch", () => {
  it("imports each module's job through its door and runs it unless a test replaces it", () => {
    const code = withoutComments(scheduledSource);
    for (const line of [
      'import { forgetAnsweredRequests, forgetDeadClaims } from "../account/access";',
      'import { checkTooLargeExports, sweepExports } from "../account/export-build";',
      'import { rescreenHandlesFromEnv } from "../account/handles";',
      'import { livePurgeDeps, purgeDueAccounts } from "../account/purge";',
      'import { forgetMaker } from "../products";',
      'import { linkTypedGarments } from "../closet";',
      'import { backfillGenders } from "../closet/genders";',
      'import { sweepCopyrightHolds } from "../feed/moderation";',
    ]) {
      expect(code).toContain(line);
    }
    expect(code).toMatch(
      /import \{\s*sweepExpiredAuthRows,\s*sweepExpiredCounts,\s*sweepExpiredStates,\s*\} from "\.\.\/auth\/expired-rows";/u,
    );
    expect(code).toMatch(
      /const liveUpkeep: Upkeep = \{\s*purgeAccounts: \(anomalies\) =>\s*purgeDueAccounts\(anomalies, livePurgeDeps\(\{ forgetMaker \}\)\),\s*sweepExports,\s*rescreenHandles: rescreenHandlesFromEnv,\s*linkProducts: linkTypedGarments,\s*sweepAuthRows: sweepExpiredAuthRows,\s*forgetAnsweredRequests,\s*sweepCopyrightHolds,\s*\};/u,
    );
    expect(code).toContain(
      "const upkeep: Upkeep = { ...liveUpkeep, ...options?.upkeep };",
    );
  });

  it("runs the export's consumers unless a test hands in its own", () => {
    const code = withoutComments(queuesSource);
    expect(code).toMatch(
      /import \{\s*exportConsumersFromEnv,\s*type ExportConsumers,\s*\} from "\.\.\/account\/export-build";/u,
    );
    expect(code).toContain(
      "await (exports ?? exportConsumersFromEnv()).batch(batch);",
    );
    expect(code).toContain(
      "await (exports ?? exportConsumersFromEnv()).deadLetters(batch);",
    );
  });

  it("has the Worker entry hand in the speed checks and the link opens' rollup, and nothing else", () => {
    const code = withoutComments(serverSource);
    // The speed checks (design 165): `ops`'s own, handed in because they
    // judge only the route names this tree has (SA-M34), and because they
    // read Cloudflare's Analytics Engine SQL API with the account token.
    // That second reason is the rule: a job that reads the Cloudflare API
    // with the account token is handed in here, so a test of a firing
    // never calls it; every other job is the dispatch's own (design 253).
    // The link opens' rollup (design 364) is handed in for that reason.
    expect(code).toMatch(
      /import \{[^}]*\bdailySpeed,\s*hourlySpeed,[^}]*\} from "\.\/modules\/ops\/speed";/u,
    );
    expect(code).toMatch(
      /handleScheduled\(controller, \{\s*upkeep: \{\s*rollupLinkOpens: liveLinkOpensRollup,\s*speed: \(today, anomalies\) =>\s*dailySpeed\(today, anomalies, speedDigestDepsFromEnv\(isKnownRoute\)\),\s*speedHourly: \(now, report\) =>\s*hourlySpeed\(now, report, hourlySpeedDepsFromEnv\(isKnownRoute\)\),\s*\},\s*\}\)/u,
    );
    expect(code).toContain(
      "const isKnownRoute = knownRoutes(() => createRouter({ routeTree }));",
    );
    expect(code).toContain("await handleQueueBatch(batch);");
  });
});
