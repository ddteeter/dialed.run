import { createFileRoute } from "@tanstack/react-router";

import { DeskPage } from "../../modules/ops/desk/components/DeskPage";
import { DeskDomains } from "../../modules/safety/components/DeskDomains";
import {
  denyDomainAction,
  deskDomainsQuery,
  undenyDomainAction,
} from "../../modules/safety/functions";

/**
 * Desk · Denied domains (#1166): Deny domain and the denylist, each row
 * with Undeny. Behind `/desk`'s not-found gate like every page under it;
 * each server function checks again. Its place on the rail is Design 379's
 * marked guess.
 */
export const Route = createFileRoute("/desk/domains")({
  loader: async () => deskDomainsQuery(),
  component: DomainsPage,
});

/**
The page's two writes, handed to the page as one.
*/
const ACTIONS = { deny: denyDomainAction, undeny: undenyDomainAction };

function DomainsPage() {
  return (
    <DeskPage current="domains">
      <DeskDomains domains={Route.useLoaderData()} actions={ACTIONS} />
    </DeskPage>
  );
}
