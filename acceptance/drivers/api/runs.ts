/**
 * The runs port over the runs and feed modules' service layers, the way
 * their server functions' handlers call them: R1's `submitManualRun` and
 * the runs list's `listRunSummariesFn` (`src/modules/runs/functions.ts`),
 * A2's `attachKitAction` and A3's `submitVerdictAction`
 * (`src/modules/feed/functions.ts`). Each write parses with the same input
 * schema, then calls the same service function, as the signed-up runner.
 *
 * Deep imports (design 282's debt): `saveManualRun` and `listRunPage`
 * (`src/modules/runs/service.ts:233`, `:508`), `manualRunInput` and
 * `runListInput` (`src/modules/runs/inputs.ts`), `RUNS_LISTED`
 * (`src/modules/runs/run-months.ts:7`), and `attachKitInput` and
 * `submitVerdictInput` (`src/modules/feed/inputs.ts`). They clear at
 * P1's `ops.ts`.
 */
import {
  type Audience,
  attempt,
  type KitView,
  type RunsPort,
  type RunView,
} from "../../dsl";
import { coreDb, primaryCoreDb } from "../../../src/env";
import {
  type Audience as StoredAudience,
  type WritableAudience,
  writableAudienceOf,
} from "../../../src/lib/contracts";
import { newUlid } from "../../../src/lib/ids";
import {
  attachKit,
  entryDetailForViewer,
  submitVerdict,
} from "../../../src/modules/feed/entries";
import {
  attachKitInput,
  submitVerdictInput,
} from "../../../src/modules/feed/inputs";
import { attachContext, prefillForRun } from "../../../src/modules/feed/ops";
import { purgePublicPagesFor } from "../../../src/modules/ops/public-web";
import { captureException } from "../../../src/modules/ops/sentry";
import { manualRunInput, runListInput } from "../../../src/modules/runs/inputs";
import { RUNS_LISTED } from "../../../src/modules/runs/run-months";
import { getRunSummary, saveHealthRun } from "../../../src/modules/runs/ops";
import {
  listRunPage,
  type RunSummary,
  saveManualRun,
} from "../../../src/modules/runs/service";
import { attachObservation } from "../../../src/modules/weather";
import { refusalOf } from "./refusals";
import { verdictOf } from "./verdicts";

/**
 * The audience each of the DSL's words stores, as A3's radiogroup sends
 * it. `test/acceptance/vocabulary.test.ts` checks each against
 * `audienceWord`, the product's own reading of the same table.
 */
export const AUDIENCE_OF = {
  private: "private",
  shared: "runners",
  public: "world",
} as const satisfies Record<Audience, WritableAudience>;

/**
A stored audience in the DSL's words, as D draws it.
*/
function audienceOf(stored: StoredAudience): Audience {
  const words = {
    private: "private",
    runners: "shared",
    world: "public",
  } as const satisfies Record<WritableAudience, Audience>;
  return words[writableAudienceOf(stored)];
}

/**
What R1's form always sends, since the DSL's run has no title.
*/
const TITLE = "Morning run";

const METRES_PER_KM = 1000;
const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;

function runOf(summary: RunSummary): RunView {
  return {
    runId: summary.id,
    distanceKm: summary.distanceM / METRES_PER_KM,
    minutes: summary.durationS / SECONDS_PER_MINUTE,
    verdict: verdictOf(summary.verdict),
  };
}

async function kitFor(
  kitId: string,
  viewerId: string,
): Promise<KitView | undefined> {
  const kit = await entryDetailForViewer(kitId, viewerId);
  return (
    kit && {
      kitId: kit.id,
      runId: kit.runId,
      handle: kit.authorUsername,
      audience: audienceOf(kit.audience),
      verdict: verdictOf(kit.verdict),
      pieceIds: kit.items.map(({ itemId }) => itemId),
    }
  );
}

