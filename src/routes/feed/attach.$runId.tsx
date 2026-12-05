import { createFileRoute } from "@tanstack/react-router";

import { getSession } from "../../modules/auth/functions";
import { AddPiece } from "../../modules/closet/components/AddPiece";
import {
  createItemFn,
  removePhotoFn,
  uploadPhotoFn,
} from "../../modules/closet/functions";
import {
  linkReadQuery,
  readProductLinkFn,
} from "../../modules/enrichment/functions";
import { AttachKit } from "../../modules/feed/attach/components/AttachKit";
import {
  attachSearch,
  orBackToFeed,
  orOnToVerdict,
  requireSignedIn,
} from "../../modules/feed/client";
import {
  attachContextQuery,
  attachKitAction,
  bandRunsQuery,
  prefillForRunQuery,
  uploadPhotoAction,
  viewerUnitsQuery,
} from "../../modules/feed/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import {
  bellStateFn,
  viewerZoneFn,
} from "../../modules/notifications/functions";
import { searchBrandsFn } from "../../modules/products/functions";
import { getRunSummaryFn } from "../../modules/runs/functions";
import { photoBlurStep } from "../../modules/safety/blur/components/PhotoBlur";

// fallow-ignore-next-line code-duplication -- two signed-in feed routes are the same route shape by mandate: createFileRoute + beforeLoad gate + a one-call loader + shell is what server-functions-are-glue requires of a route
export const Route = createFileRoute("/feed/attach/$runId")({
  // D-102's name for the page: its heading is a question.
  staticData: { savedPage: "Attach the kit", title: "What did you wear?" },
  // A2b's push at the desk is `?pick=` on this page (Round 54 · 164.3).
  validateSearch: attachSearch,
  // A push changes only the search: the run and the closet are the ones
  // already loaded, so it does not read them again.
  // Typed by hand: inferred from the route, it made the route's own
  // types circular.
  shouldReload: ({ cause }: { cause: string }) => cause !== "stay",
  beforeLoad: async ({ location }) => {
    requireSignedIn(await getSession(), location);
  },
  loader: async ({ params }) => {
    const [found, summary, units, bell, zone] = await Promise.all([
      attachContextQuery({ data: { runId: params.runId } }),
      getRunSummaryFn({ data: { runId: params.runId } }),
      viewerUnitsQuery(),
      bellStateFn(),
      // F's clock, for an empty closet's add (#1106).
      viewerZoneFn(),
    ]);
    return {
      context: orOnToVerdict(orBackToFeed(found)),
      run: orBackToFeed(summary),
      units,
      bell,
      zone,
    };
  },
  component: AttachKitPage,
});

function AttachKitPage() {
  const { context, run, units, bell, zone } = Route.useLoaderData();
  const { pick } = Route.useSearch();
  const navigate = Route.useNavigate();
  // DS1b: the bell is on every screen (R-102).
  return (
    <BelledLayout {...bell}>
      <AttachKit
        runId={Route.useParams().runId}
        units={units}
        context={context}
        run={run}
        pushed={pick}
        onPush={(group) => {
          void navigate({ search: { pick: group } });
        }}
        onPushDone={() => {
          void navigate({ search: {} });
        }}
        contextFor={attachContextQuery}
        prefillFor={prefillForRunQuery}
        bandRunsFor={bandRunsQuery}
        attachKit={attachKitAction}
        uploadPhoto={uploadPhotoAction}
        renderPhotoStep={photoBlurStep}
        // F in a sheet, for an empty closet (Round 22 Coverage, #1106).
        renderAddPiece={(onAdded) => (
          <AddPiece
            read={readProductLinkFn}
            poll={linkReadQuery}
            zone={zone}
            form={{
              heading: "Add a piece",
              isInSheet: true,
              tempUnit: units.temp,
              save: async (garment, idempotencyKey) =>
                createItemFn({ data: { garment, idempotencyKey } }),
              onSaved: (created) => {
                onAdded(created.id);
                return Promise.resolve();
              },
              onBrandInput: (prefix) => {
                void searchBrandsFn({ data: { prefix } });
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
        )}
      />
    </BelledLayout>
  );
}
