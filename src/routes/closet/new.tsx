import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { requireSession } from "../../modules/auth/functions";
import { BackToCloset } from "../../modules/closet/components/BackToCloset";
import { AddPiece } from "../../modules/closet/components/AddPiece";
import { PasteSeveral } from "../../modules/closet/drafts/components/PasteSeveral";
import {
  closetNearbyFn,
  createItemFn,
  removePhotoFn,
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
import { useIdempotencyKey } from "../../ui";

export const Route = createFileRoute("/closet/new")({
  // D-102's name for the page, in round 30 #4b's words.
  staticData: { savedPage: "Add a piece" },
  loader: async ({ location }) => {
    await requireSession(location);
    // F at the desk's rail card (round 26 #10, task 128 · SAF-18).
    const [nearby, units, bell, zone] = await Promise.all([
      closetNearbyFn(),
      viewerUnitsQuery(),
      bellStateFn(),
      viewerZoneFn(),
    ]);
    return { nearby, units, bell, zone };
  },
  component: NewGarmentPage,
});

async function handleBrandInput(prefix: string) {
  await searchBrandsFn({ data: { prefix } });
}

function NewGarmentPage() {
  const navigate = useNavigate();
  const { idempotencyKey, rotate } = useIdempotencyKey();
  const { nearby, units, bell, zone } = Route.useLoaderData();

  return (
    <BelledLayout {...bell}>
      <AddPiece
        read={readProductLinkFn}
        poll={linkReadQuery}
        zone={zone}
        several={<PasteSeveral />}
        form={{
          // Design 390.1's title, D-102's name for the page (owner, 2026-12-01).
          heading: "Add a piece",
          tempUnit: units.temp,
          back: <BackToCloset />,
          rail: { nearby, reread: closetNearbyFn },
          save: async (garment) =>
            createItemFn({ data: { garment, idempotencyKey } }),
          onSaved: async (created) => {
            rotate();
            await navigate({
              to: "/closet/$itemId",
              params: { itemId: created.id },
            });
          },
          onBrandInput: (value) => {
            void handleBrandInput(value);
          },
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
