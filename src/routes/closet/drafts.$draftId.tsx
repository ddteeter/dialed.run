import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { requireSession } from "../../modules/auth/functions";
import { GarmentForm } from "../../modules/closet/components/GarmentForm";
import {
  DraftBack,
  RemoveDraft,
} from "../../modules/closet/drafts/components/DraftBack";
import { draftLink } from "../../modules/closet/client";
import {
  addDraftFn,
  closetNearbyFn,
  getDraftFn,
  removeDraftFn,
  removePhotoFn,
  uploadPhotoFn,
} from "../../modules/closet/functions";
import { linkReadQuery } from "../../modules/enrichment/functions";
import { viewerUnitsQuery } from "../../modules/feed/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import {
  bellStateFn,
  viewerZoneFn,
} from "../../modules/notifications/functions";
import { searchBrandsFn } from "../../modules/products/functions";
import { photoBlurStep } from "../../modules/safety/blur/components/PhotoBlur";

/**
 * One draft, opened (Design 390.4): F filled from its link; "Add to
 * closet" adds it and takes it off the list, and "Remove draft" under it
 * takes it off with nothing added (392).
 */
export const Route = createFileRoute("/closet/drafts/$draftId")({
  loader: async ({ location, params }) => {
    await requireSession(location);
    const [draft, nearby, units, bell, zone] = await Promise.all([
      getDraftFn({ data: { draftId: params.draftId } }),
      closetNearbyFn(),
      viewerUnitsQuery(),
      bellStateFn(),
      viewerZoneFn(),
    ]);
    return { draft, nearby, units, bell, zone };
  },
  component: DraftPage,
});

function DraftPage() {
  const loaded = Route.useLoaderData();
  const { draft, bell } = loaded;
  const navigate = useNavigate();
  return (
    <BelledLayout {...bell}>
      <GarmentForm
        heading="Add a piece"
        tempUnit={loaded.units.temp}
        back={<DraftBack />}
        afterSubmit={
          <RemoveDraft
            remove={() => removeDraftFn({ data: { draftId: draft.id } })}
            onRemoved={async () => {
              await navigate({
                to: "/closet/drafts",
                state: { draftRemoved: true },
              });
            }}
          />
        }
        rail={{ nearby: loaded.nearby, reread: closetNearbyFn }}
        initial={{ productUrl: draft.url }}
        link={draftLink(draft, linkReadQuery, loaded.zone)}
        save={async (garment) =>
          addDraftFn({ data: { draftId: draft.id, garment } })
        }
        onSaved={async () => {
          await navigate({ to: "/closet/drafts" });
        }}
        onBrandInput={(prefix) => {
          void searchBrandsFn({ data: { prefix } });
        }}
        submitLabel="Add to closet"
        pendingLabel="Adding"
        successMessage="Added to your closet."
        photo={{
          upload: uploadPhotoFn,
          remove: removePhotoFn,
          renderStep: photoBlurStep,
        }}
      />
    </BelledLayout>
  );
}
