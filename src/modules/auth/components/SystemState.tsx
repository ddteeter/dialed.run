import {
  Link,
  Navigate,
  type LinkProps,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { ComponentProps, JSX, ReactNode } from "react";
import { z } from "zod";

import { didReloadOnce } from "../../../lib/browser/reload-once";
import { nowSeconds } from "../../../lib/now";
import { returnPathOf } from "../../../lib/return-path";
import {
  classifyFailure,
  FailureBand,
  INK_PILL,
  Layout,
  Mono,
  Page,
  PhoneBell,
  SECONDARY_PILL,
  TABS,
  tabToLight,
  useTermsRefusal,
} from "../../../ui";
import { SignedOutFrame } from "../../../ui/SignedOutFrame";
import { wasHydrated } from "../../../ui/use-hydrated";

/**
 * Round 22's system states (`X Not found`, `X Loader failed`), which
 * replace the framework's defaults.
 *
 * *"Signed in, the shell stays so the tab bar is the way out. Signed out,
 * Auth's rule: no bars."* So each state is one body and two frames, and
 * which frame is the only thing the session decides.
 */

/**
 * What the root route's loader hands down: whether anyone is signed in.
 *
 * Read from the router's own state rather than a prop, because the router
 * renders these components itself (`defaultNotFoundComponent`,
 * `defaultErrorComponent`) and passes them nothing of ours. Parsed, not
 * cast: a match's loader data is `unknown` at this distance, and a match
 * that has not loaded is simply "not signed in" — the frame with no bars,
 * which is the safe one to show a stranger.
 */
function rootMatchSchema() {
  return z.object({
    loaderData: z.object({ signedIn: z.boolean() }),
  });
}

function useViewer(): { isSignedIn: boolean } {
  const [root] = useRouterState({ select: (state) => state.matches });
  const parsed = rootMatchSchema().safeParse(root);
  return { isSignedIn: parsed.success && parsed.data.loaderData.signedIn };
}

/**
 * Draws the bell once its counts arrive: the shell's bell for a page no
 * loader of ours ran for.
 *
 * The router renders these states itself and hands them nothing, so
 * there is no loader to read the counts in (PR #104). `router.tsx` wires
 * the server call in instead, and the states call it after mount (owner,
 * 2026-11-06): no other page pays for it, and the bell arrives just after
 * hydration. A component may not import a server function, so it is a
 * prop.
 */
export type LoadBell = () => Promise<ReactNode>;

/**
 * The bell, once `loadBell` has drawn it, and its empty seat until then.
 *
 * Only the seat when it fails, too: a page that is already saying
 * something failed does not say a second thing about the bell (law 5), and
 * the bell is back on the next page that loads. Signed out there is no
 * shell, so nothing is asked for.
 *
 * The seat holds the bell's 44 place in both of its seats, so the desk
 * bar's slot between search and Log a run keeps its shape and the phone's
 * first row keeps its end (Round 54 · 169: "a fixed slot … so nothing
 * shifts"; #697 R2-SHELL-06).
 */
function useLoadedBell(
  isSignedIn: boolean,
  loadBell: LoadBell | undefined,
): ReactNode {
  const [bell, setBell] = useState<ReactNode>();
  useEffect(() => {
    if (!isSignedIn || loadBell === undefined) return;
    // No cancel on the way out: a bell that lands after the page has gone
    // sets state nothing renders, which React ignores.
    void loadBell()
      .then(setBell)
      .catch(() => {
        // Degrade: the shell without its bell, its seat held.
      });
  }, [isSignedIn, loadBell]);
  return bell ?? bellSeat();
}

/**
The bell's place, empty: its 44 target, nothing to hear or press.
*/
function bellSeat() {
  return (
    <span data-slot="bell-seat" aria-hidden="true" className="block size-11" />
  );
}

/**
 * The frame: the product shell signed in, a bare `<main>` signed out.
 *
 * `Page` on its own is the bare frame — it stamps hydration and sets the
 * panel, and wears no bar.
 */
function SystemFrame({
  signedIn,
  loadBell,
  width = "column",
  said,
  lightsNoTab,
  children,
}: Readonly<{
  signedIn: boolean;
  loadBell: LoadBell | undefined;
  /**
  What the shell's status region says once this has arrived (`Layout`'s `said`). Signed out there is no shell, and no tab whose load was announced.
  */
  said?: string | undefined;
  /**
  The column of the screen this replaces (R55·185). The 620 column when
  absent, since every runner screen is one at desk (Round 54 · 168: "the
  phone-width panel at desk goes"; #697 R2-SHELL-09).
  */
  width?: PageWidth | undefined;
  /**
  A not-found page: the bars mark no tab (R62·361.3).
  */
  lightsNoTab?: boolean | undefined;
  children: ReactNode;
}>): JSX.Element {
  const bell = useLoadedBell(signedIn, loadBell);
  if (!signedIn) return <SignedOutBody>{children}</SignedOutBody>;
  const body = <Page width={width}>{children}</Page>;
  // Signed in, `Layout`'s content is the page's main landmark.
  return (
    <Layout bell={bell} said={said} lightsNoTab={lightsNoTab}>
      {body}
    </Layout>
  );
}

/**
 * Signed out, the one signed-out frame (R55·174, 176): the body in the
 * 620 column, centred, 96 under the bar at width, in the 20 gutter on the
 * phone. Its own `<main>`, as the frame has none (plan 161's `region`).
 */
function SignedOutBody({
  children,
}: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <SignedOutFrame>
      <main className="flex-1 px-5 pt-12 pb-16 wide:px-6 wide:pt-24">
        {/* The column has no gutter of its own (R57·263): 620 of content,
            centred, so the body starts where every signed-in column's
            does, x=330 at 1280. #697's R2-SHELL-09 gave it 24 inside
            while columns still had one. */}
        <div className="mx-auto w-full max-w-column">{children}</div>
      </main>
    </SignedOutFrame>
  );
}

