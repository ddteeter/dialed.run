import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import a11yCss from "../../src/ui/a11y.css?raw";
import motionCss from "../../src/ui/motion.css?raw";
import { ROW_CLASS, useListMotion } from "../../src/ui/use-list-motion";

/**
 * A closet group switch, watched frame by frame in a real browser (#1736).
 *
 * happy-dom lays nothing out and runs no transition, so the hook's own
 * tests (`list-motion.dom.test.tsx`) assert what it decides. They cannot
 * see what is painted. This draws a two-track grid like the closet's,
 * with its trailing Add cell. The rows wear the real `collapsing-row`
 * rules, read out of `ui/motion.css`, and the test samples every frame
 * of a switch.
 */

/**
 * A Tailwind `@utility` out of one of the app's stylesheets, as the class
 * it becomes. Only the app's build turns a utility into a class, and this
 * project has no Tailwind, so the block is lifted out and renamed: the
 * rules under test are the app's own, not a copy. Nested rules are native
 * CSS in Chromium.
 */
function utility(stylesheet: string, name: string): string {
  const start = stylesheet.indexOf(`@utility ${name} {`);
  const end = stylesheet.indexOf("\n}\n", start);
  expect([start, end].every((index) => index > -1)).toBe(true);
  const head = `@utility ${name}`;
  const block = stylesheet.slice(start + head.length, end + 2);
  return `.${name}${block}`;
}

/**
 * A tile with the closet tile's shape: a link's tap target (`target`) with
 * a border, around content the collapse clips. The list is `isolate`, as
 * ClosetGrid's is, for the reason `reflowFrames` gives.
 */
const GRID_CSS = `
ul { isolation: isolate; display: grid; grid-template-columns: repeat(2, 180px); gap: 12px;
  margin: 0; padding: 0; list-style: none; }
.tile { border: 1px solid; overflow: hidden; }
.tile > span { display: block; block-size: 200px; }
.add { block-size: 200px; }
`;

interface Cell {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /**
  Whether anything is animating the cell itself.
  */
  readonly isMoving: boolean;
  readonly isLeaving: boolean;
  /**
  Whether the cell is what is painted at its own centre.
  */
  readonly isOnTop: boolean;
}

/**
One painted frame: each cell where it is drawn, relative to the grid.
*/
type Frame = readonly Cell[];

function Grid({ items }: Readonly<{ items: readonly string[] }>) {
  const { shown, leaving, listRef } = useListMotion(items, (key) => key);
  return createElement(
    "ul",
    { ref: listRef },
    ...shown.map((key) =>
      createElement(
        "li",
        {
          key,
          "data-key": key,
          className: ROW_CLASS,
          "data-leaving": leaving.has(key) ? "true" : undefined,
        },
        createElement(
          "div",
          { className: "tile target" },
          createElement("span", {}, key),
        ),
      ),
    ),
    createElement(
      "li",
      { key: "add", "data-key": "add" },
      createElement("div", { className: "add" }),
    ),
  );
}

function paint(): Frame {
  const grid = document.querySelector("ul");
  if (grid === null) return [];
  const origin = grid.getBoundingClientRect();
  return [...grid.children].map((child) => {
    const box = child.getBoundingClientRect();
    return {
      key: child instanceof HTMLElement ? String(child.dataset.key) : "",
      x: Math.round(box.x - origin.x),
      y: Math.round(box.y - origin.y),
      width: Math.round(box.width),
      height: Math.round(box.height),
      isMoving: child.getAnimations().length > 0,
      isLeaving:
        child instanceof HTMLElement && child.dataset.leaving === "true",
      isOnTop:
        document
          .elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          ?.closest("li")
          ?.isSameNode(child) ?? false,
    };
  });
}

async function nextFrame(): Promise<void> {
  await new Promise((resolve) => {
    requestAnimationFrame(resolve);
  });
}

/**
 * Every frame for `ms` after the switch from `before` to `after`.
 */
