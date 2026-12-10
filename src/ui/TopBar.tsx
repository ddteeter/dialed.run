import {
  Link,
  useNavigate,
  useRouterState,
  type LinkProps,
} from "@tanstack/react-router";
import type { JSX, ReactNode } from "react";

import { ACTION_PILL } from "./form";
import { Icon } from "./icons";
import { TabItem, TabLabel } from "./TabItem";
import {
  LAUNCHER,
  PAGE_ONLY,
  TABS,
  bar,
  tabToLight,
  useSlowRoute,
} from "./tabs";
import { Wordmark } from "./Wordmark";

/**
 * DS1 — the one top bar, from `BREAKPOINT.wide` up.
 *
 * *"The tab bar becomes a top bar at 720. Same four destinations, same
 * order, as four text links."* **Not a sidebar**, and the contract is
 * emphatic about why: *"the left rail is the Desk's chrome and is what
 * marks a screen as operator-only. The product never grows one."*
 *
 * X and C were each drawn with a slightly different bar; DS1 supersedes
 * both, so this is one bar and not a reconciliation of three.
 *
 * **It is the product's first `[data-ground="ink"]` block.** T2 rule 04 —
 * *"ink bar on paper, paper bar on ink"* — and two things fall out of it
 * rather than being spelled: the focus ring is `var(--ink)` and so inverts
 * with the block (`ui/a11y.css`), and `--cold-text` resolves to
 * `--course-pink` inside it and to #C21A6B outside, which is exactly round
 * 15's rule for the underline (*"--action on ink, --cold-text on paper"*)
 * written once. On a dark page the bar is rule 04's fallback rather than
 * paper, `--panel` with a hairline (R50·143.1, `ground-panel` in
 * `ui/tokens.css`), and it keeps the dark column's roles.
 *
 * The bell is `Layout`'s own node in a second seat, and the list it opens
 * is still the `/notifications` route — which at width *is* DS3's centred
 * panel. So R-87's trap (an unread row inside an inverted block, where
 * `--unread` stays the light column's pale yellow) never arises here: no
 * notification row is ever a descendant of this bar.
 */

/**
 * Full bar height with the rule at its foot, which is what makes the
 * active underline sit on the bar's own bottom edge rather than under the
 * word. The resting border is transparent rather than absent so a tab does
 * not move 2px when it becomes the current one.
 *
 * `target` for the 44 hit area; the bar's own height is `--bar-height`,
 * which is that target plus SPACE[2] either side. Nothing pins DS1a's
 * 60px — the sum happens to be 60, and `ui/Sheet` reads the same variable
 * to start the panel SPACE[12] below the bar rather than measuring it.
 */
const ACTIVE_LINK_CLASS =
  "flex h-full items-center border-b-2 border-cold-text px-3 text-body font-bold text-ink no-underline";
const RESTING_LINK_CLASS =
  "flex h-full items-center border-b-2 border-transparent px-3 text-body text-label no-underline";

/**
 * The pink pill, on every screen.
 *
 * *"The phone's floating action sits in the tab bar; at width it's the
 * pink pill in the top bar."* Same control as `TabBar`'s launcher and the
 * same role — a `<button>` with no `aria-haspopup` (round 52 #161: it
 * navigates), never a link, because
 * *"a launcher cannot be where you are"* — with the words the wider seat
 * has room for, "+ Log a run" (Round 71 · 414). No `aria-label`: the
 * visible words are the name, with the "+" drawn and not said, so it is
 * named "Log a run" here as in the phone bar.
 *
 * The pink pill, `ACTION_PILL` (R61·334.1). Its text is the fixed ink:
 * inside this block `--ink` is chalk, and T1's note on `--action` is
 * *"text on it is always ink"*, which an accent inside an inverted block
 * cannot say with a ground-relative role.
 */