/**
A page's width, as `Page` takes it.
*/
type PageWidth = NonNullable<ComponentProps<typeof Page>["width"]>;

/**
 * What a not-found names when its route knows what was missing (R55·185):
 * its own sentence, its own way out, and the column of the screen it
 * replaces — "That piece isn't in your closet. It may have been deleted."
 * and Go to your closet.
 */
export interface NotFoundSubject {
  readonly sentence: string;
  readonly to: NonNullable<LinkProps["to"]>;
  readonly label: string;
  readonly width: PageWidth;
}

/**
 * X1 · NOT FOUND.
 *
 * *"One sentence covers 'gone' and 'private' so a 404 never confirms a
 * hidden entry exists."* No brackets on the headline: *"brackets mean
 * waiting or a next step, and this is neither."* The way out is the feed
 * signed in, and Log in signed out — or, for a named `subject`, its own.
 */
export function NotFoundState({
  signedIn,
  loadBell,
  subject,
}: Readonly<{
  signedIn: boolean;
  loadBell?: LoadBell | undefined;
  /**
  The missing thing, named (R55·185). Absent, X1's one sentence for anything.
  */
  subject?: NotFoundSubject | undefined;
}>): JSX.Element {
  return (
    <SystemFrame
      signedIn={signedIn}
      loadBell={loadBell}
      width={subject?.width}
      lightsNoTab
    >
      <section
        data-part="system-state"
        data-state="not-found"
        className="flex flex-col items-start gap-4"
      >
        {/* X1 draws "404" as a small muted kicker over the one headline
            (#632 A-04), as the public pages' own not-found does; at the
            display step it read as a second headline. */}
        {/* The kicker's row is the screen's first, so it ends in the
            phone's bell (Design 169.1). */}
        <div className="flex w-full items-center justify-between">
          <span aria-hidden="true">
            <Mono step="xs" className="text-muted">
              404
            </Mono>
          </span>
          <PhoneBell />
        </div>
        <h1 className="m-0 font-display text-display uppercase">
          Nothing here
        </h1>
        <p className="m-0 text-body">{subject?.sentence ?? notFoundLine()}</p>
        <WayOut signedIn={signedIn} subject={subject} />
      </section>
    </SystemFrame>
  );
}

/**
X1's one sentence for anything that is not there.
*/
function notFoundLine() {
  return "This page doesn't exist, or it's an entry its runner has made private.";
}

/**
 * X1's one way out: the subject's own, else the feed signed in and Log in
 * signed out.
 */
