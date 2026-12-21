import { Link } from "@tanstack/react-router";
import type { JSX, ReactNode } from "react";

import { ACTION_PILL, INK_PILL, Layout, Mono, PhoneBell } from "../../../ui";
import { SignedOutFrame } from "../../../ui/SignedOutFrame";
import { signedInAs } from "../signed-in-as";

/**
 * `/` — the landing page (Round 55 · 175).
 *
 * Signed out it wears the one signed-out frame (176), whose bar already
 * holds Log in and, from 720 up, Request access. Signed in it wears the
 * product's own shell, whose bar holds Log a run, and the hero never
 * repeats it: it ends on "Go to your feed".
 *
 * **The hero** sits on MEASURE.page's left edge, 96 under the bar at the
 * desk. The headline breaks by sentence: "LOG IT." always starts its own
 * line, and the first sentence balances over its lines. The right half
 * is the image slot, still open under #523, so nothing is drawn there.
 * No other sections until the owner gives copy (151b is #523).
 *
 * Signed in on the phone, the landing has no title row for the bell to
 * end, so it gets one (R57·271, #716): who is signed in, in MONO.xs, and
 * the bell at its end, above the headline. The hero never shares a line
 * with a control.
 */
export function Landing<TBell extends object>({
  viewer,
  Bell,
}: Readonly<{
  /**
  Who is signed in, and their bell's state, or nothing signed out.
  */
  viewer: SignedInViewer<TBell> | undefined;
  /**
  The shell's bell, which `ui/` and this module may not import; the route's
  to wire (`NotificationBell`).
  */
  Bell: (state: TBell) => ReactNode;
}>): JSX.Element {
  return viewer === undefined ? (
    <SignedOutLanding />
  ) : (
    <Layout bell={<Bell {...viewer.bell} />}>
      {/* In the product's measure, on its screens' own gutter. */}
      <div className="px-6">
        <div
          data-part="first-row"
          className="flex items-center justify-between gap-3 pt-6 wide:hidden"
        >
          <Mono step="xs" className="text-muted">
            {signedInAs(viewer.username)}
          </Mono>
          <PhoneBell />
        </div>
        <Hero>
          <Link to="/feed" className={goToFeedClass()}>
            Go to your feed
          </Link>
        </Hero>
      </div>
    </Layout>
  );
}

/**
The signed-in landing's runner: their handle, if any, and their bell's state.
*/
interface SignedInViewer<TBell> {
  readonly username: string | undefined;
  readonly bell: TBell;
}

/**
 * Signed out: the one signed-out frame around the hero and its ask.
 */
function SignedOutLanding(): JSX.Element {
  return (
    <SignedOutFrame>
      {/* The bar's own structure — gutters outside, the measure inside —
          so the hero's edge is the wordmark's at every width (#625 A-09). */}
      <main className="flex-1 px-5 wide:px-6">
        <div className="mx-auto w-full max-w-page">
          <Hero>
            <SignedOutAsk />
          </Hero>
        </div>
      </main>
    </SignedOutFrame>
  );
}

/**
 * The hero, in the page's first track: the 7 of a 7/5 split at the desk,
 * whose 5 is the image slot (#523).
 */
function Hero({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <div
      data-part="hero"
      className="pt-12 pb-16 desk:grid desk:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] desk:gap-12 desk:pt-24"
    >
      <div className="flex flex-col items-start gap-5 wide:gap-6">
        {/* MARKETING.hero (round 31): Home's h1 is the one fluid step,
            44 at 390 to 76 at 1180 (#674). */}
        <h1 className="m-0 font-display text-hero uppercase">
          {/* By sentence: the first balances over its lines, and "Log
              it." always starts its own. One heading, read as one line. */}
          <span className="block text-balance">Every run has an outfit.</span>{" "}
          <span className="block">Log it.</span>
        </h1>
        <p className="m-0 max-w-panel text-lead text-quiet">
          A virtual wardrobe for runners: what you wore, on which run, in which
          weather.
        </p>
        {children}
      </div>
    </div>
  );
}

/**
 * Signed in, the way on is the ink pill: the bar's pink Log a run is the
 * product's verb, and this is not a second one.
 */
function goToFeedClass() {
  const classes = `target ${INK_PILL} no-underline`;
  return classes;
}

/**
 * The phone's pink pill (`ACTION_PILL`, R61·334.1): below 720 the bar
 * holds only Log in, so Request access moves into the hero, and shows
 * once per view. As wide as the hero's column (a guess, Design 347: the
 * kind's one size is read as its height and sides).
 */
function requestAccessClass() {
  const classes = `target ${ACTION_PILL} self-stretch no-underline wide:hidden`;
  return classes;
}

/**
 * Request access on the phone (from 720 up the bar holds it), then the
 * cross-link for someone with a code (176: quiet text, a bold ink
 * underlined link).
 */
function SignedOutAsk(): JSX.Element {
  return (
    <>
      <Link to="/account/request-access" className={requestAccessClass()}>
        Request access
      </Link>
      <p data-part="cross-link" className="m-0 text-body text-quiet">
        Have a code?{" "}
        <Link
          data-target="inline"
          to="/join"
          className="font-bold text-ink underline underline-offset-4"
        >
          Create an account
        </Link>
      </p>
    </>
  );
}
