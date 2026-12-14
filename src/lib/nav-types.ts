/**
 * Navigation types — the port of design round 12's `NAV_TYPES` and `NAV`
 * (`design/motion.js`, section 04b of the Motion Doctrine).
 *
 * One law: **every navigation has a direction, and the direction is the
 * transition.** Forward comes from the trailing edge; back leaves the way
 * it came; a flow rises from the bar and drops back to it; a swap into a
 * pane has no direction and so gets no travel.
 *
 * **The router reads the type from the edge, never from the destination.**
 * That is the doctrine's own wording and it is the reason this is a table
 * of `(from, to)` pairs rather than a property of a route: arriving at the
 * verdict screen from a notification is arriving, and arriving at it from
 * the attach step is resuming, and they are not the same move.
 *
 * The values are restated here rather than derived because `design/` is an
 * untyped, read-only archive that nothing in `src/` may import — the same
 * position `ui/motion.ts` and `ui/motion.css` are in. What keeps the copy
 * honest is `test/lib/nav-types.test.ts`, which reads `design/motion.js`
 * off disk and pins this table against it.
 */

/**
 * The five types. There is no sixth — round 12's NEVER list says so
 * outright: _"If an edge isn't in NAV it isn't typed yet. Pick one of the
 * five by analogy, add the row, ship; never a sixth type."_
 */
export const NAV_TYPES = ["push", "rise", "swap", "panel", "cut"] as const;

export type NavType = (typeof NAV_TYPES)[number];

/**
 * One row of `NAV`.
 *
 * Patterns are written exactly as the generated route tree writes them, so
 * a row can be grepped against `src/routeTree.gen.ts`. A `$`-prefixed
 * segment matches any one segment; `*` matches any path at all.
 */
interface Edge {
  /**
  Where the runner is coming from. `*` is "anywhere".
  */
  readonly from: string | readonly string[];
  /**
  Where they are going.
  */
  readonly to: string | readonly string[];
  readonly type: NavType;
  /**
   * This edge plays its type backwards.
   *
   * Only the flow's exit needs it, and it needs it because `rise` is one
   * type describing two moves: the flow rises in and drops out. Leaving
   * the flow is a *forward* navigation that plays the dismiss, so the
   * direction cannot be read from the history alone.
   */
  readonly reversed?: boolean;
}

/**
 * The four screens that render `FlowStep` — the log flow proper.
 *
 * Membership is "renders a flow step", not "is about a run": the import
 * status screen is progress on a job and reads as a destination, which is
 * why it is not here and why leaving A1 for it counts as leaving the flow.
 *
 * `_PATHS` because `ui/FlowStep` exports a `LOG_FLOW` of its own and they
 * are not the same fact: that one is the *order* of the three steps
 * (`{ intake: 1, attach: 2, verdict: 3 }`), this one is the four routes
 * that render them. Two intake routes, one intake step.
 */
const LOG_FLOW_PATHS = [
  "/runs/new",
  "/runs/manual",
  "/feed/attach/$runId",
  "/feed/verdict/$entryId",
] as const;

/**
 * Whether this path is a step of the log flow.
 *
 * Exported because `ui/TabBar` needs the same answer for R-80 — _"the tab
 * beneath stays selected"_ — and a second copy of this list is a rival
 * truth, not a duplicate: the two would drift the first time the flow gains
 * a step and nothing would say so.
 *
 * The bar needs it because two of the four steps live *under* `/feed`, so
 * the tab that owns a path and the tab the runner came from are different
 * questions. Without this, attaching a kit lights Feed however the runner
 * got there.
 */
export function isLogFlowPath(pathname: string): boolean {
  return isAnyMatch(LOG_FLOW_PATHS, pathname);
}

/**
The four tabs. `+ Add` is a launcher and owns no seat (R-80).
*/
const TABS = ["/feed", "/closet", "/call", "/feed/me"] as const;

