import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/ui/motion.css";
import { navTransitionTypes } from "../../src/lib/browser/nav-transition";

/**
 * A navigation run in a real browser, watched (#1739).
 *
 * Every other test of the navigation types pins a table or the text of
 * the CSS. Neither can see a transition that never starts, and that is
 * how a laptop came to play the phone's push with nothing to say so. This
 * one builds a real router with the app's own `types`, as `src/router.tsx`
 * does (that file cannot be imported by a test). It loads the app's
 * `motion.css`, navigates, and reads back what the browser actually
 * started and animated.
 */

interface Watched {
  /**
  The types of the transition the navigation started, or `undefined` if
  it started none.
  */
  readonly types: readonly string[] | undefined;
  /**
  Each running animation, as `name@pseudo-element`.
  */
  readonly animations: readonly string[];
}

const original = document.startViewTransition.bind(document);
const mounted: Root[] = [];

afterEach(() => {
  document.startViewTransition = original;
  for (const root of mounted.splice(0)) root.unmount();
  document.body.replaceChildren();
});

function screen(text: string) {
  return () => createElement("p", {}, text);
}

function closetRouter() {
  const root = createRootRoute({ component: () => createElement(Outlet) });
  const routeTree = root.addChildren([
    createRoute({
      getParentRoute: () => root,
      path: "/closet",
      component: screen("closet"),
    }),
    createRoute({
      getParentRoute: () => root,
      path: "/closet/$itemId",
      component: screen("garment"),
    }),
    createRoute({
      getParentRoute: () => root,
      path: "/feed",
      component: screen("feed"),
    }),
  ]);
  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/closet"] }),
    defaultViewTransition: { types: navTransitionTypes },
  });
}

/**
 * Each animation on the document, by its keyframes' name and the
 * pseudo-element it runs on.
 */
function runningAnimations(): string[] {
  return document.getAnimations().map((animation) => {
    const name =
      animation instanceof CSSAnimation ? animation.animationName : "";
    const effect = animation.effect;
    const pseudo =
      effect instanceof KeyframeEffect ? String(effect.pseudoElement) : "";
    return `${name}@${pseudo}`;
  });
}

/**
 * Renders the app's router on the closet in a window `width` wide, navigates to
 * `to`, and reports the transition the browser started.
 */
async function watch(to: string, width: number): Promise<Watched> {
  await page.viewport(width, 800);
  const router = closetRouter();
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  const root = createRoot(host);
  mounted.push(root);
  root.render(createElement(RouterProvider, { router }));
  await router.load();

  let started: ViewTransition | undefined;
  document.startViewTransition = (options) => {
    started = original(options);
    return started;
  };
  await router.navigate({ to });
  if (started === undefined) return { types: undefined, animations: [] };
  await started.ready;
  const watched = {
    types: [...started.types],
    animations: runningAnimations(),
  };
  await started.finished;
  return watched;
}

describe("a navigation at the phone's width", () => {
  it("pushes into a garment: the new screen slides, the old dims", async () => {
    const watched = await watch("/closet/g1", 390);

    expect(watched.types).toEqual(["nav-push"]);
    expect(watched.animations).toContain(
      "nav-push-in@::view-transition-new(root)",
    );
    expect(watched.animations).toContain("nav-dim@::view-transition-old(root)");
  });
});

describe("a navigation at a laptop's width", () => {
  it("swaps into a garment: the new screen fades in, nothing travels", async () => {
    const watched = await watch("/closet/g1", 1280);

    expect(watched.types).toEqual(["nav-swap"]);
    expect(watched.animations).toContain(
      "nav-fade-in@::view-transition-new(root)",
    );
    // The outgoing holds until covered: no animation on it at all.
    expect(
      watched.animations.filter((name) =>
        name.endsWith("::view-transition-old(root)"),
      ),
    ).toEqual([]);
  });

  it("starts no transition between tabs", async () => {
    const watched = await watch("/feed", 1280);

    expect(watched).toEqual({ types: undefined, animations: [] });
  });
});

describe("the edge of the wide column", () => {
  it("is BREAKPOINT.wide: 719 pushes, 720 swaps", async () => {
    const narrow = await watch("/closet/g1", 719);
    const wide = await watch("/closet/g1", 720);

    expect(narrow.types).toEqual(["nav-push"]);
    expect(wide.types).toEqual(["nav-swap"]);
  });
});
