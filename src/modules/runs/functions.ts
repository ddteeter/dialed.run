/**
 * Server-fn glue (auth's pattern — see modules/auth/functions.ts): imported
 * directly by route files, never re-exported from index.ts, so the barrel
 * stays loadable in the vitest workers pool without pulling in TanStack
 * Start's virtual server entry.
 *
 * Nothing here decides anything (R-41). A file that imports
 * `@tanstack/react-start` cannot be imported by a test, so it cannot be
 * mutation tested — which makes it the wrong place for a branch, a schema
 * or a refusal. Those live in `./inputs`, `./imports`, `./service` and
 * `./strava/*`, and this reads cookies and the request URL, calls them,
 * and returns what they say. `test/architecture/server-functions-are-glue`
 * enforces it.
 */
import { createServerFn } from "@tanstack/react-start";
import { deleteCookie, getCookie } from "@tanstack/react-start/server";

import { requireUserId } from "../auth";
import { deleteRun } from "../feed";
import { purgePublicPagesFor } from "../ops/public-web";
import { attachObservation, recordManualObservation } from "../weather";
import { coreDb } from "./core-db";
import { getImportOutcome, startFileUpload } from "./imports";
import {
  garminImportInput,
  importIdInput,
  importUploadFrom,
  manualRunInput,
  retimeRunInput,
  runIdInput,
  runListInput,
  conditionsBandInput,
  stravaCallbackInput,
  disconnectStravaInput,
} from "./inputs";
import { getRunSummary } from "./ops";
import {
  countRuns,
  saveManualRun,
  retimeRun,
  didRetryRunWeather,
  didSetRunConditions,
  listRunPage,
} from "./service";
import { env, primaryCoreDb, waitUntil } from "../../env";
import { oweInCore } from "../ops/outbox";
import { captureException } from "../ops/sentry";
import { stravaApiFromEnv, stravaConfigFromEnv } from "./strava";
import { garminConfigFor } from "./garmin";
import { garminPicker, importGarminActivity } from "./garmin";
import {
  connectFromCallback,
  disconnectStravaAndTell,
  readStateCookie,
  STRAVA_STATE_COOKIE,
  STRAVA_STATE_COOKIE_CLEAR,
  stravaStatusOf,
} from "./strava";

/**
The weather module's two writes, as the run rules take them.
*/
const weather = {
  attach: attachObservation,
  record: recordManualObservation,
};

export const submitManualRun = createServerFn({ method: "POST" })
  .validator((data: unknown) => manualRunInput().parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    const { idempotencyKey, ...draft } = data;
    return saveManualRun(primaryCoreDb(), userId, draft, idempotencyKey, {
      attach: attachObservation,
      keepAlive: waitUntil,
      report: captureException,
    });
  });

export const startFileImport = createServerFn({ method: "POST" })
  .validator(importUploadFrom)
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return startFileUpload(
      primaryCoreDb(),
      env.IMPORTS,
      env.IMPORTS_QUEUE,
      {
        userId,
        filename: data.file.name,
        bytes: await data.file.arrayBuffer(),
        idempotencyKey: data.idempotencyKey,
      },
      captureException,
    );
  });

// ---- Import from Garmin (plan 160, phase 1) ---------------------------
//
// The owner's alone: `garminConfigFor` decides, from the bindings.

export const isGarminImportEnabledFn = createServerFn({
  method: "GET",
}).handler(async () => {
  const userId = await requireUserId();
  return garminConfigFor(env, userId) !== undefined;
});

export const getGarminPickerFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const userId = await requireUserId();
    return garminPicker(
      {
        db: primaryCoreDb(),
        config: garminConfigFor(env, userId),
        report: captureException,
      },
      userId,
    );
  },
);

export const importGarminActivityFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => garminImportInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return importGarminActivity(
      {
        db: primaryCoreDb(),
        config: garminConfigFor(env, userId),
        report: captureException,
        importBucket: env.IMPORTS,
        queue: env.IMPORTS_QUEUE,
      },
      userId,
      data,
    );
  });

export const getImportOutcomeFn = createServerFn({ method: "GET" })
  .validator(importIdInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return getImportOutcome(coreDb(), userId, data.importId);
  });

export const getRunSummaryFn = createServerFn({ method: "GET" })
  .validator(runIdInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return getRunSummary(coreDb(), userId, data.runId);
  });

export const listRunSummariesFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => runListInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return listRunPage(coreDb(), userId, data.show);
  });

export const didSetRunConditionsFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => conditionsBandInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return didSetRunConditions(coreDb(), weather, userId, data.runId, data);
  });

export const didRetryRunWeatherFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => runIdInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return didRetryRunWeather(coreDb(), weather, userId, data.runId);
  });

export const retimeRunFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => retimeRunInput().parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return retimeRun(primaryCoreDb(), weather, userId, data);
  });
// ---- Strava connect/disconnect (102 §6) ------------------------------
//
// Credentials don't exist yet (CLAUDE.md law 5): `stravaConfigFromEnv()`
// returns undefined until a human sets STRAVA_CLIENT_ID/SECRET via
// `wrangler secret`, and every function below degrades cleanly when it does.

export const getStravaStatusFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const userId = await requireUserId();
    return {
      configured: stravaConfigFromEnv() !== undefined,
      ...(await stravaStatusOf(coreDb(), userId)),
      runCount: await countRuns(coreDb(), userId),
    };
  },
);

// The connect button's nonce and redirect are `routes/runs/strava-connect`,
// a server route, because the official button is a link (STR-7).

export const completeStravaConnectFn = createServerFn({ method: "POST" })
  .validator(stravaCallbackInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    const { nonce, from } = readStateCookie(getCookie(STRAVA_STATE_COOKIE));
    deleteCookie(STRAVA_STATE_COOKIE, STRAVA_STATE_COOKIE_CLEAR);
    const result = await connectFromCallback(
      primaryCoreDb(),
      stravaApiFromEnv(),
      userId,
      { ...data, expectedState: nonce },
      captureException,
    );
    // Where Try again goes back to (round 39 #66): P3, or T1.
    return { result, from };
  });

export const disconnectStravaFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => disconnectStravaInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    // The revoke goes on the queue, so this returns as soon as the local
    // row is gone rather than waiting on Strava. The confirmation email is
    // owed in the delete's batch (legal-readiness C3).
    await disconnectStravaAndTell(
      primaryCoreDb(),
      stravaConfigFromEnv() === undefined ? undefined : env.IMPORTS_QUEUE,
      userId,
      captureException,
      oweInCore,
      data,
    );
  });

/**
Task 128 · SAF-3: the run, its entry, its photos and its upload.
*/
export const deleteRunFn = createServerFn({ method: "POST" })
  .validator(runIdInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await deleteRun(
      primaryCoreDb(),
      userId,
      data.runId,
      captureException,
      purgePublicPagesFor(userId),
    );
  });