function WayOut({
  signedIn,
  subject,
}: Readonly<{
  signedIn: boolean;
  subject: NotFoundSubject | undefined;
}>): JSX.Element {
  if (subject !== undefined) {
    return (
      <Link to={subject.to} className={wayOutClass()}>
        {subject.label}
      </Link>
    );
  }
  return signedIn ? (
    <Link to="/feed" className={wayOutClass()}>
      Go to your feed
    </Link>
  ) : (
    <>
      <Link to="/auth/login" className={signedOutWayOutClass()}>
        Log in
      </Link>
      {/* R55·174: at width the frame's bar already offers it. */}
      <p className="m-0 text-body text-quiet wide:hidden">
        No account?{" "}
        <Link
          data-target="inline"
          to="/account/request-access"
          className="font-bold text-ink underline underline-offset-4"
        >
          Request access
        </Link>
      </p>
    </>
  );
}

/**
 * Signed out, X1's Log in is the ink pill (R55·174): the page's one way
 * on, the phone's full width and its own width at the desk.
 */
function signedOutWayOutClass() {
  const classes = `target ${INK_PILL} no-underline`;
  return classes;
}

/**
 * X1's way out is the hairline pill (#632 A-04): leaving a 404 is not the
 * screen's own action, so it is neither pink nor the filled ink pill.
 */
function wayOutClass() {
  const classes = `target ${SECONDARY_PILL} no-underline`;
  return classes;
}

/**
 * The router's not-found screen, framed by who is looking.
 */
export function NotFound({
  loadBell,
}: Readonly<{ loadBell?: LoadBell | undefined }>): JSX.Element {
  return (
    <NotFoundState signedIn={useViewer().isSignedIn} loadBell={loadBell} />
  );
}

/**
 * What a read failure says, in the Form Contract's cause lines.
 *
 * *"Our end failed. Your closet is fine."* — the second sentence names the
 * screen's own thing, so it is said only where the screen has one: a tab
 * whose content is the runner's (Feed, Closet). Anywhere else the cause
 * stands alone rather than a sentence being invented for it. *"Never a
 * stack trace, never an error code in copy."*
 */
function stillFine(): ReadonlyMap<string | undefined, string> {
  return new Map([
    ["Feed", "Your feed is fine."],
    ["Closet", "Your closet is fine."],
  ]);
}

export function loaderFailureMessage(
  error: unknown,
  tabLabel: string | undefined,
): string {
  // A dropped connection and a script that failed to load are said in
  // the Form Contract's own words: neither is our end.
  const { kind, message } = classifyFailure(error);
  if (kind === "network" || kind === "load") return message;
  const fine = stillFine().get(tabLabel);
  return fine === undefined ? "Our end failed." : `Our end failed. ${fine}`;
}

/**
 * X2 · SOMETHING FAILED · LOADER.
 *
 * *"The Form Contract's band, reused for reads: same block, 'Didn't load'
 * in place of 'Nothing saved', top of the content area where the screen's
 * first part would be."* The tab stays lit, because the route did.
 */
export function LoaderFailedState({
  signedIn,
  message,
  onRetry,
  loadBell,
  title,
  width,
  retryLabel = "Try again",
}: Readonly<{
  signedIn: boolean;
  message: string;
  onRetry: () => void;
  /**
  Reload, for a script that failed to load; Try again otherwise.
  */
  retryLabel?: "Try again" | "Reload";
  loadBell?: LoadBell | undefined;
  /**
  The title of the screen this replaces, from its route (`staticData.title`).
  */
  title?: string | undefined;
  /**
  The width of the screen this replaces, from its route (`staticData.width`),
  so Try again never moves it (R55·185). The column when absent.
  */
  width?: PageWidth | undefined;
}>): JSX.Element {
  const heading = loaderFailedHeading(title);
  const said = useSaidOnArrival(`${heading}.`);
  return (
    <SystemFrame
      signedIn={signedIn}
      loadBell={loadBell}
      width={width}
      said={said}
    >
      <section
        data-part="system-state"
        data-state="loader-failed"
        className="flex flex-col gap-4"
      >
        {/* The page's one heading, as X1 has, naming the screen that did
            not load (#1121, owner 2026-12-03): "Closet didn't load", so a
            heading list says which. Not drawn: the title and the band's
            kicker show it, and the kicker is not said again. */}
        <h1 className="sr-only">{heading}</h1>
        {/* R55·186: X2 keeps the first row of the screen it replaces —
            its title, with the phone's bell at its end — and the band
            starts under it. A screen with no title keeps the bell's row
            alone. The bell never waits for the page. */}
        <div
          data-part="first-row"
          className="flex items-center justify-end gap-3"
        >
          {title === undefined ? undefined : (
            // Drawn only: the h1 above already said it (#1639 A62).
            <p
              aria-hidden="true"
              className="m-0 mr-auto font-display text-display uppercase"
            >
              {title}
            </p>
          )}
          <PhoneBell />
        </div>
        <FailureBand
          kicker={loaderFailedKicker()}
          message={message}
          onRetry={onRetry}
          retryLabel={retryLabel}
          isKickerUnheard
        />
      </section>
    </SystemFrame>
  );
}

