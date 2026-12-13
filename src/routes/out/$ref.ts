import { createFileRoute } from "@tanstack/react-router";

import { optionalUserId } from "../../modules/auth";
import { linkOutResponse, workerLinkOut } from "../../modules/closet/out";

/**
 * A product link, opened through the app so the open is counted (design
 * 364, #1680). The ref names a garment; what opens is that garment's own
 * link, and only for a viewer who could see it on a page. The rules live
 * in `linkOutResponse`.
 */
export const Route = createFileRoute("/out/$ref")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        linkOutResponse(
          request,
          params.ref,
          await optionalUserId(),
          workerLinkOut,
        ),
    },
  },
});
