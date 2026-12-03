import {
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useState } from "react";

import { requireSession } from "../../modules/auth/functions";
import { BulkPaste } from "../../modules/closet/drafts/components/BulkPaste";
import { bulkPasteActions, listDraftsFn } from "../../modules/closet/functions";
import { PasteFirst } from "../../modules/onboarding/components/PasteFirst";
import {
  nameGarmentFn,
  namingOfferQuery,
  namingSuggestionsQuery,
} from "../../modules/onboarding/functions";
import { OnboardingProgress, OnboardingShell, Page } from "../../ui";

/**
 * Screen P2.5, between the tap list and P3: led by bulk paste (Design
 * 390.5), with design §AC's naming one tap away. Skippable, never
 * blocking, and it never reappears: the closet nudge is the only
 * follow-up.
 */
export const Route = createFileRoute("/onboarding/name")({
  beforeLoad: ({ location }) => requireSession(location),
  loader: offerAndDrafts,
  component: NamePage,
});

/**
The tap list's pieces to name, and the drafts a paste has made, at once.
*/
async function offerAndDrafts() {
  const [offer, drafts] = await Promise.all([
    namingOfferQuery(),
    listDraftsFn(),
  ]);
  return { offer, drafts };
}

function NamePage() {
  const loaded = Route.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();
  const [suggestions, setSuggestions] = useState<{
    brands: string[];
    models: string[];
  }>({ brands: [], models: [] });

  return (
    <OnboardingShell>
      <Page
        title="What do you run in?"
        kicker={<OnboardingProgress at="tapList" />}
        width="step"
      >
        <PasteFirst
          bulk={(onDrafts) => (
            <BulkPaste
              initial={loaded.drafts}
              {...bulkPasteActions}
              onDrafts={onDrafts}
              intro={
                <p className="m-0 text-lead">
                  Paste the links to the pieces you wear most, one per line.
                </p>
              }
            />
          )}
          initialDrafts={loaded.drafts.drafts.length}
          naming={{
            offer: loaded.offer,
            nameGarment: nameGarmentFn,
            onStale: () => void router.invalidate(),
            brandOptions: suggestions.brands,
            modelOptions: suggestions.models,
            onBrandInput: (brand) => {
              void namingSuggestionsQuery({ data: { brand } }).then(
                setSuggestions,
              );
            },
          }}
          onDone={() => {
            void navigate({ to: "/onboarding/done" });
          }}
        />
      </Page>
    </OnboardingShell>
  );
}