function loaderFailedKicker() {
  return "Didn't load";
}

/**
 * X2's heading: the screen's title when it has one, "Closet didn't load"
 * (#1121, owner 2026-12-03), and the kicker alone when it has none.
 */
function loaderFailedHeading(title: string | undefined): string {
  return title === undefined ? loaderFailedKicker() : `${title} didn't load`;
}

/**
 * A sentence for the shell's status region, set after mount and only on a
 * screen a client navigation reached: there X3 said "Loading Closet." and
 * the failure would otherwise follow in silence (#1121). A page loaded
 * whole is read from its heading. Set in an effect, because a region that
 * mounts with its words already in it is not announced. No dependency
 * array, as `useHydrated`: setting the same words again costs nothing.
 */
function useSaidOnArrival(sentence: string): string | undefined {
  const [isClientNavigation] = useState(wasHydrated);
  const [said, setSaid] = useState<string>();
  useEffect(() => {
    if (isClientNavigation) setSaid(sentence);
  });
  return said;
}

/**
 * X2's root crash: *"A root crash (no shell possible) renders this band
 * alone on paper with 'Reload'."*
 *
 * The root itself failed, so there is no shell to keep and no loader
 * beneath it to re-run: Reload loads the document again. Paper, no bars,
 * whoever is looking — the root's own answer about who that is is what
 * failed.
 *
 * In the 620 column, as every other system state is (R55·185: "the 620
 * column elsewhere"). It was the last screen in the 390 panel at desk,
 * which 168.1 withdrew (#622; GUESS, design 241: no ruling names the
 * root crash).
 */
export function RootCrashedState({
  message,
  onReload,
}: Readonly<{ message: string; onReload: () => void }>): JSX.Element {
  return (
    <main>
      <Page>
        <section data-part="system-state" data-state="root-crashed">
          <h1 className="sr-only">{loaderFailedKicker()}</h1>
          <FailureBand
            kicker={loaderFailedKicker()}
            message={message}
            onRetry={onReload}
            retryLabel="Reload"
          />
        </section>
      </Page>
    </main>
  );
}

/**
 * The router's error screen: the band, framed by who is looking, and Try
 * again re-running the loaders that failed.
 *
 * **Except when the failure is the session.** A loader whose server
 * function found nobody signed in did not fail — the runner is signed out,
 * and "Our end failed" would be a lie about whose end. The Form Contract
 * routes a lapsed session to sign-in, so this does too, carrying the page
 * as log-in's way back.
 */
export function RouteFailed(
  props: Readonly<ErrorComponentProps & { loadBell?: LoadBell | undefined }>,
): JSX.Element {
  const { kind } = classifyFailure(props.error);
  if (kind === "session") return <SignInAgain />;
  if (kind === "terms") {
    return <TermsAgain error={props.error} loadBell={props.loadBell} />;
  }
  if (kind === "load") {
    return <ReloadOnce error={props.error} loadBell={props.loadBell} />;
  }
  return <LoaderFailed error={props.error} loadBell={props.loadBell} />;
}

/**
 * A script that failed to load (#1251): a tab open across a deploy asking
 * for a chunk that is gone, or a browser holding on to a failed import.
 * Reloading fetches the document, which names the current chunks, so the
 * first answer is to reload, and nothing is drawn meanwhile. When the
 * reload itself came back to this (`lib/browser/reload-once`'s window),
 * the band says so, with Reload.
 *
 * Decided after mount, because `sessionStorage` is the browser's. A later
 * failure mounts this again, and decides again.
 */