/**
 * Every edge this app can produce, at 390. **First match wins**, so the
 * specific rows come before the general ones.
 *
 * NAV's 620 and 1040 columns are not rows here: they follow from these.
 * `viewTransitionTypes` says how, and why (#1739). `panel` has no
 * router-level instance at 390 either: its two phone rows are *Garment detail → Retire
 * / delete confirm*, which NAV itself marks "not yet built", and *Anywhere
 * → Report / block*, which is already `ReportSheet` — and `panel` is
 * defined as "same physics as Sheet / drawer", so that row is built, just
 * not by the router.
 *
 * Built on call, not at load (#1701): a table at module scope makes every
 * one of its mutants static, so each re-ran every test that imports this
 * file. A navigation builds it once, about forty small objects.
 */
function navRows(): readonly Edge[] {
  return [
    // NAV: "Sign in ↔ Sign up" — "Siblings, no hierarchy — neither is
    // 'forward'."
    { from: "/auth/login", to: "/auth/signup", type: "swap" },
    { from: "/auth/signup", to: "/auth/login", type: "swap" },

    // NAV: "First load (/) → Sign in", "Sign out → Sign in". First paint and
    // a session ending; stillness either way.
    { from: "/", to: "/auth/login", type: "cut" },

    // NAV: "S1 prompt → Verdict (A3)". A push although A3 is a flow step,
    // because this is the contract ruling on the edge rather than on the
    // screen: a notification takes you *to* the verdict, it does not resume a
    // flow you were in. Above the flow rows for that reason.
    {
      from: ["/notifications", "/feed/entry/$entryId"],
      to: "/feed/verdict/$entryId",
      type: "push",
    },

    // NAV: "+ Add (bar launcher) → Log a run (A1…Q)" — note, "Steps inside:
    // Log flow step". So the router does nothing between steps and
    // `ui/FlowStep` owns the move; the two would otherwise animate the same
    // navigation twice.
    { from: LOG_FLOW_PATHS, to: LOG_FLOW_PATHS, type: "cut" },

    // NAV: "Log flow end (P3) → where you were" — "The drop half of rise."
    //
    // **Typed by analogy, and flagged.** NAV's row says the flow drops back
    // to where you were; this app lands on the thing the flow just created
    // (the entry, or the run). One rule for the whole class rather than a
    // row per destination: the flow layer drops away, and what is revealed
    // is the result. See docs/designs/117-navigation-types.md, question 1.
    { from: LOG_FLOW_PATHS, to: "*", type: "rise", reversed: true },

    // NAV: "+ Add (bar launcher) → Log a run" and "Closet C → Add garment
    // (F)" — "Same rise as Log a run — both are 'put something in the
    // closet'." A flow is a task laid on top of where you were.
    { from: "*", to: [...LOG_FLOW_PATHS, "/closet/new"], type: "rise" },

    // NAV: "Tab bar → Feed / Closet / Call / You" — "Indicator slides. Content
    // cuts." The tab bar is a destination, not a journey.
    { from: "*", to: TABS, type: "cut" },

    // NAV: "Strava OAuth return → T2" — "A document load from another origin.
    // There is no outgoing screen; first-paint rules apply." Nothing to
    // build; the row exists so nobody later types it as a push.
    { from: "*", to: "/runs/strava-callback", type: "cut" },

    // Root is a redirect shim, not a screen: onboarding's last step links to
    // it ("Take me to the app") and it sends the runner on. Typed `cut` by
    // analogy to the first-paint rows, because the move that matters belongs
    // to the screen it redirects to — animating the shim would play one move
    // over another. Not a NAV row; added under the header's ownership rule.
    // Desk · Runners (D8) joins it: reached from the Desk rail and re-read
    // with new search params by its own search and filters, it is a
    // destination rather than a journey (the tab bar's reasoning), and NAV has
    // no Desk rows. Added under the header's ownership rule. Desk · Review
    // too, for the same reason; its old address redirects to it (R-173).
    // The Desk's kit view (#388) is a Desk page too, opened from Review's
    // rows: a cut, as every Desk page is. So is Access, which its own page
    // links re-read with a new `after`.
    {
      from: "*",
      to: [
        "/",
        "/desk/runners",
        "/desk/review",
        "/desk/kit/$entryId",
        "/desk/access",
      ],
      type: "cut",
    },

    // The open web's pages (design 163, D-154): `/kit/<id>` and `/@handle`,
    // linked from each other with `reloadDocument`, since the root reads no
    // session there. A document load has no outgoing screen, so first-paint
    // rules apply, as for the Strava return above. Not a NAV row; added
    // under the header's ownership rule.
    { from: "*", to: ["/kit/$entryId", "/@{$handle}"], type: "cut" },

    // The pushes. Forward comes from the trailing edge, and back reverses it.
    // NAV, in order: "Closet C → Garment detail", "Garment detail → Edit
    // garment", "Feed X / Profile → Post detail", "Feed / Post → Someone's
    // profile", "Feed → Find runners", "Runs list → Run detail", "Import
    // status (T2/T3) → Run detail", "Bell → Notifications", "You G → Settings
    // index → detail", "Settings / Runs list / Onboarding → Strava (T1–T3)",
    // "Settings → Re-calibrate", "Onboarding O1 → O6".
    {
      from: "*",
      to: [
        "/closet/$itemId",
        "/closet/edit/$itemId",
        // A draft's F (design 319): a page forward from the drafts, as
        // Garment detail is from the closet. `/closet/$itemId` claims the
        // drafts themselves, `/closet/drafts`, a push from the closet's add.
        // Not a NAV row; added under the header's ownership rule.
        "/closet/drafts/$draftId",
        "/feed/entry/$entryId",
        // Change pieces (Round 65 · 380): a page forward from the entry, as
        // Edit garment is from its detail. Not a NAV row; added under the
        // header's ownership rule.
        "/feed/pieces/$entryId",
        // H, by handle (D-154; FEED-10). `/@handle` is the open web's
        // profile, reached by a document load, so it has no motion to type.
        "/feed/u/$handle",
        "/feed/search",
        "/runs",
        // `/runs/$runId` claims `/runs/strava` too — a param segment matches
        // any one segment, and both are pushes, so listing Strava as well
        // said nothing the table did not already say. Measured: emptying it
        // changed no answer. The rows above it that share that shape survive
        // because they are *earlier* and disagree — `/runs/new` and
        // `/runs/manual` rise, `/runs/strava-callback` cuts — and first match
        // wins.
        "/runs/$runId",
        "/runs/import/$importId",
        "/notifications",
        "/onboarding/name",
        // Task 126: O0 is the first onboarding step (round 26 #7).
        "/onboarding/handle",
        // Task 126 (PR 2): the account's settings pages are settings
        // details too. Au4 after sign-up, and "Forgot it?" from log-in, are
        // forward steps out of the auth pair — pushes by analogy, since NAV
        // has no row for either (a design delta).
        //
        // `/account/$section` claims `/account/username`, `/account/check-email`
        // and `/account/forgot` too — the same shape as `/runs/$runId` above:
        // a param segment matches any one segment, and all four are pushes,
        // so listing the three by name said nothing the table did not
        // already say. Measured: emptying each changed no answer.
        "/account/$section",
        // Task 126 (ACC-10): the export row's Download, a file the browser
        // saves (`reloadDocument download`) — no page is drawn, so no motion
        // runs; typed with its row's page so the table still covers it.
        "/account/export/$token",
        // Task 126 (ACC-5): `/join?code=` is arrived at from outside (an
        // invite link) and goes straight on to Au2; D7's Copy link is the
        // one place the app builds it. Typed as Au2's other forward steps.
        "/join",
        // Task 126 (ACC-13): the legal texts, from Au2's line, the
        // signed-out footer and Settings › About — a document opened
        // forward from wherever it is linked, typed by analogy (NAV has no
        // row for them: a design delta).
        "/privacy",
        "/terms",
        "/copyright",
        "/open-source",
        // #523: How it works, from Settings › Privacy's "How the guides are
        // made", read forward as the legal texts are.
        "/how-it-works",
        // Design 136: the removal request, from the signed-out footer.
        "/takedown",
        "/onboarding/calibrate",
        "/onboarding/taplist",
        "/onboarding/settings",
        "/onboarding/settings/$section",
        "/safety/blocked",
        "/onboarding/done",
      ],
      type: "push",
    },
  ];
}

