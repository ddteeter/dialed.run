import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it } from "vitest";

import { ACTION_PILL } from "../../src/ui/form";
import { bar as barMemory } from "../../src/ui/tabs";
import { TopBar } from "../../src/ui/TopBar";
import { drawnText } from "../modules/spoken-text";

/**
 * DS1, the one top bar.
 *
 * happy-dom applies no stylesheet and has no layout, so nothing here can
 * ask whether the bar is *visible* at 1040 — that is Playwright's, and the
 * feature specs assert it at both widths. What is checkable here is
 * everything the contract says the bar contains and how each part
 * announces itself, which is the half that a width test would not catch
 * anyway.
 */
async function renderAt(pathname: string, element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: [pathname] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  return router;
}

const bar = () => document.querySelector("[data-slot='top-bar']");

beforeEach(() => {
  // A fresh document remembers no tab. The memory is the module's, so a
  // test that ran before in the same process may have left one (#1891).
  barMemory.lastOnTab = undefined;
});

describe("TopBar", () => {
  it("is an inverted block, which is what makes the focus ring flip", async () => {
    await renderAt("/feed", <TopBar />);

    // T2 rule 04, "ink bar on paper, paper bar on ink". The attribute is
    // the whole mechanism: `ui/a11y.css` draws the focus ring in
    // `var(--ink)` and `ui/tokens.css` redefines `--ink` inside this
    // selector, so "the ring inverts with the bar" is derived rather than
    // written a second time. The product's first user of the block.
    expect(bar()).toHaveAttribute("data-ground", "ink");
    // Full-bleed: ruled underneath only on a dark page (#632 R-01).
    expect(bar()).toHaveAttribute("data-edge", "bottom");
    expect(bar()).toHaveClass("bg-ground", "text-ink");
  });

  it("keeps its gutter inside the page measure, so the bar shares the page's edge (R57·263)", async () => {
    await renderAt("/feed", <TopBar />);

    // Full-bleed ground, then 1,180 with the 24 gutters inside it: at 1280
    // the wordmark starts at 74, where every page's content does.
    expect(bar()).not.toHaveClass("px-6");
    expect(bar()?.firstElementChild).toHaveClass(
      "mx-auto",
      "max-w-page",
      "px-6",
    );
  });

  it("carries the four destinations in order, as links", async () => {
    await renderAt("/feed", <TopBar />);

    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toStrictEqual([
      // The wordmark first: it links to Feed and is "the one place the
      // logo appears in the product".
      // Drawn as "[dialed.run]", then said once as "dialed.run".
      ["[dialed.run]dialed.run", "/feed"],
      ["Feed", "/feed"],
      ["Closet", "/closet"],
      ["Call", "/call"],
      ["You", "/feed/me"],
      ["", "/feed/search"],
    ]);
    // Four, not six: the wordmark and the search glyph are in the bar, not
    // in the nav.
    expect(nav.querySelectorAll("a")).toHaveLength(4);
  });

  it("underlines the tab that owns the path, and only that one", async () => {
    await renderAt("/closet", <TopBar />);

    // Round 15: "the active link carries its own 2px border-bottom and
    // does not travel". The resting border is transparent rather than
    // absent, so becoming current does not move the label 2px.
    const closet = screen.getByRole("link", { name: "Closet" });
    expect(closet).toHaveClass("border-b-2", "border-cold-text");
    for (const name of ["Feed", "Call", "You"]) {
      expect(screen.getByRole("link", { name })).toHaveClass(
        "border-b-2",
        "border-transparent",
      );
    }
  });

  it("says page only where the runner is, and current beneath it", async () => {
    // M1: the router's prefix match made the wordmark and Feed both say
    // "current page" on a post's detail. Beneath its page a lit tab is
    // the current item; the wordmark, which is no tab, says nothing.
    await renderAt("/feed/entry/entry_1", <TopBar />);

    expect(
      screen.getByRole("link", { name: "dialed.run" }),
    ).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Feed" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.getByRole("link", { name: "Closet" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("still says page on the page itself, whatever its query", async () => {
    await renderAt("/feed?view=following", <TopBar />);

    for (const name of ["dialed.run", "Feed"]) {
      expect([
        name,
        screen.getByRole("link", { name }).getAttribute("aria-current"),
      ]).toEqual([name, "page"]);
    }
  });

  it("underlines nothing on a path no tab owns", async () => {
    // `/runs/manual` belongs to no tab, and the honest answer is none —
    // the same rule the phone bar follows. A bar that kept pointing at
    // wherever you were last is a bar that lies.
    await renderAt("/runs/manual", <TopBar />);

    for (const name of ["Feed", "Closet", "Call", "You"]) {
      expect(screen.getByRole("link", { name })).toHaveClass(
        "border-transparent",
      );
    }
  });

  it("says the verb the wider seat has room for", async () => {
    await renderAt("/feed", <TopBar />);

    // Round 15's ruling, and the reason this is a second element rather
    // than the phone launcher with a CSS-swapped word: the accessible
    // name has to contain the visible text, so two words means two
    // controls. Same role as the phone's — "a launcher cannot be where
    // you are".
    const launcher = screen.getByRole("button", { name: "Log a run" });
    // Round 71 · 414: drawn "+ Log a run", the "+" not said, so the name
    // is the phone launcher's too.
    expect(drawnText(launcher)).toBe("+ Log a run");
    expect(launcher.querySelector("[aria-hidden='true']")).toHaveTextContent(
      /^\+$/u,
    );
    // The button is a flex box, so its content is one inline run: as two
    // flex items, the space after the "+" was dropped ("+Log a run").
    expect(launcher.children).toHaveLength(1);
    expect(launcher.firstElementChild?.tagName).toBe("SPAN");
    // Round 52 #161: it navigates, so it promises no dialog.
    expect(launcher).not.toHaveAttribute("aria-haspopup");
    expect(launcher).not.toHaveAttribute("aria-current");
    // T1: "text on an accent is always ink" — the fixed colour. Inside
    // this block `--ink` is chalk, so `text-ink` would put chalk on pink.
    // The pink pill, one size (R61·334.1).
    expect(launcher).toHaveClass("target", ...ACTION_PILL.split(" "));
  });

  it("opens the flow from the pill, which is not a link", async () => {
    // It still navigates — the flow is three routes, and `rise` is what
    // makes that read as a layer (`src/lib/nav-types.ts`). A button and
    // not an anchor, so there is no anchor here to find.
    const router = await renderAt("/closet", <TopBar />);
    expect(screen.queryByRole("link", { name: "Log a run" })).toBeNull();

    act(() => {
      screen.getByRole("button", { name: "Log a run" }).click();
    });

    // The destination comes from the shared table's launcher seat, so the
    // two bars cannot drift to different flows. The handler does not await
    // the navigation, so this waits for the router rather than the click.
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/runs/new");
    });
  });

  it("opens the search screen rather than holding a field", async () => {
    await renderAt("/feed", <TopBar />);

    // Round 15 withdrew DS1a's 240px field: "a field is an input surface
    // with states nobody drew". The glyph is decorative and the link
    // carries the name, so a reader hears the destination rather than
    // "graphic".
    const search = screen.getByRole("link", { name: "Find a runner" });
    expect(search).toHaveAttribute("href", "/feed/search");
    expect(document.querySelector("[data-slot='top-bar'] svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    // And no theme control until dark mode ships.
    expect(screen.queryByText("AUTO")).not.toBeInTheDocument();
  });

  it("gives the bell the seat the per-screen header used to hold", async () => {
    // Bend 4: the bell "leaves the per-screen header and sits in the bar".
    // It is the caller's node, for the reason `Layout` takes it as a prop
    // at all — `ui/` may not import from `modules/`.
    await renderAt(
      "/feed",
      <TopBar bell={<button type="button">Notifications</button>} />,
    );

    expect(
      screen.getByRole("button", { name: "Notifications" }),
    ).toBeInTheDocument();
  });

  it("holds every tappable thing to a 44px target", async () => {
    // Rule 03, asked of this bar specifically because it is four links, a
    // wordmark, a glyph and a pill — the densest row in the product, and
    // the one where padding a target is most tempting to skip.
    await renderAt("/feed", <TopBar />);

    const barElement = bar();
    expect(barElement).not.toBeNull();
    const targets = barElement?.querySelectorAll("a, button") ?? [];
    // Wordmark, four tabs, the search glyph and the pill.
    expect(targets).toHaveLength(7);
    for (const element of targets) expect(element).toHaveClass("target");
  });
});