function ReloadOnce({
  error,
  loadBell,
}: Readonly<{
  error: unknown;
  loadBell: LoadBell | undefined;
}>): JSX.Element | undefined {
  const [hasReloaded, setHasReloaded] = useState<boolean>();
  // Once: a second call would land inside the window and refuse, drawing
  // the band under a page that is already reloading.
  useEffect(() => {
    if (hasReloaded !== undefined) return;
    setHasReloaded(
      didReloadOnce({
        storage: () => globalThis.sessionStorage,
        now: nowSeconds(),
        reload: reloadPage,
      }),
    );
  });
  return hasReloaded === false ? (
    <LoaderFailed error={error} loadBell={loadBell} />
  ) : undefined;
}

function reloadPage(): void {
  globalThis.location.reload();
}

/**
 * A stale tab's loader refused because the runner is behind on the terms
 * (ACC-6; decision D-96): not a failure either, so it goes to the terms
 * prompt, by the root's answer (`ui/terms-refusal`) — the one place that
 * knows how, so the memo is forgotten here too. With no answer above it —
 * a test with no root — it is the band.
 */
function TermsAgain({
  error,
  loadBell,
}: Readonly<{
  error: unknown;
  loadBell: LoadBell | undefined;
}>): JSX.Element | undefined {
  const answer = useTermsRefusal();
  useEffect(() => {
    answer?.();
  });
  return answer === undefined ? (
    <LoaderFailed error={error} loadBell={loadBell} />
  ) : undefined;
}

/**
The lapsed session's way on: log-in, returning here after.
*/
function SignInAgain(): JSX.Element {
  const router = useRouter();
  // The page that failed, read once. Subscribed, it would change the moment
  // this navigation began — to log-in itself — and this would redirect
  // again, back to log-in, carrying log-in, forever.
  // `returnPathOf` keeps path and search, and drops a page log-in may not
  // return to, so the URL never carries a way back into the auth pages.
  const [from] = useState(() => returnPathOf(router.state.location));
  return <Navigate to="/auth/login" search={{ redirect: from }} replace />;
}

function LoaderFailed({
  error,
  loadBell,
}: Readonly<{
  error: unknown;
  loadBell: LoadBell | undefined;
}>): JSX.Element {
  const router = useRouter();
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  // The first match is the root's. A root that failed before it ever
  // answered has drawn nothing and knows nobody, so there is no shell to
  // keep. A root that failed on a later navigation still holds its last
  // answer, and the shell stays with Try again, which re-runs it.
  const isRootCrash = useRouterState({
    // The root is the first match, so a crash is a never-answered error
    // found at index 0. A child's failure is found further along, or not.
    select: (state) =>
      state.matches.findIndex(
        (match) => match.status === "error" && match.loaderData === undefined,
      ) === 0,
  });
  // The screen this replaces is the deepest match — the page being gone
  // to — whichever loader on the way failed (a root that re-reads on the
  // way to the closet fails at the root's boundary, and it is still the
  // closet's row that is kept). Its route's title, if it declares one.
  const title = useRouterState({
    select: (state) =>
      state.matches.map((match) => match.staticData.title).at(-1),
  });
  const width = useRouterState({
    select: (state) =>
      state.matches.map((match) => match.staticData.width).at(-1),
  });
  if (isRootCrash) {
    return (
      <RootCrashedState
        message={loaderFailureMessage(error, undefined)}
        onReload={reloadPage}
      />
    );
  }
  const lit = tabToLight(pathname, undefined);
  const label = TABS.find((_tab, index) => index === lit)?.label;

  return (
    <LoaderFailedState
      signedIn={useViewer().isSignedIn}
      message={loaderFailureMessage(error, label)}
      // Try again re-runs the loaders, which cannot fetch a script the
      // browser has marked failed. Only loading the document again can.
      {...(classifyFailure(error).kind === "load"
        ? { onRetry: reloadPage, retryLabel: "Reload" }
        : {
            onRetry: () => {
              void router.invalidate();
            },
          })}
      loadBell={loadBell}
      title={title}
      width={width}
    />
  );
}

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /**
     * The screen's first-row title, as the screen draws it (R55·186): what
     * X2 keeps above its band when this route's loader fails.
     */
    title?: string;
    /**
     * The screen's width at desk, where it is not the 620 column (the
     * closet's page): what X2 takes so a retry never moves the screen
     * (R55·185).
     */
    width?: PageWidth;
  }
}
