import { createFileRoute } from "@tanstack/react-router";

import { requireSession } from "../../modules/auth/functions";
import { BulkPaste } from "../../modules/closet/drafts/components/BulkPaste";
import {
  addFilledDraftsFn,
  listDraftsFn,
  pasteDraftsFn,
} from "../../modules/closet/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import { Page } from "../../ui";

/**
 * Bulk paste (Design 390.4): "Paste several links", from the closet's
 * add (390.1), and the drafts it made.
 */
export const Route = createFileRoute("/closet/drafts/")({
  beforeLoad: ({ location }) => requireSession(location),
  // The drafts and the bell, at once.
  loader: () => Promise.all([listDraftsFn(), bellStateFn()]),
  component: DraftsPage,
});

function DraftsPage() {
  const [drafts, bell] = Route.useLoaderData();
  return (
    <BelledLayout {...bell}>
      <Page title="Paste several links">
        <BulkPaste
          initial={drafts}
          paste={(text) => pasteDraftsFn({ data: { text } })}
          list={() => listDraftsFn()}
          addFilled={() => addFilledDraftsFn({ data: {} })}
        />
      </Page>
    </BelledLayout>
  );
}
