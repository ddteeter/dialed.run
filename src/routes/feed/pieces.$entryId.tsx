import { createFileRoute } from "@tanstack/react-router";

import { getSession } from "../../modules/auth/functions";
import { ChangePieces } from "../../modules/feed/attach/components/ChangePieces";
import {
  attachSearch,
  orBackToFeed,
  requireSignedIn,
} from "../../modules/feed/client";
import {
  changePiecesAction,
  piecesContextQuery,
  viewerUnitsQuery,
} from "../../modules/feed/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";

// Change pieces (Round 65 · 380, #1258): A2 reopened from a logged kit.
export const Route = createFileRoute("/feed/pieces/$entryId")({
  staticData: { savedPage: "Change pieces", title: "Change pieces" },
  // A2b's push at the desk is `?pick=` here as on A2 (Round 54 · 164.3).
  validateSearch: attachSearch,
  // A push changes only the search: the kit and the closet are the ones
  // already loaded, so it does not read them again.
  shouldReload: ({ cause }: { cause: string }) => cause !== "stay",
  beforeLoad: async ({ location }) => {
    requireSignedIn(await getSession(), location);
  },
  loader: async ({ params }) => {
    const [found, units, bell] = await Promise.all([
      piecesContextQuery({ data: { entryId: params.entryId } }),
      viewerUnitsQuery(),
      bellStateFn(),
    ]);
    return { context: orBackToFeed(found), units, bell };
  },
  component: ChangePiecesPage,
});

function ChangePiecesPage() {
  const { context, units, bell } = Route.useLoaderData();
  const { pick } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <BelledLayout {...bell}>
      <ChangePieces
        context={context}
        units={units}
        pushed={pick}
        onPush={(group) => {
          void navigate({ search: { pick: group } });
        }}
        onPushDone={() => {
          void navigate({ search: {} });
        }}
        changePieces={changePiecesAction}
        onSaved={async () => {
          await navigate({
            to: "/feed/entry/$entryId",
            params: { entryId: context.entryId },
            search: { saved: true },
            // The entry takes this page's place: Back from it goes where
            // the runner came from, not to a picker for a kit now saved.
            replace: true,
          });
        }}
      />
    </BelledLayout>
  );
}
