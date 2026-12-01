import { createFileRoute, useLoaderData } from "@tanstack/react-router";

import { LinkLanding } from "../../modules/account/verification/components/LinkLanding";
import {
  confirmEmailFn,
  readEmailLinkFn,
} from "../../modules/account/functions";
import { tokenSearch } from "../../modules/account/client";

/**
 * Where a confirm or change link lands (round 26 #11). Opening it changes
 * nothing (owner, 2026-11-15; D-64): the loader reads what the link would
 * do, and the landing's one button spends it. What it offers next is
 * chosen by the session, the root loader's answer (Design 381).
 */
export const Route = createFileRoute("/account/verify")({
  validateSearch: (search) => tokenSearch.parse(search),
  loaderDeps: ({ search }) => ({ token: search.token }),
  loader: ({ deps }) => readEmailLinkFn({ data: { token: deps.token ?? "" } }),
  component: VerifyPage,
});

function VerifyPage() {
  const { token = "" } = Route.useSearch();
  const { signedIn } = useLoaderData({ from: "__root__" });
  return (
    <LinkLanding
      landing={Route.useLoaderData()}
      isSignedIn={signedIn}
      confirm={() => confirmEmailFn({ data: { token } })}
    />
  );
}
