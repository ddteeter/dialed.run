import { createFileRoute, useRouter } from "@tanstack/react-router";

import { useLeaveChanged } from "../../../lib/browser/use-leave-changed";
import { HandleForm } from "../../../modules/account/handles/components/HandleForm";
import { claimUsernameFn } from "../../../modules/account/functions";
import { requireSession } from "../../../modules/auth/functions";
import {
  geolocate,
  settingsSectionOrNotFound,
} from "../../../modules/onboarding/client";
import { BelledLayout } from "../../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../../modules/notifications/functions";
import { SettingsSectionPage } from "../../../modules/onboarding/components/SettingsSubPage";
import {
  lookUpCityFn,
  markPrivacySeenFn,
  saveCalibrationFn,
  saveSharingFn,
  saveUnitsFn,
  setCountInTotalsFn,
  setPublicProfileFn,
  settingsSubPageData,
} from "../../../modules/onboarding/functions";

/**
 * A settings sub-page: Units, Privacy or How you run. An unknown section
 * is X1.
 */
export const Route = createFileRoute("/onboarding/settings/$section")({
  // Signed in first: a signed-out visitor to a bad section is sent to
  // log in, not told the page does not exist.
  beforeLoad: ({ location }) => requireSession(location),
  loader: async ({ params, context }) => {
    const section = settingsSectionOrNotFound(params.section);
    return {
      section,
      // Whether the address is confirmed picks the totals switch's lines
      // (round 38 #61d); the session it already read says so.
      isVerified: context.user.emailVerified,
      ...(await settingsSubPageData(bellStateFn())),
    };
  },
  component: SectionPage,
});

function SectionPage() {
  const { section, current, isVerified, bell } = Route.useLoaderData();
  const leaveChanged = useLeaveChanged();
  const router = useRouter();

  return (
    <BelledLayout {...bell}>
      <SettingsSectionPage
        section={section}
        current={current}
        isVerified={isVerified}
        saveUnits={saveUnitsFn}
        saveSharing={saveSharingFn}
        saveCountInTotals={setCountInTotalsFn}
        savePublicProfile={setPublicProfileFn}
        onStale={() => void router.invalidate()}
        markPrivacySeen={() => markPrivacySeenFn({ data: {} })}
        calibrate={{
          locate: geolocate,
          lookUpCity: lookUpCityFn,
          saveCalibration: saveCalibrationFn,
          // Back to Settings, never on into onboarding (#1134).
          onSaved: () => leaveChanged({ to: "/onboarding/settings" }),
        }}
        pickUsername={(onClaimed) => (
          // Settings › Username's form and words, in Privacy's sheet
          // (round 42 #92).
          <HandleForm
            claim={claimUsernameFn}
            onStale={() => void router.invalidate()}
            submitLabel="Save"
            pendingLabel="Saving"
            successMessage="Username saved."
            onClaimed={onClaimed}
            carry="settings"
          />
        )}
      />
    </BelledLayout>
  );
}
