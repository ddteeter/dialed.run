import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";

import { navTransitionTypes } from "./lib/browser/nav-transition";
import { routerSsr } from "./lib/csp-nonce";
import { NotFound, RouteFailed } from "./modules/auth/components/SystemState";
import { bellLoader } from "./modules/notifications/components/bell-loader";
import { bellStateFn } from "./modules/notifications/functions";
import { routeTree } from "./routeTree.gen";

/**
 * The system states' bell (PR #104): the shell's bell for a page no loader
 * of ours ran for, read after mount. One function for the module, so the
 * states' effect sees the same one on every render and asks once.
 */
const loadBell = bellLoader(() => bellStateFn());

function NotFoundPage() {
  return <NotFound loadBell={loadBell} />;
}

function RouteFailedPage(props: Readonly<ErrorComponentProps>) {
  return <RouteFailed {...props} loadBell={loadBell} />;
}

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    /**
     * Design round 12: the router reads the navigation type from the edge.
     *
     * **`types` takes a function**, which is the whole reason the NAV table
     * can live in one file instead of being spread across 60 `Link` sites.
     * `defaultViewTransition` is itself static, but what it holds is
     * evaluated per navigation against the locations — and returning
     * `false` skips the transition entirely, which is how `cut` is spelled.
     *
     * `__TSR_index` is the history index, so "is this a back navigation" is
     * read rather than inferred from the table. It is what lets `push`
     * reverse on the way out ("Back feels like back because the screen
     * physically goes back") without a second set of rows.
     *
     * The column matters too: at width every move is a `swap` (#1739), so
     * `lib/browser/nav-transition` reads the window's width.
     *
     * Everything above is glue; the decision is `src/lib/nav-types.ts`,
     * which imports nothing and is tested directly. This file cannot be
     * imported by a test — `routeTree.gen` pulls every route, and a route
     * pulls server functions — so nothing that branches belongs here.
     */
    defaultViewTransition: { types: navTransitionTypes },
    /**
     * Round 22's system states in place of the framework's defaults: the
     * shell when signed in and no bars when not, decided inside the
     * components (`modules/auth/components/SystemState`).
     *
     * **No pending component, anywhere**, on purpose: X3's *"a slow route
     * keeps the old screen"* is what the router does when there is none —
     * the old matches stay up until the new ones resolve — and the tab
     * label's breathing (`ui/tabs`'s `useSlowRoute`) is the only sign.
     */
    defaultNotFoundComponent: NotFoundPage,
    defaultErrorComponent: RouteFailedPage,
    /**
     * The request's CSP nonce (OPS-8), which `server.ts` mints and passes
     * as request context: the framework stamps it on every inline script
     * it writes, so the policy can refuse the ones it did not. The router
     * is built per request on the server, so this is read per request;
     * `lib/csp-nonce` holds the decision, including why a request with no
     * nonce throws in dev and only reports in production.
     */
    ssr: routerSsr(getGlobalStartContext, {
      DEV: import.meta.env.DEV,
      SSR: import.meta.env.SSR,
    }),
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
