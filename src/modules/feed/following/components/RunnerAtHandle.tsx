import type { ReactNode } from "react";

import type { OtherProfile as OtherProfileData } from "../profiles";
import type { ProfileAtHandle } from "../profiles";
import type { FollowAction, UnfollowAction } from "./Follow";
import { OtherProfile } from "./OtherProfile";
import { NoRunnerHere, RUNNER_GONE } from "./NoRunnerHere";

/**
 * H at `/feed/u/<handle>` (round 26 #7): the runner who holds the handle now, or — for
 * a handle somebody used to hold — "This runner changed their name." and
 * nothing more; for one whose runner's account was deleted, one nobody
 * ever held, or one whose runner the viewer may not see, "This runner
 * isn't here." (decision D-82; round 28 #11), so none can be told apart.
 * Never who they are now, and never a redirect: either would link the old
 * handle to the new one (decision D-56).
 *
 * The viewer's own handle never gets here; the route's `orHandlePage`
 * sends it to G.
 */
export function RunnerAtHandle({
  found,
  follow,
  unfollow,
  reportAffordanceFor,
}: Readonly<{
  found: Exclude<ProfileAtHandle, { kind: "own" }>;
  follow: FollowAction;
  unfollow: UnfollowAction;
  /**
   * W1's report control for the runner shown, composed by the route for
   * the reason `OtherProfile` gives — this module may not reach
   * `modules/safety`. A function, because only a found runner has one.
   */
  reportAffordanceFor: (profile: OtherProfileData) => ReactNode;
}>) {
  if (found.kind === "changed") {
    return <NoRunnerHere>This runner changed their username.</NoRunnerHere>;
  }
  if (found.kind === "gone") {
    return <NoRunnerHere>{RUNNER_GONE}</NoRunnerHere>;
  }
  return (
    <OtherProfile
      profile={found.profile}
      followedAt={found.followedAt}
      follow={follow}
      unfollow={unfollow}
      reportAffordance={reportAffordanceFor(found.profile)}
    />
  );
}
