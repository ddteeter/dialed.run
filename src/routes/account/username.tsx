import { createFileRoute, useRouter } from "@tanstack/react-router";

import { HandleForm } from "../../modules/account/handles/components/HandleForm";
import {
  claimUsernameFn,
  usernameQuery,
} from "../../modules/account/functions";
import { requireSession } from "../../modules/auth/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import { SettingsSubPage } from "../../modules/onboarding/components/SettingsSubPage";

/**
 * Settings › Username (round 26 #7): the same field and rule as O0, and a
 * Save. The old handle is kept, so `/@old` says the runner changed their
 * name rather than pointing anywhere.
 */
export const Route = createFileRoute("/account/username")({
  loader: async ({ location }) => {
    await requireSession(location);
    const [account, bell] = await Promise.all([usernameQuery(), bellStateFn()]);
    return { username: account.username, bell };
  },
  component: UsernamePage,
});

function UsernamePage() {
  const { username, bell } = Route.useLoaderData();
  const router = useRouter();

  return (
    <BelledLayout {...bell}>
      {/* A row on Account, so back goes there (Round 62 · 361.2). */}
      <SettingsSubPage title="Username" back="account">
        <HandleForm
          carry="settings"
          initial={username}
          shown={username}
          onStale={() => void router.invalidate()}
          claim={claimUsernameFn}
          submitLabel="Save"
          pendingLabel="Saving"
          successMessage="Username saved."
        />
      </SettingsSubPage>
    </BelledLayout>
  );
}
