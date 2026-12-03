import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { COLUMN, Page } from "../../src/ui/Page";
import { BellProvider } from "../../src/ui/PhoneBell";

/**
 * The content column seven authenticated routes sit in.
 *
 * Three things are the props and everything else is fixed: how wide the
 * column is, what the heading says, and whether something sits opposite
 * the heading. The width classes are asserted by name because `width` is
 * a contract (Round 54 · 168.1: one column for every runner screen),
 * not because a look is being pinned.
 */
/**
 * The phone gutter a `Page` of this width draws: its one unprefixed
 * `px-` class.
 */
function phoneGutter(
  width: "column" | "page" | "step" | "close" | "table",
): string[] | undefined {
  return render(<Page width={width}>body</Page>)
    .container.firstElementChild?.className.split(" ")
    .filter((name) => name.startsWith("px-"));
}

describe("Page", () => {
  it("is the reading column by default", () => {
    const { container } = render(<Page title="Runs">body</Page>);

    const column = container.firstElementChild;
    expect(column).toHaveClass("wide:max-w-column");
    expect(column).not.toHaveClass("max-w-panel");
  });

  it("centres the column at every width, never left-aligned at 720 (168.1)", () => {
    // Round 54 · 168.1 replaces DS3's "left-aligned inside the page
    // measure": at >=720 every runner screen is one MEASURE.column,
    // centred. A `wide:mx-0` or `desk:mx-0` anywhere on it would undo that.
    for (const width of ["column", "step", "close"] as const) {
      const page = render(<Page width={width}>body</Page>).container
        .firstElementChild;
      expect(page).toHaveClass("mx-auto");
      expect(page?.className).not.toMatch(/(?:wide|desk):mx-0/u);
    }
  });

  it("is COLUMN by default, the class a screen drawing its own column takes", () => {
    const column = render(<Page>body</Page>).container.firstElementChild;
    expect(column).toHaveClass(...COLUMN.split(" "));
    // Capped from 720 only: below it a screen is fluid (DS4), 620–719
    // included (#703 R2-ONB-03).
    expect(COLUMN.split(" ")).toStrictEqual([
      "mx-auto",
      "w-full",
      "wide:max-w-column",
    ]);
  });

  it("is fluid on a phone and the column from 720 for an onboarding step and P3's close (#703 R2-ONB-03)", () => {
    for (const width of ["step", "close"] as const) {
      const page = render(<Page width={width}>body</Page>).container
        .firstElementChild;
      // DS4: nothing pins a phone screen's width, so no 390 panel below 720.
      // The cap starts at 720, so P3's band reaches both screen edges on
      // a 620–719 window as on a 390 one.
      expect(page).toHaveClass("mx-auto", "w-full", "wide:max-w-column");
      expect(page).not.toHaveClass("max-w-panel");
      expect(page).not.toHaveClass("max-w-column");
      expect(page).not.toHaveClass("desk:max-w-page");
    }
  });

  it("takes the closet's page measure, centred, for a state that replaces it (R55·185)", () => {
    const page = render(<Page width="page">body</Page>).container
      .firstElementChild;
    expect(page).toHaveClass("mx-auto", "w-full", "max-w-page");
    expect(page).not.toHaveClass("max-w-column");
  });

  it("lets a Desk table run to the page measure, left-aligned (168.3)", () => {
    const table = render(<Page width="table">body</Page>).container
      .firstElementChild;
    expect(table).toHaveClass("max-w-page");
    expect(table).not.toHaveClass("mx-auto");
    expect(table).not.toHaveClass("max-w-column");
  });

  it("keeps the column's own layout whichever width it is", () => {
    // The rest of the column is not a prop, and a mutant that emptied the
    // template would take it with the width.
    const { container } = render(<Page title="Runs">body</Page>);

    expect(container.firstElementChild).toHaveClass(
      "flex",
      "w-full",
      "flex-col",
      "gap-6",
      "py-8",
    );
  });

  it("gives a column no gutter of its own from 720, and the page measures theirs (R57·263)", () => {
    // Gutters belong to the page: a 620 column is 620 of content.
    for (const width of ["column", "step", "close"] as const) {
      const page = render(<Page width={width}>body</Page>).container
        .firstElementChild;
      expect([width, page?.className.split(" ")]).toEqual([
        width,
        expect.arrayContaining(["px-5", "wide:px-0"]),
      ]);
    }
    for (const width of ["page", "table"] as const) {
      const page = render(<Page width={width}>body</Page>).container
        .firstElementChild;
      expect(page).toHaveClass("wide:px-6");
      expect(page).not.toHaveClass("wide:px-0");
    }
  });

  it("sets one phone gutter, SPACE[5], and the closet's 16 (R62·360)", () => {
    expect(phoneGutter("column")).toEqual(["px-5"]);
    expect(phoneGutter("step")).toEqual(["px-5"]);
    expect(phoneGutter("close")).toEqual(["px-5"]);
    expect(phoneGutter("table")).toEqual(["px-5"]);
    // The closet list's own gutter, for a system state that replaces it.
    expect(phoneGutter("page")).toEqual(["px-4"]);
  });

  it("renders the title as the page's heading", () => {
    render(<Page title="Notifications">body</Page>);

    expect(
      screen.getByRole("heading", { level: 1, name: "Notifications" }),
    ).toBeInTheDocument();
  });

  it("leaves the heading out of the tab order and unfocused by default", () => {
    render(<Page title="Strava">body</Page>);

    const heading = screen.getByRole("heading", { level: 1, name: "Strava" });
    expect(heading).not.toHaveAttribute("tabindex");
    expect(heading).not.toHaveFocus();
  });

  it("lands focus on the heading when asked to (round 39 #66)", () => {
    render(
      <Page title="Strava" focusTitle>
        body
      </Page>,
    );

    const heading = screen.getByRole("heading", { level: 1, name: "Strava" });
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(heading).toHaveFocus();
  });

  it("renders no heading at all when the page owns its own", () => {
    // Run detail is the one: `RunDetail` renders the run's heading, so a
    // second empty `h1` above it would be a second, wrong document
    // outline.
    render(<Page>body</Page>);

    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.getByText("body")).toBeInTheDocument();
  });

  it("puts an action opposite the heading, in the heading's own row", () => {
    render(
      <Page title="Runs" headingAction={<button type="button">+ Add</button>}>
        body
      </Page>,
    );

    const heading = screen.getByRole("heading", { level: 1, name: "Runs" });
    const headingAction = screen.getByRole("button", { name: "+ Add" });
    // In the heading's row, not merely both on the page — the row is what
    // puts the action opposite the heading rather than under it. The
    // action and the phone's bell share the row's far end (Design 169.1).
    expect(headingAction.parentElement?.parentElement).toBe(
      heading.parentElement,
    );
    expect(heading.parentElement).toHaveClass("justify-between");
  });

  it("ends the heading row in the phone's bell, after the action (Design 169.1)", () => {
    render(
      <BellProvider value={<button type="button">Notifications</button>}>
        <Page title="Feed" headingAction={<a href="#find">Find runners</a>}>
          body
        </Page>
      </BellProvider>,
    );
    const heading = screen.getByRole("heading", { level: 1, name: "Feed" });
    const end = screen.getByRole("link", {
      name: "Find runners",
    }).parentElement;
    expect(end?.parentElement).toBe(heading.parentElement);
    expect(end).toHaveClass("flex", "items-center", "gap-3");
    expect(end?.lastElementChild).toHaveAttribute(
      "data-slot",
      "notification-bell",
    );
  });

  it("puts a sub-page's back link above the heading, sharing its row with the bell (Design 169.1)", () => {
    render(
      <BellProvider value={<button type="button">Notifications</button>}>
        <Page title="Privacy" back={<a href="#back">Settings</a>}>
          body
        </Page>
      </BellProvider>,
    );
    const back = screen.getByRole("link", { name: "Settings" });
    const row = back.parentElement;
    expect(row).toHaveAttribute("data-part", "page-back");
    expect(row).toHaveClass("flex", "items-center", "justify-between");
    expect(row?.lastElementChild).toHaveAttribute(
      "data-slot",
      "notification-bell",
    );
    // Above the heading, and the heading row holds no second bell.
    const heading = screen.getByRole("heading", { level: 1, name: "Privacy" });
    expect(
      (row?.compareDocumentPosition(heading) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Notifications" }),
    ).toHaveLength(1);
  });

  it("draws no back row without a back link", () => {
    render(<Page title="Runs">body</Page>);
    expect(document.querySelector("[data-part='page-back']")).toBeNull();
  });

  it("renders the heading row even with no action, so adding one moves nothing", () => {
    render(<Page title="Runs">body</Page>);

    const heading = screen.getByRole("heading", { level: 1, name: "Runs" });
    expect(heading.parentElement).toHaveClass(
      "flex",
      "items-center",
      "justify-between",
    );
  });

  it("renders children below the heading", () => {
    render(
      <Page title="Runs">
        <p>the list</p>
      </Page>,
    );

    expect(screen.getByText("the list")).toBeInTheDocument();
  });

  it("stamps the hydration signal, because onboarding wears no Layout", async () => {
    // O1, O3 and P3 render `Page` with no `Layout`, and they are the three
    // screens that are *entirely* controlled forms — so without this the
    // app's only "React has attached" signal was missing exactly where it
    // matters most. The onboarding demo timed out on it, which is how this
    // was found.
    delete document.documentElement.dataset.hydrated;

    render(<Page title="Settings">body</Page>);

    await waitFor(() => {
      expect(document.documentElement.dataset.hydrated).toBe("true");
    });
  });
});

describe("Page's kicker (round 47 #120)", () => {
  it("sits above the heading, in one group with it", () => {
    render(
      <Page title="Start your closet" kicker={<span>Step 3 of 3</span>}>
        body
      </Page>,
    );

    const kicker = screen.getByText("Step 3 of 3");
    const heading = screen.getByRole("heading", { level: 1 });
    expect(kicker.compareDocumentPosition(heading)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // One group, SPACE[2] apart, not the column's gap between groups.
    const group = kicker.parentElement;
    expect(group).toHaveClass("flex", "flex-col", "gap-2");
    expect(group).toContainElement(heading);
  });

  it("adds no group around a heading with no kicker", () => {
    const { container } = render(<Page title="Runs">body</Page>);

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.parentElement?.parentElement).toBe(
      container.firstElementChild,
    );
  });
});
