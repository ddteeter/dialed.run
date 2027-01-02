import { createFileRoute } from "@tanstack/react-router";

import { useLeaveChanged } from "../../lib/browser/use-leave-changed";
import { requireSession } from "../../modules/auth/functions";
import { BackToCloset } from "../../modules/closet/components/BackToCloset";
import { AddPiece } from "../../modules/closet/components/AddPiece";
import { PasteSeveral } from "../../modules/closet/drafts/components/PasteSeveral";
import {
  closetNearbyFn,
  createItemFn,
  draftCountFn,
  removePhotoFn,
  updateItemFn,
  uploadPhotoFn,
} from "../../modules/closet/functions";
import {
  linkReadQuery,
  readProductLinkFn,
} from "../../modules/enrichment/functions";
import { viewerUnitsQuery } from "../../modules/feed/functions";
import { photoBlurStep } from "../../modules/safety/blur/components/PhotoBlur";
import { searchBrandsFn } from "../../modules/products/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import {
  bellStateFn,
  viewerZoneFn,
} from "../../modules/notifications/functions";

export const Route = createFileRoute("/closet/new")({
  // D-102's name for the page, in round 30 #4b's words.
  staticData: { savedPage: "Add a piece" },
  beforeLoad: ({ location }) => requireSession(location),
  loader: async () => {
    // F at the desk's rail card (round 26 #10, task 128 · SAF-18).
    // The drafts waiting, which "Paste several links" names (390.1).
    const [nearby, units, bell, zone, drafts] = await Promise.all([
      closetNearbyFn(),
      viewerUnitsQuery(),
      bellStateFn(),
      viewerZoneFn(),
      draftCountFn(),
    ]);
    return { nearby, units, bell, zone, drafts };
  },
  component: NewGarmentPage,
});

function NewGarmentPage() {
  const leaveChanged = useLeaveChanged();
  const { nearby, units, bell, zone, drafts } = Route.useLoaderData();

  return (
    <BelledLayout {...bell}>
      <AddPiece
        read={readProductLinkFn}
        poll={linkReadQuery}
        zone={zone}
        several={<PasteSeveral drafts={drafts} />}
        form={{
          // Design 390.1's title, D-102's name for the page (owner, 2026-12-01).
          heading: "Add a piece",
          tempUnit: units.temp,
          back: <BackToCloset />,
          rail: { nearby, reread: closetNearbyFn },
          save: async (garment, idempotencyKey) =>
            createItemFn({ data: { garment, idempotencyKey } }),
          change: (itemId, garment) =>
            updateItemFn({ data: { itemId, garment } }),
          onSaved: async (created) => {
            await leaveChanged({
              to: "/closet/$itemId",
              params: { itemId: created.id },
            });
          },
          searchBrands: searchBrandsFn,
          submitLabel: "Add to closet",
          pendingLabel: "Adding",
          successMessage: "Added to your closet.",
          photo: {
            upload: uploadPhotoFn,
            remove: removePhotoFn,
            renderStep: photoBlurStep,
          },
        }}
      />
    </BelledLayout>
  );
}
