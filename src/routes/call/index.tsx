import { createFileRoute } from "@tanstack/react-router";

import { requireSession } from "../../modules/auth/functions";
import { callTabQuery } from "../../modules/call/functions";
import { callAskSchema, type CallTabAsk } from "../../modules/call/screen";
import { CallTab } from "../../modules/call/screen/components/CallTab";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import { Page } from "../../ui";

/**
The Call tab (design 361): C0b below the threshold, else C0 and the Call.
*/
export const Route = createFileRoute("/call/")({
  validateSearch: (search) => callAskSchema.parse(search),
  loaderDeps: ({ search }) => search,
  loader: async ({ location, deps }) => {
    await requireSession(location);
    // fallow-ignore-next-line code-duplication -- two signed-in routes with a two-call loader are the same route shape by mandate: createFileRoute + Promise.all + shell is what server-functions-are-glue requires of a route
    const [tab, bell] = await Promise.all([
      callTabQuery({ data: deps }),
      bellStateFn(),
    ]);
    return { tab, bell };
  },
  component: CallPage,
});

function CallPage() {
  const { tab, bell } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  const onAsk = (ask: CallTabAsk): void => {
    void navigate({ search: (previous) => ({ ...previous, ...ask }) });
  };

  return (
    <BelledLayout {...bell}>
      <Page>
        <CallTab tab={tab} onAsk={onAsk} />
      </Page>
    </BelledLayout>
  );
}
