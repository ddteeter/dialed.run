import {
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";

import { OnboardingHandle } from "../../modules/account/handles/components/OnboardingHandle";
import {
  claimUsernameFn,
  keepPlaceholderFn,
  renameNoticeQuery,
} from "../../modules/account/functions";
import { requireSession } from "../../modules/auth/functions";
import { OnboardingShell, Page } from "../../ui";

/**
 * O0 · pick a handle (round 26 #7), the first step of onboarding for email
 * and Google alike. `/` sends a signed-in runner with no handle here before
 * anything else; Next goes on to O1. A runner a moderator renamed is sent
 * here too, once, for the re-pick (ACC-12; round 27 #16), and goes home.
 */
export const Route = createFileRoute("/onboarding/handle")({
  loader: async ({ location }) => {
    await requireSession(location);
    return renameNoticeQuery();
  },
  component: HandlePage,
});

function HandlePage() {
  const { notice, current } = Route.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();

  return (
    <OnboardingShell>
      <Page width="step">
        <OnboardingHandle
          notice={notice}
          current={current}
          claim={claimUsernameFn}
          keep={keepPlaceholderFn}
          onFirstHandle={() => navigate({ to: "/onboarding/calibrate" })}
          onRepicked={() => navigate({ to: "/" })}
          onStale={() => void router.invalidate()}
        />
      </Page>
    </OnboardingShell>
  );
}
