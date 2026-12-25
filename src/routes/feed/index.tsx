import { createFileRoute } from "@tanstack/react-router";

import { ConfirmEmailBand } from "../../modules/account/verification/components/ConfirmEmailBand";
import {
  ownAccountQuery,
  resendConfirmationFn,
} from "../../modules/account/functions";
import { getSession } from "../../modules/auth/functions";
import { Feed } from "../../modules/feed/following/components/Feed";
import {
  compactConditionsQuery,
  feedConditionsQuery,
  followingFeedQuery,
  setUsefulAction,
  unjudgedRunCountQuery,
  viewerUnitsQuery,
  yourConditionsQuery,
} from "../../modules/feed/functions";
import {
  feedSearch,
  lineOrNothing,
  requireSignedIn,
} from "../../modules/feed/client";
import { geolocate } from "../../modules/onboarding/client";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import {
  lookUpCityFn,
  saveConditionsCityAction,
} from "../../modules/onboarding/functions";
import { nowSeconds } from "../../lib/now";

export const Route = createFileRoute("/feed/")({
  staticData: { title: "Feed" },
  // Back from an entry its owner deleted (#1633 A3).
  validateSearch: feedSearch,
  beforeLoad: async ({ location }) => {
    requireSignedIn(await getSession(), location);
  },
  loader: async () => {
    // E1's compact line is not awaited (owner, 2026-11-30): the reading
    // for now can cost a provider call (design 306), so the feed renders
    // without it and the line streams in.
    const compact = lineOrNothing(compactConditionsQuery());
    const [page, units, unjudgedCount, bell, { home }, account] =
      await Promise.all([
        followingFeedQuery({ data: { cursor: undefined } }),
        viewerUnitsQuery(),
        unjudgedRunCountQuery(),
        bellStateFn(),
        feedConditionsQuery(),
        ownAccountQuery(),
      ]);
    // Read once here, so the server and the browser render the same
    // "2h ago" rather than two clocks disagreeing across an hour.
    return {
      page,
      units,
      unjudgedCount,
      bell,
      home,
      account,
      compact,
      now: nowSeconds(),
    };
  },
  component: FeedPage,
});

function FeedPage() {
  const { page, units, unjudgedCount, bell, home, account, compact, now } =
    Route.useLoaderData();
  const { deleted } = Route.useSearch();

  return (
    <BelledLayout {...bell}>
      <Feed
        items={page.items}
        nextCursor={page.nextCursor}
        loadPage={followingFeedQuery}
        followeeCount={page.followeeCount}
        now={now}
        units={units}
        unjudgedCount={unjudgedCount}
        compact={compact}
        setUseful={setUsefulAction}
        entryDeleted={deleted}
        confirmBand={(announce) => (
          <ConfirmEmailBand
            account={account}
            resend={resendConfirmationFn}
            announce={announce}
          />
        )}
        conditions={{
          home,
          locate: geolocate,
          conditionsFor: yourConditionsQuery,
          lookUpCity: lookUpCityFn,
          saveCity: saveConditionsCityAction,
        }}
      />
    </BelledLayout>
  );
}
