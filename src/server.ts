/**
 * Custom Worker entry (000 §10): TanStack Start's fetch handler plus the
 * queue and cron entries the platform needs. wrangler.jsonc `main` points
 * here instead of the framework's default entry.
 */
import { createRouter } from "@tanstack/react-router";
import {
  createStartHandler,
  defaultStreamHandler,
} from "@tanstack/react-start/server";

import { env } from "./env";
import { apiDeps, dispatchOf, serveApi } from "./modules/api";
import {
  handleQueueBatch,
  handleScheduled,
  liveLinkOpensRollup,
} from "./modules/dispatch";
import {
  captureException,
  captureRequestException,
} from "./modules/ops/sentry";
import {
  boundedRequest,
  isServerFnWithoutId,
  secureResponse,
} from "./modules/ops/edge";
import { withoutCookiesWhenPublic } from "./modules/ops/public-web";
import {
  dailySpeed,
  hourlySpeed,
  hourlySpeedDepsFromEnv,
  knownRoutes,
  requestNamer,
  speedDigestDepsFromEnv,
  timeRequest,
  timingDeps,
} from "./modules/ops/speed";
import { d1RequestDepsFromEnv, respondInD1Scope } from "./modules/auth";
import { inPlacement } from "./modules/auth/placement";
import { inDeviceZone } from "./modules/notifications";
import { requestContext } from "./lib/csp-nonce";
import { routeTree } from "./routeTree.gen";

const startFetch = createStartHandler(defaultStreamHandler);

/**
 * Design 165: every request logs its route id and how long it took. The
 * namer reads the route tree on the first request, not here.
 */
// Design 165: requests are named by TanStack's own matcher, on a router
// built at the first request and kept.
const timing = timingDeps(requestNamer(() => createRouter({ routeTree })));

// SA-M34: the speed checks and the rollup keep only route names this tree
// could have written, read from a router built at the first firing.
const isKnownRoute = knownRoutes(() => createRouter({ routeTree }));

export default {
  async fetch(request): Promise<Response> {
    try {
      // OPS-8: every response the Worker generates leaves with the
      // security headers, set here so no route can forget them. Static
      // assets never reach this; public/_headers covers them. A thrown
      // error gets none: the platform answers it with its own error page.
      // The nonce goes to the framework as request context, where
      // router.tsx reads it onto every inline script, and to the CSP that
      // admits exactly those scripts.
      //
      // Design 143: the request is one D1 scope, so its reads share a
      // session that may be a read replica, started from the device's and
      // the runner's bookmarks; the newest one goes back in the `d1b`
      // cookie.
      //
      // A public page (design 163) leaves with no cookie, since the edge
      // may store it and hand it to the next visitor, and with no nonce,
      // for the same reason: an open-web path is rendered without one,
      // and its policy names its scripts' hashes instead.
      //
      // Design 165: the response is timed by route id, logged and written
      // to VITALS. The same name labels the request's D1 query count, on
      // a dev server that counts them (design 182).
      //
      // #1110: the device's zone cookie scopes the request too, so a
      // runner with no place reads their own times on their device's clock.
      //
      // SA-L05: a body is bounded before anything reads it (body-cap.ts).
      const url = new URL(request.url);
      const context = requestContext(url.pathname);
      // Design 370 §A4: the request is placed once, from its own `cf`,
      // before either side sees it, so auth's sign-up hooks read where it
      // came from whatever request object reaches them.
      return await inPlacement(request, async () => {
        // Design 346: the API's host, or `/v1/` on a local origin, is the
        // read API, without the request's cookies; the app's host is the
        // app, without its `Authorization`; any other host is refused.
        const side = dispatchOf(request, env.BETTER_AUTH_URL);
        if (side.side === "refuse") {
          return await secureResponse(
            new Response(undefined, { status: 421 }),
            context.nonce,
            context.marker,
          );
        }
        if (side.side === "api") {
          const api = side.request;
          const answered = await timeRequest(
            api,
            () => serveApi(api, apiDeps()),
            timing,
          );
          return await secureResponse(answered, context.nonce, context.marker);
        }
        // A server-function path with no id is answered here: the
        // framework reads that path before any response is built.
        if (isServerFnWithoutId(url)) {
          return await secureResponse(
            new Response("Not found", { status: 404 }),
            context.nonce,
            context.marker,
          );
        }
        const bounded = await boundedRequest(side.request);
        if (bounded instanceof Response) {
          return await secureResponse(bounded, context.nonce, context.marker);
        }
        const response = await timeRequest(
          bounded,
          () =>
            respondInD1Scope(
              bounded,
              () =>
                inDeviceZone(bounded.headers.get("cookie"), () =>
                  startFetch(bounded, { context }),
                ),
              d1RequestDepsFromEnv(timing.name),
            ),
          timing,
        );
        return await secureResponse(
          withoutCookiesWhenPublic(response),
          context.nonce,
          context.marker,
        );
      });
    } catch (error) {
      captureRequestException(error);
      throw error;
    }
  },
  async queue(batch): Promise<void> {
    try {
      await handleQueueBatch(batch);
    } catch (error) {
      captureException(error, { surface: "queue", queue: batch.queue });
      throw error; // rethrow so queue retry machinery owns it (law 3)
    }
  },
  async scheduled(controller): Promise<void> {
    try {
      // The other modules' jobs are the dispatch's own imports (design
      // 253). The speed checks are handed in because they read the route
      // names this tree could have written, and only this file builds the
      // router (design 165). A job that reads the Cloudflare API with the
      // account token is handed in here too, so a test of a firing never
      // calls it: the speed checks, and the link opens' rollup (design 364).
      await handleScheduled(controller, {
        upkeep: {
          rollupLinkOpens: liveLinkOpensRollup,
          speed: (today, anomalies) =>
            dailySpeed(today, anomalies, speedDigestDepsFromEnv(isKnownRoute)),
          speedHourly: (now, report) =>
            hourlySpeed(now, report, hourlySpeedDepsFromEnv(isKnownRoute)),
        },
      });
    } catch (error) {
      captureException(error, { surface: "scheduled", cron: controller.cron });
      throw error;
    }
  },
} satisfies ExportedHandler;
