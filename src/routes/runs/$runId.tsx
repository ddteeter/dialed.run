import { createFileRoute } from "@tanstack/react-router";

import { useLeaveChanged } from "../../lib/browser/use-leave-changed";
import { nowSeconds } from "../../lib/now";
import { requireSession } from "../../modules/auth/functions";
import { viewerUnitsQuery } from "../../modules/feed/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import { RunNotFoundPage } from "../../named-not-found";
import { DeleteRun } from "../../modules/runs/components/DeleteRun";
import { RunRemovals } from "../../modules/safety/takedowns/components/RunRemovals";
import { runRemovalsQuery } from "../../modules/safety/functions";
import { RunDetail, RunTitle } from "../../modules/runs/components/RunDetail";
import {
  deleteRunFn,
  getRunSummaryFn,
  didRetryRunWeatherFn,
  didSetRunConditionsFn,
} from "../../modules/runs/functions";
import { beforeItsEntry, runOrNotFound } from "../../modules/runs/client";
import { Page } from "../../ui";

export const Route = createFileRoute("/runs/$runId")({
  beforeLoad: ({ location }) => requireSession(location),
  loader: async ({ params }) => {
    const [run, units, bell, removals] = await Promise.all([
      getRunSummaryFn({ data: { runId: params.runId } }),
      viewerUnitsQuery(),
      bellStateFn(),
      runRemovalsQuery({ data: { runId: params.runId } }),
    ]);
    return {
      run: beforeItsEntry(runOrNotFound(run)),
      units,
      bell,
      removals,
      // Read once here, so the server and the browser agree on the year.
      now: nowSeconds(),
    };
  },
  notFoundComponent: RunNotFoundPage,
  component: RunDetailPage,
});

function RunDetailPage() {
  const { run, units, bell, removals, now } = Route.useLoaderData();
  const leaveChanged = useLeaveChanged();

  return (
    <BelledLayout {...bell}>
      {/* Heard with its day, drawn as the board draws it (#1634 A21). */}
      <Page title={<RunTitle run={run} now={now} />}>
        {/* R-140: what the Desk took off this run, an entry or a photo. */}
        <RunRemovals removals={removals} />
        <RunDetail
          run={run}
          units={units}
          now={now}
          actions={{
            setConditions: didSetRunConditionsFn,
            retryWeather: didRetryRunWeatherFn,
          }}
        />
        <DeleteRun
          runId={run.id}
          deleteRun={deleteRunFn}
          onDeleted={async () => {
            await leaveChanged({ to: "/runs" });
          }}
        />
      </Page>
    </BelledLayout>
  );
}