async function framesOfSwitch(
  before: readonly string[],
  after: readonly string[],
  ms: number,
): Promise<Frame[]> {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  const root = createRoot(host);
  mounted.push(root);
  flushSync(() => {
    root.render(createElement(Grid, { items: before }));
  });
  await nextFrame();
  flushSync(() => {
    root.render(createElement(Grid, { items: after }));
  });
  const frames: Frame[] = [];
  const start = performance.now();
  while (performance.now() - start < ms) {
    await nextFrame();
    frames.push(paint());
  }
  return frames;
}

const mounted: Root[] = [];
const style = document.createElement("style");
// The whole of motion.css first, for its tokens: a browser skips the
// `@utility` blocks it does not know, so only the lifted classes below
// carry them.
style.textContent = [
  motionCss,
  GRID_CSS,
  utility(motionCss, "collapsing-row"),
  utility(a11yCss, "target"),
].join("\n");
// `head.append(style)`, spelled this way for the reason
// `test/lib/zod-jitless.browser.test.ts` gives.
document.head.replaceChildren(...document.head.childNodes, style);

afterEach(() => {
  for (const root of mounted.splice(0)) root.unmount();
  document.body.replaceChildren();
});

function isOverlapping(a: Cell, b: Cell): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

function addCell(frame: Frame): Cell {
  const add = frame.find((cell) => cell.key === "add");
  if (add === undefined) throw new Error("no Add cell in the frame");
  return add;
}

/**
 * Three switches, one of each kind: every tile leaves (one group to
 * another), some stay and others arrive (a group to All), and some stay
 * and others leave (All to a group). One row's worth to two, so the Add
 * cell changes rows as well as places.
 */
const SWITCHES = [
  ["one group to another", ["T1", "T2"], ["B1", "B2", "B3"]],
  ["a group to All", ["B1", "B2"], ["T1", "T2", "B1", "B2"]],
  ["All to a group", ["T1", "T2", "B1"], ["B1"]],
] as const;

describe("a closet group switch, frame by frame (#1736)", () => {
  it.each(SWITCHES)(
    "%s never draws the Add cell over a tile",
    async (_name, before, after) => {
      const frames = await framesOfSwitch(before, after, 600);

      for (const frame of frames) {
        const add = addCell(frame);
        const covered = frame.filter(
          (cell) =>
            cell.key !== "add" && cell.height > 2 && isOverlapping(add, cell),
        );
        expect(covered.map((cell) => cell.key)).toEqual([]);
      }
    },
  );

  it.each(SWITCHES)(
    "%s gives the Add cell no move of its own",
    async (_name, before, after) => {
      const frames = await framesOfSwitch(before, after, 600);

      expect(frames.filter((frame) => addCell(frame).isMoving)).toEqual([]);
    },
  );

  it("folds a leaving tile past its tap target's floor", async () => {
    // A tile is a link, and a link's `target` holds it at 44px tall. The
    // collapse stopped there: strips, then gone in one frame.
    const frames = await framesOfSwitch(["T1", "T2"], ["B1"], 400);
    const folding = frames.flatMap((frame) =>
      frame.filter((cell) => cell.key === "T1" && cell.isLeaving),
    );

    expect(folding.length).toBeGreaterThan(0);
    expect(Math.min(...folding.map((cell) => cell.height))).toBeLessThan(44);
  });

  it("never draws a travelling tile over one that arrived (#1754)", async () => {
    // A group to All: B1 was first and is now fifth, T1 arrives first. The
    // old first tile was drawn over the new one, then slid off across the
    // other arrivals.
    const arrived = new Set(["T1", "T2", "T3"]);
    const frames = await framesOfSwitch(
      ["B1", "B2"],
      ["T1", "T2", "T3", "B1", "B2"],
      300,
    );

    const covered = frames.flatMap((frame) =>
      frame.filter((cell) => arrived.has(cell.key) && !cell.isOnTop),
    );
    expect(covered.map((cell) => cell.key)).toEqual([]);
  });

  it("still moves the tiles that stay", async () => {
    // The other half of the line drawn above: a row is measured and moved
    // as before, so the fix did not stop the reflow along with Add.
    const frames = await framesOfSwitch(["B1", "B2"], ["T1", "T2", "B1"], 300);

    expect(
      frames.some((frame) =>
        frame.some((cell) => cell.key === "B1" && cell.isMoving),
      ),
    ).toBe(true);
  });
});
