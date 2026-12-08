import { createFileRoute, useNavigate } from "@tanstack/react-router";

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
    };
  },
  // Round 55 · 185: the missing thing named, in its own column.
  notFoundComponent: RunNotFoundPage,
  component: RunDetailPage,
});

function RunDetailPage() {
  const { run, units, bell, removals } = Route.useLoaderData();
  const navigate = useNavigate();

  return (
    <BelledLayout {...bell}>
      {/* Heard with its day, drawn as the board draws it (#1634 A21). */}
      <Page title={<RunTitle run={run} />}>
        {/* R-140: an entry the Desk removed, in its place. */}
        <RunRemovals removals={removals} />
        <RunDetail
          run={run}
          units={units}
          actions={{
            setConditions: didSetRunConditionsFn,
            retryWeather: didRetryRunWeatherFn,
          }}
        />
        <DeleteRun
          runId={run.id}
          deleteRun={deleteRunFn}
          onDeleted={async () => {
            await navigate({ to: "/runs" });
          }}
        />
      </Page>
    </BelledLayout>
  );
}