/**
`/closet/$itemId` matches `/closet/abc`; `/@{$handle}` matches `/@maya`;
`*` matches anything.
*/
export function isRoutePath(pattern: string, pathname: string): boolean {
  if (pattern === "*") return true;
  const wanted = pattern.split("/");
  const got = pathname.split("/");
  // `String()` rather than a `??` default: the lengths are equal, so every
  // index is present, and a fallback would be a branch nothing can reach.
  return (
    wanted.length === got.length &&
    wanted.every((segment, index) =>
      isSegmentMatch(segment, String(got[index])),
    )
  );
}

/**
A `$`-prefixed segment is a route param and matches any one segment — but
not an empty one, or `/closet/` would read as a garment whose id is the
empty string. `@{$handle}` is TanStack's prefixed param (task 129,
FEED-10): the literal prefix, then a param that is again never empty, so
`/@` is nobody's profile.
*/
function isSegmentMatch(segment: string, got: string): boolean {
  if (segment.startsWith("$")) return got !== "";
  const param = segment.indexOf("{$");
  if (param === -1) return segment === got;
  const prefix = segment.slice(0, param);
  return got.startsWith(prefix) && got.length > prefix.length;
}

function isAnyMatch(
  patterns: string | readonly string[],
  pathname: string,
): boolean {
  return typeof patterns === "string"
    ? isRoutePath(patterns, pathname)
    : patterns.some((pattern) => isRoutePath(pattern, pathname));
}