function BarLauncher({
  to,
  name,
}: Readonly<{ to: NonNullable<LinkProps["to"]>; name: string }>): JSX.Element {
  const navigate = useNavigate();

  return (
    <button
      type="button"
      className={`target ${ACTION_PILL}`}
      onClick={() => {
        void navigate({ to });
      }}
    >
      {/* One inline run: as two flex items, the pill dropped the space
          after the "+" and drew "+Log a run". */}
      <span>
        <span aria-hidden="true">+ </span>
        {name}
      </span>
    </button>
  );
}

export function TopBar({
  bell,
  lightsNoTab = false,
}: Readonly<{
  bell?: ReactNode;
  /**
  A not-found page marks no tab, whatever its path (R62·361.3).
  */
  lightsNoTab?: boolean | undefined;
}>): JSX.Element {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  // Read, never written. `TabBar` is mounted at every width — `wide:hidden`
  // is CSS, not a mount — so its effect is the one writer, and two bars
  // reading one memory is what stops the hidden one remembering a
  // different tab than the visible one across a resize.
  const active = lightsNoTab ? undefined : tabToLight(pathname, bar.lastOnTab);
  const { isSlow } = useSlowRoute();

  return (
    <header
      data-ground="ink"
      // Full-bleed, so on a dark page only its bottom edge is ruled
      // (#632 R-01; `tokens.css`, `ground-panel-ruled`).
      data-edge="bottom"
      data-slot="top-bar"
      className="hidden bg-ground text-ink wide:block"
    >
      {/* The gutter is inside the page measure, as a page's is (R57·263):
          gutters belong to the page, so at desk the bar's content is the
          page's 1,132 and the wordmark starts on the page's edge. */}
      <div className="mx-auto flex h-[var(--bar-height)] w-full max-w-page items-stretch gap-5 px-6 desk:gap-8">
        {/* The one place the logo appears in the product: "the phone has
            no wordmark on-screen". It links to Feed, which is the first
            tab, so it is a shortcut rather than a sixth destination. */}
        {/* Named by the word it shows, "dialed.run", and nothing more
            (R57·255): the Wordmark says it once. */}
        <Link
          to="/feed"
          activeOptions={PAGE_ONLY}
          className="target flex items-center no-underline"
        >
          <Wordmark className="text-title" />
        </Link>

        <nav aria-label="Main" className="flex">
          <ul
            role="list"
            className="m-0 flex list-none items-stretch gap-1 p-0"
          >
            {TABS.map((tab, index) =>
              "launcher" in tab ? undefined : (
                <TabItem
                  key={tab.to}
                  to={tab.to}
                  // The index into `TABS`, not into the four that survive
                  // the filter: `tabToLight` answers in seats, and the
                  // launcher holds one.
                  active={index === active}
                  isSlow={isSlow}
                  itemClass="flex"
                  activeClass={ACTIVE_LINK_CLASS}
                  restingClass={RESTING_LINK_CLASS}
                >
                  {/* X3 at desk: "same on the bar-nav item" — the lit
                      link's label breathes once its screen has taken 300ms.
                      Only while waiting, so a resting link's text is its
                      label and nothing else. */}
                  <TabLabel
                    label={tab.label}
                    waiting={index === active && isSlow}
                  />
                </TabItem>
              ),
            )}
          </ul>
        </nav>

        <div className="ml-auto flex items-center gap-3">
          {/* Round 15 withdrew DS1a's 240px field: "a field is an input
              surface with states nobody drew". The glyph opens the search
              screen the Following empty state already links to, in the
              panel. */}
          <Link
            to="/feed/search"
            // The screen's own name, as Feed's link says it: one place,
            // one name (owner, 2026-12-03, #1128).
            aria-label="Find a runner"
            className="target inline-flex items-center justify-center no-underline"
          >
            <Icon name="search" size={20} />
          </Link>
          {bell}
          <BarLauncher to={LAUNCHER.to} name={LAUNCHER.name} />
        </div>
      </div>
    </header>
  );
}