export function runsPort(userId: string): RunsPort {
  return {
    logRun: (input) =>
      attempt(async () => {
        const data = manualRunInput().parse({
          title: TITLE,
          startedAt: Date.parse(input.startedAt) / MS_PER_SECOND,
          durationS: input.minutes * SECONDS_PER_MINUTE,
          distanceM: input.distanceKm * METRES_PER_KM,
          // The key R1 mints as it mounts (law 8b, #1409).
          idempotencyKey: newUlid(),
        });
        // submitManualRun's handler, as it reads.
        const { idempotencyKey, ...draft } = data;
        const attaching: Promise<unknown>[] = [];
        const created = await saveManualRun(
          primaryCoreDb(),
          userId,
          draft,
          idempotencyKey,
          {
            attach: attachObservation,
            keepAlive: (work) => {
              attaching.push(work);
            },
            report: captureException,
          },
        );
        // The handler lets the weather land after it answers; the runner
        // is on to the kit by then. Here the next step reads it, so the
        // run's weather lands first.
        await Promise.all(attaching);
        return { runId: created.id };
      }, refusalOf),
    sendWorkout: (workout) =>
      attempt(async () => {
        const sentId = newUlid();
        const attaching: Promise<unknown>[] = [];
        // `/v1/runs/health`'s handler, as it reads: only the app has it.
        const saved = await saveHealthRun(
          primaryCoreDb(),
          userId,
          {
            startedAt: Date.parse(workout.startedAt) / MS_PER_SECOND,
            durationS: workout.minutes * SECONDS_PER_MINUTE,
            distanceM: workout.distanceKm * METRES_PER_KM,
            indoor: workout.indoor,
            externalId: workout.workoutId,
          },
          sentId,
          {
            attach: attachObservation,
            keepAlive: (work) => {
              attaching.push(work);
            },
            report: captureException,
          },
        );
        await Promise.all(attaching);
        if (saved.state === "over-limit") {
          throw new Error("the day's Health runs are used up");
        }
        const { id, deduplicated } = saved.run;
        return { runId: id, wasThere: deduplicated };
      }, refusalOf),
    openRun: async (runId) => {
      const run = await getRunSummary(coreDb(), userId, runId);
      return (
        run && {
          ...runOf(run),
          indoor: run.indoor,
          fromHealth: run.source === "health",
        }
      );
    },
    picker: async (runId) => {
      const context = await attachContext(userId, runId);
      return (
        context && {
          pieceIds: context.groups.flatMap(({ items }) =>
            items.map(({ id }) => id),
          ),
          kitId: context.entryId,
        }
      );
    },
    suggested: async (runId) => {
      const near = await prefillForRun(userId, runId);
      return near?.itemIds;
    },
    openKit: (kitId) => kitFor(kitId, userId),
    wear: (runId, pieceIds) =>
      attempt(async () => {
        // A2 mints its key as it mounts (design 321).
        const data = attachKitInput.parse({
          runId,
          itemIds: pieceIds,
          idempotencyKey: newUlid(),
        });
        const kitId = await attachKit({ userId, ...data });
        return { kitId };
      }, refusalOf),
    giveVerdict: (kitId, verdict, audience, flags = []) =>
      attempt(async () => {
        // A3 sends back the revision its loader read (design 321).
        const opened = await entryDetailForViewer(kitId, userId);
        const data = submitVerdictInput.parse({
          entryId: kitId,
          seenRevision: opened?.revision ?? 0,
          verdict,
          audience: AUDIENCE_OF[audience],
          tags: [],
          itemFlags: flags.map(({ pieceId, flag }) => ({
            itemId: pieceId,
            flag,
          })),
        });
        await submitVerdict({ userId, ...data }, purgePublicPagesFor(userId));
      }, refusalOf),
    history: async () => {
      const data = runListInput.parse({ show: RUNS_LISTED });
      const page = await listRunPage(coreDb(), userId, data.show);
      return page.runs.map((summary) => runOf(summary));
    },
  };
}