/**
 * The view-transition type names this navigation activates, or `false` for
 * no transition at all.
 *
 * `false` is not an optimisation — it is how `cut` is spelled. TanStack
 * reads it and calls the update directly, so the next frame is the new
 * screen and the browser never takes a snapshot. A `cut` written as a 0ms
 * transition would still pay for two snapshots of the whole viewport.
 *
 * **A back navigation is looked up as the edge it is undoing**, which is
 * the one thing here that is not obvious and the one thing a test caught.
 * The table is written forwards, so resolving `(/closet/g1 → /closet)` as
 * written finds the *tab* row and answers `cut` — the runner would leave a
 * garment with no move at all. Swapping the pair first asks the question
 * the doctrine asks: "Back leaves the way it came", so what plays is the
 * edge that brought them, reversed.
 *
 * `reversed` is then an exclusive-or of two independent facts: the row may
 * itself describe a reverse move (the flow's exit is a `rise` that drops),
 * and the runner may be travelling backwards along it. Both true is a
 * forward move again — pressing back out of a post detail and into the
 * verdict that made it rises the flow back up.
 *
 * **`undefined` is "no row claims this edge", which is not the same as
 * `cut`** even though both end up still. Keeping them apart is what makes
 * the table's `cut` rows worth writing: they say the doctrine ruled on this
 * edge and ruled for stillness, where `undefined` says nobody has looked.
 * `test/lib/nav-types.test.ts` holds every destination the app can reach to
 * the first answer, so a lane adding a screen is told to type its edge —
 * the `NAV` header's ownership rule, made to fail rather than remembered.
 * At runtime the two are treated alike, because an untyped edge must still
 * be safe: stillness is never wrong-looking.
 */
function rowFor(from: string, to: string, isBack: boolean): Edge | undefined {
  const [start, end] = isBack ? [to, from] : [from, to];
  return navRows().find(
    (edge) => isAnyMatch(edge.from, start) && isAnyMatch(edge.to, end),
  );
}

export function navTypeFor(
  // A real screen, never `undefined`. "There is no outgoing screen" is a
  // first paint, and that is `viewTransitionTypes`'s to answer — it guards
  // the case itself rather than delegating, so a `from === undefined` arm
  // here was a branch nothing could reach. The mutation gate is what said
  // so: the arm survived every test because no caller could take it.
  from: string,
  to: string,
  isBack: boolean,
): NavType | undefined {
  // Same screen, new search params or hash: nothing moved, and that is a
  // ruling rather than an absence — hence `cut` and not `undefined`.
  return from === to ? "cut" : rowFor(from, to, isBack)?.type;
}

