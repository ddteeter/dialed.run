import { createFileRoute, useLocation } from "@tanstack/react-router";

import { requireSession } from "../../modules/auth/functions";
import { BulkPaste } from "../../modules/closet/drafts/components/BulkPaste";
import {
  bulkPasteActions,
  listDraftsFn,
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
  // 392's "Draft removed.", from the navigation the remove made: history
  // state, which a link cannot carry.
  const removed = useLocation({
    select: (location) => location.state.draftRemoved,
  });
  return (
    <BelledLayout {...bell}>
      <Page title="Paste several links">
        <BulkPaste
          initial={drafts}
          {...bulkPasteActions}
          removed={removed}
        />
      </Page>
    </BelledLayout>
  );
}
