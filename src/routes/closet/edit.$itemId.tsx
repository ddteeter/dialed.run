import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { requireSession } from "../../modules/auth/functions";
import { BackToCloset } from "../../modules/closet/components/BackToCloset";
import { GarmentForm } from "../../modules/closet/components/GarmentForm";
import {
  formValuesFromItem,
  garmentLoader,
  productPlaceholders,
  storedLinkErrors,
  storedPhotoOf,
} from "../../modules/closet/client";
import {
  closetNearbyFn,
  getItemFn,
  removePhotoFn,
  updateItemFn,
  uploadPhotoFn,
} from "../../modules/closet/functions";
import { viewerUnitsQuery } from "../../modules/feed/functions";
import { photoBlurStep } from "../../modules/safety/blur/components/PhotoBlur";
import { NoticeBand } from "../../modules/safety/notices/components/NoticeBand";
import { searchBrandsFn } from "../../modules/products/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import { PieceNotFoundPage } from "../../named-not-found";

const garmentPage = garmentLoader(
  requireSession,
  (itemId) => getItemFn({ data: { itemId } }),
  viewerUnitsQuery,
  bellStateFn,
);

/**
The card beside the edit form: the closet, less the piece being edited.
*/
function nearbyBut(itemId: string) {
  return closetNearbyFn({ data: { exceptItemId: itemId } });
}

export const Route = createFileRoute("/closet/edit/$itemId")({
  // Round 54 · 168.2: edit, as add, has "Already in your closet" beside it.
  loader: async (context) => {
    const [page, nearby] = await Promise.all([
      garmentPage(context),
      nearbyBut(context.params.itemId),
    ]);
    return { ...page, nearby };
  },
  // Round 55 · 185: the missing thing named, in its own column.
  notFoundComponent: PieceNotFoundPage,
  component: EditGarmentPage,
});

async function handleBrandInput(prefix: string) {
  await searchBrandsFn({ data: { prefix } });
}

function EditGarmentPage() {
  const { detail, units, bell, nearby } = Route.useLoaderData();
  const navigate = useNavigate();

  return (
    <BelledLayout {...bell}>
      <GarmentForm
        heading={`Edit ${detail.item.name}`}
        tempUnit={units.temp}
        back={<BackToCloset />}
        rail={{
          nearby,
          reread: () => nearbyBut(detail.item.id),
          // See all counts the piece where C shows it (CLOSET-01).
          edited: detail.item,
        }}
        initial={formValuesFromItem(detail.item, detail.effective)}
        stored={{
          errors: storedLinkErrors(detail.item, detail.linkDetail),
          placeholders: productPlaceholders(detail.item, detail.effective),
        }}
        save={async (garment) =>
          updateItemFn({ data: { itemId: detail.item.id, garment } })
        }
        onSaved={async () => {
          await navigate({
            to: "/closet/$itemId",
            params: { itemId: detail.item.id },
          });
        }}
        onBrandInput={(value) => {
          void handleBrandInput(value);
        }}
        submitLabel="Save"
        pendingLabel="Saving"
        successMessage="Changes saved."
        photo={{
          stored: storedPhotoOf(detail.item),
          upload: uploadPhotoFn,
          remove: removePhotoFn,
          renderStep: photoBlurStep,
          refusedBand: (refusal) => (
            <NoticeBand
              kicker="Photo not changed"
              message={refusal.reason}
              detail="Your old photo stays."
            />
          ),
        }}
      />
    </BelledLayout>
  );
}
