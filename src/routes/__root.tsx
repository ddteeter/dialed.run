import { HeadContent, Scripts, createRootRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

import appCss from "../styles.css?url";

import { THEME_HEAD_SCRIPT } from "../lib/browser/theme";
import { ZONE_HEAD_SCRIPT } from "../lib/browser/time-zone";
import { ZOD_JITLESS_SCRIPT } from "../lib/browser/zod-jitless";
import { signedInOffTheOpenWeb } from "../lib/open-web";
import { confirmEmailOnRefusal } from "../modules/account/verification/components/ConfirmEmailSheet";
import {
  handleGateQuery,
  ownAccountQuery,
  ownThemeQuery,
  resendConfirmationFn,
} from "../modules/account/functions";
import { gateOnHandle, withOwnTheme } from "../modules/account/client";
import { SITE_LINKS, SITE_META } from "../modules/ops/client";
import { signedInQuery } from "../modules/auth/functions";
import { Devtools } from "../ui/Devtools";
import { SessionLapseAnswer } from "../ui/session-lapse";
import { TermsRefusalAnswer } from "../ui/terms-refusal";
import { ThemeSync } from "../ui/ThemeSync";
import { UnconfirmedRefusalAnswer } from "../ui/unconfirmed-refusal";
import { VitalsReporter } from "../ui/VitalsReporter";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      {
        charSet: "utf8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      {
        title: "[dialed.run]",
      },
      // Description, preview card, icons' colour and the noindex default
      // (OPS-9): one list, where a test can read it.
      ...SITE_META,
    ],
    links: [
      ...SITE_LINKS,
      /*
       * **The three latin faces, self-hosted and preloaded.**
       *
       * A Google Fonts `<link>` used to sit here, and before that an
       * `@import` in `src/styles.css`. Both flashed on every cold load:
       * the glyphs were three round trips and two origins deep — the
       * document, then `fonts.googleapis.com` for a stylesheet, then
       * `fonts.gstatic.com` for the files it names — so however early the
       * request went out, the preconnects beside it warmed a connection
       * that was still not the last hop. The files live in `public/fonts`
       * now and `src/ui/fonts.css` declares them.
       *
       * A `@font-face` is only a rule: the file behind it is requested
       * when something is laid out in it, which is after the app CSS has
       * been fetched *and* parsed. These go out with the document instead,
       * which is the shortest the chain gets.
       *
       * `display=swap` is deliberate and stays. The alternative,
       * `optional`, drops the brand face entirely on a slow connection,
       * and a run-wardrobe app whose wordmark silently falls back to
       * Helvetica is worse than one that reflows — swap is only visible
       * while the file is in flight, and a preloaded same-origin file is
       * in flight for about as long as the document was.
       *
       * All three, because all three paint above the fold on essentially
       * every screen: Archivo Black for the uppercase headings, Archivo
       * for body copy, Plex Mono for every measured value in bracket
       * notation. `latin-ext` is deliberately not preloaded — a preloaded
       * font a page never uses is a console warning and wasted bandwidth,
       * and it exists only for the occasional accented product name, which
       * the stylesheet discovers when a glyph needs it.
       *
       * `crossOrigin` is required even same-origin: a font preload without
       * it is fetched in a different mode than the one the font loader
       * later asks for, so the browser downloads the file twice and the
       * preload buys nothing.
       *
       * Spelled out three times rather than mapped, because a route file
       * may not `.map(` — `server-functions-are-glue` forbids it, since
       * nothing can import a route to assert on what a loop there built.
       */
      {
        rel: "preload",
        as: "font",
        type: "font/woff2",
        href: "/fonts/archivo-variable-latin.woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "preload",
        as: "font",
        type: "font/woff2",
        href: "/fonts/archivo-black-latin.woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "preload",
        as: "font",
        type: "font/woff2",
        href: "/fonts/ibm-plex-mono-400-latin.woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
    // zod's JIT off before any module runs, so its `new Function` probe
    // is not a CSP report on every page view (OPS-8, lib/browser/zod-jitless).
    // The device's theme on the root before anything paints (design 185,
    // lib/browser/theme): "cached on the device so the first paint is right".
    // The device's zone into a cookie, for the server to read a runner's
    // own times on until they set a place (#1110, lib/browser/time-zone).
    scripts: [
      { children: ZOD_JITLESS_SCRIPT },
      { children: THEME_HEAD_SCRIPT },
      { children: ZONE_HEAD_SCRIPT },
    ],
  }),
  // O0 before anything else, on every navigation (round 26 #7): the one
  // place no sign-in redirect, bookmark or typed URL can go around. The
  // browser asks the server once a session, not once a page (gateOnHandle).
  beforeLoad: async ({ location }) => {
    await gateOnHandle({
      ask: handleGateQuery,
      pathname: location.pathname,
      href: location.href,
      isInBrowser: typeof document !== "undefined",
    });
  },
  // Whether anyone is signed in, read once and kept until a sign-in or a
  // sign-out invalidates it: the system states frame themselves by it
  // (round 22, X1/X2) and nothing else here needs it fresh per navigation.
  // Never asked on the open web (design 163): a public page is the same
  // for every viewer, so nothing about this one may reach its markup.
  loader: ({ location }) =>
    signedInOffTheOpenWeb(
      location.pathname,
      withOwnTheme(signedInQuery, ownThemeQuery),
    ),
  staleTime: Infinity,
  shellComponent: RootDocument,
});

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="bg-ground font-sans text-ink antialiased">
        {/* A refusal for being behind on the terms opens the prompt, from
            any form, control or loader under here (decision D-96); one for
            an unconfirmed address opens "Confirm your email first" (D-113);
            a carrying form's lapsed session goes to log-in (Au7). */}
        <TermsRefusalAnswer>
          <UnconfirmedRefusalAnswer
            gate={confirmEmailOnRefusal(ownAccountQuery, resendConfirmationFn)}
          >
            <SessionLapseAnswer>{children}</SessionLapseAnswer>
          </UnconfirmedRefusalAnswer>
        </TermsRefusalAnswer>
        {/* The account's theme over the device's (design 185). */}
        <ThemeSync />
        {/* How long each screen takes, by route id (design 165). */}
        <VitalsReporter />
        <Devtools />
        <Scripts />
      </body>
    </html>
  );
}