/**
 * The view-transition type names this edge activates, or `undefined` for no
 * transition at all.
 *
 * `undefined` rather than TanStack's `false`: "no transition" is a fact
 * about the edge, and `false` is how one framework spells it. The spelling
 * is applied once, at the boundary below.
 *
 * **At width every edge that moves is a `swap`** (#1739). Every NAV row's
 * 620 and 1040 columns are `swap`, `panel` or `cut`, and a row is `cut` at
 * width exactly when it is `cut` at 390. `test/lib/nav-types.test.ts`
 * reads both facts out of `design/motion.js`. So the rows above are enough:
 * whatever they type as a move becomes `swap`, and what they leave still
 * stays still. Before this, a laptop played the phone's push. The new page
 * started 8px to the right and slid back, which the owner saw as the left
 * edge jumping (#1738), and there was no fade.
 *
 * `panel` at width plays as `swap`. **A guess, pending Design 432 (#1751):**
 * R54·168.1 and R56·245 withdrew the centred panels at width, so the
 * screens NAV drew as panels (notifications, the Call, onboarding, A1) now
 * render in the one centred column, which is NAV's own reason for `swap`
 * ("detail is a reflow in the column"). `nav-panel` has no rules in
 * `ui/motion.css`, so typing it would play the browser's default
 * full-page crossfade, which the NEVER list forbids.
 *
 * No `nav-back` at width: swap is symmetric ("neither screen is forward"),
 * and `motion.css` gives it no reverse.
 *
 * `isWide` is which of NAV's columns the window is in: false is the 390
 * column, below `BREAKPOINT.wide`; true is the 620 and 1040 columns, from
 * it up, one here because they answer alike.
 */
export function viewTransitionTypes(
  from: string | undefined,
  to: string,
  isBack: boolean,
  isWide: boolean,
  // Mutable, because that is the shape TanStack's `ViewTransitionOptions`
  // declares and it hands the array straight to `startViewTransition`.
): string[] | undefined {
  if (from === undefined || from === to) return undefined;

  // The row itself, not its type: `reversed` is on the row, and looking it
  // up twice left an optional chain that could never be taken.
  const row = rowFor(from, to, isBack);
  if (row === undefined || row.type === "cut") return undefined;
  if (isWide) return ["nav-swap"];

  return (row.reversed ?? false) === isBack
    ? [`nav-${row.type}`]
    : [`nav-${row.type}`, "nav-back"];
}

/**
 * One end of a navigation, as much of it as the decision needs.
 *
 * Structural rather than TanStack's `ParsedLocation`, so `lib/` stays
 * dependency-free and a test can build one by hand. `__TSR_index` is the
 * history index the router keeps on every entry; it is how "is this a back
 * navigation" is *read* rather than inferred from the table.
 */
interface NavLocation {
  readonly pathname: string;
  readonly state: { readonly __TSR_index: number };
}

/**
 * The router's entry point: a location change in, view-transition types out.
 *
 * This exists so `src/router.tsx` holds a reference and nothing else. That
 * file cannot be imported by any test — `routeTree.gen` pulls every route,
 * and a route pulls server functions — so a decision living there is a
 * decision no test and no mutant can reach. Here it is both.
 *
 * No outgoing location is a first paint, and a first paint is a cut, so it
 * is answered before the history indexes are compared rather than by
 * inventing an index to compare against.
 */
export interface NavChange {
  readonly fromLocation?: NavLocation | undefined;
  readonly toLocation: NavLocation;
}

export function viewTransitionTypesFor(
  { fromLocation, toLocation }: NavChange,
  isWide: boolean,
): string[] | false {
  return fromLocation === undefined
    ? false
    : (viewTransitionTypes(
        fromLocation.pathname,
        toLocation.pathname,
        toLocation.state.__TSR_index < fromLocation.state.__TSR_index,
        isWide,
      ) ?? false);
}
