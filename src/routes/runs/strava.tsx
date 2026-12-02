import { createFileRoute, useRouter } from "@tanstack/react-router";

import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import { withBell } from "../../modules/notifications/client";
import { StravaConnect } from "../../modules/runs/strava/components/StravaConnect";
import {
  disconnectStravaFn,
  getStravaStatusFn,
} from "../../modules/runs/functions";
import { tryAgainSearch } from "../../lib/strava-origin";
import { Page } from "../../ui";

export const Route = createFileRoute("/runs/strava")({
  staticData: { title: "Strava" },
  // `again`: back from a refused receipt's Try again (round 39 #66).
  validateSearch: tryAgainSearch,
  loader: async () => withBell(getStravaStatusFn(), bellStateFn()),
  component: StravaPage,
});

function StravaPage() {
  const { data: strava, bell } = Route.useLoaderData();
  const { again } = Route.useSearch();
  const router = useRouter();

  return (
    <BelledLayout {...bell}>
      <Page title="Strava" width="column" focusTitle={again === true}>
        <StravaConnect
          configured={strava.configured}
          status={strava}
          runCount={strava.runCount}
          disconnect={disconnectStravaFn}
          onStale={() => void router.invalidate()}
        />
      </Page>
    </BelledLayout>
  );
}
