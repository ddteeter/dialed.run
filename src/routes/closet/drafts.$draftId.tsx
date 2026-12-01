import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { requireSession } from "../../modules/auth/functions";
import { GarmentForm } from "../../modules/closet/components/GarmentForm";
import { DraftBack } from "../../modules/closet/drafts/components/DraftBack";
import { assertDrafted, draftLink, draftOf } from "../../modules/closet/client";
import {
  addDraftFn,
  closetNearbyFn,
  listDraftsFn,
  removeDraftFn,
  removePhotoFn,
  uploadPhotoFn,
} from "../../modules/closet/functions";
import { linkReadQuery } from "../../modules/enrichment/functions";
import { viewerUnitsQuery } from "../../modules/feed/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import { searchBrandsFn } from "../../modules/products/functions";
import { photoBlurStep } from "../../modules/safety/blur/components/PhotoBlur";

/**
 * One draft, opened (Design 390.4): F filled from its link, and "Add
 * piece" adds it and takes it off the list.
 */
export const Route = createFileRoute("/closet/drafts/$draftId")({
  loader: async ({ location, params }) => {
    await requireSession(location);
    const [drafts, nearby, units, bell] = await Promise.all([
      listDraftsFn(),
      closetNearbyFn(),
      viewerUnitsQuery(),
      bellStateFn(),
    ]);
    const draft = draftOf(drafts, params.draftId);
    assertDrafted(draft);
    return { draft, nearby, units, bell };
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
        heading="Add a garment"
        tempUnit={loaded.units.temp}
        back={
          <DraftBack
            remove={() => removeDraftFn({ data: { draftId: draft.id } })}
            onRemoved={async () => {
              await navigate({ to: "/closet/drafts" });
            }}
          />
        }
        rail={{ nearby: loaded.nearby, reread: closetNearbyFn }}
        initial={{ productUrl: draft.url }}
        link={draftLink(draft, linkReadQuery)}
        save={async (garment) =>
          addDraftFn({ data: { draftId: draft.id, garment } })
        }
        onSaved={async () => {
          await navigate({ to: "/closet/drafts" });
        }}
        onBrandInput={(prefix) => {
          void searchBrandsFn({ data: { prefix } });
        }}
        submitLabel="Add piece"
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
