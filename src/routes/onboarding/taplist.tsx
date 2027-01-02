import { createFileRoute } from "@tanstack/react-router";

import { useLeaveChanged } from "../../lib/browser/use-leave-changed";
import { requireSession } from "../../modules/auth/functions";
import { addFromTapListFn } from "../../modules/closet/functions";
import { TapListForm } from "../../modules/onboarding/components/TapListForm";
import { starterListQuery } from "../../modules/onboarding/functions";
import { OnboardingProgress, OnboardingShell, Page } from "../../ui";

/**
 * Screen O3. The list arrives already ordered for this runner's climate
 * band — see `starter-list.ts` for why the sort happens server-side.
 */
// fallow-ignore-next-line code-duplication -- two steps of one flow are the same route by mandate: createFileRoute + requireSession + one loader call + Page + a component, which is exactly what server-functions-are-glue requires a route to be, and the branching that would make them differ is what it forbids
export const Route = createFileRoute("/onboarding/taplist")({
  beforeLoad: ({ location }) => requireSession(location),
  loader: async () => ({ starter: await starterListQuery() }),
  component: TapListPage,
});

function TapListPage() {
  const { starter } = Route.useLoaderData();
  const leaveChanged = useLeaveChanged();
  // Both Next and Skip land on P2.5, which is itself skippable — the flow
  // is a chain of offers, not a funnel with a gate in it.
  // Saved hands back the navigation, so Save keeps working until P2.5 is
  // up (#1254); Skip is a press with nothing to wait on.
  const next = () => leaveChanged({ to: "/onboarding/name" });
  const done = () => {
    void next();
  };

  return (
    <OnboardingShell>
      <Page
        title="Start your closet"
        kicker={<OnboardingProgress at="tapList" />}
        width="step"
      >
        <TapListForm
          entries={starter.entries}
          fold={starter.fold}
          saveTapList={addFromTapListFn}
          onSaved={next}
          onSkip={done}
        />
      </Page>
    </OnboardingShell>
  );
}
