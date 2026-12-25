import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { CallResult } from "../../../src/modules/call/contract";
import { CallScreen } from "../../../src/modules/call/screen/components/CallScreen";
import { drawn } from "../../../src/modules/call/screen/facts";
import { renderWithRouter } from "../../modules/run-fixtures";
import { drawnText, saidText } from "../../modules/spoken-text";
import { violations } from "../../ui/axe";
import {
  belowThresholdCall,
  borrowedCall,
  confidentCall,
  drawnFrom,
  noForecastCall,
  probableCall,
  type Drawn,
} from "./fixtures";

/**
 * Screen B2 in its four states (design 302), each drawn from the
 * real view model: what is present, what is absent, and what a screen
 * reader hears.
 */
const WHEN = "Tomorrow · 6:10 AM · Steady";

/**
 * C0a's sentence under the heading (Round 63, 371).
 */
const SENTENCE =
  "There's no forecast for this hour, so this Call comes from all your runs.";

/**
 * C0a's sentence for a runner with no place, so never a forecast (the
 * owner's wording, 2026-12-24).
 */
const NO_PLACE =
  "We don't know where you run, so there's no forecast. This Call comes from all your runs.";

// `null` without the literal, as the repo's other tests write it.
const NOTHING = z.null().parse(JSON.parse("null"));

function draw(
  call: CallResult,
  options: { unit?: "f" | "c"; hasVerdicts?: boolean } = {},
): Drawn & { container: HTMLElement } {
  const made = drawnFrom(call, options.unit);
  const { container } = render(
    <CallScreen
      view={made.view}
      facts={made.facts}
      hasVerdicts={options.hasVerdicts}
      slots={{
        when: WHEN,
        sameConditions: <aside data-part="same-conditions">the feed</aside>,
      }}
    />,
  );
  return { ...made, container };
}

function part(name: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-part="${CSS.escape(name)}"]`,
  );
}

function partOrThrow(name: string): HTMLElement {
  const element = part(name);
  if (element === null) throw new Error(`no ${name}`);
  return element;
}

/**
 * The kit as drawn and as said, a row a piece.
 */
function kitRows(): { drawn: string; said: string }[] {
  return within(partOrThrow("kit"))
    .getAllByRole("listitem")
    .map((row) => ({ drawn: drawnText(row), said: saidText(row) }));
}

/**
 * The screen's one `h1`, found by its level alone.
 */
function headline(): HTMLElement {
  const [only, ...rest] = screen.getAllByRole("heading", { level: 1 });
  if (only === undefined || rest.length > 0) {
    throw new Error("not exactly one h1");
  }
  return only;
}

/**
 * The qualifier's tag inside the `h1`: its first child.
 */
function qualifierTag(): Element {
  const tag = headline().firstElementChild;
  if (tag === null) throw new Error("an empty h1");
  return tag;
}

/**
 * Whether `first` comes before `second` in the page.
 */
function isBefore(first: Element, second: Element): boolean {
  return (
    (first.compareDocumentPosition(second) &
      Node.DOCUMENT_POSITION_FOLLOWING) !==
    0
  );
}

describe("B2, a probable Call", () => {
  it("introduces the kit with the verb as the screen's one heading, drawn in capitals", () => {
    draw(probableCall());

    expect(headline()).toHaveAccessibleName("Probably wear");
    expect(headline()).toHaveClass("font-display", "text-display", "uppercase");
    // No qualifier: the verb is the heading's only part.
    expect(headline().children).toHaveLength(1);
  });

  it("draws the hour line over the verb and the confidence chip under it, without the slot brackets", () => {
    draw(probableCall());
    const heading = partOrThrow("heading");

    expect(drawnText(heading)).toBe(
      `${WHEN}Probably wearPROBABLE · 4 RUNS LIKE THIS`,
    );
    expect(saidText(heading)).toBe(
      `${WHEN}Probably wearProbable, 4 runs like this`,
    );
  });

  it("draws each piece's name with its line under it, as the view gives them", () => {
    const { view } = draw(probableCall());

    expect(kitRows()).toStrictEqual([
      {
        drawn: "Merino half-zipDIALED 8 OF 9 · 32–41°",
        said: "Merino half-zipDialed 8 of 9, 32 to 41 degrees",
      },
      {
        drawn: "Winter tightsTOO MUCH ONCE · 32–41°",
        said: "Winter tightsToo much once, 32 to 41 degrees",
      },
      {
        drawn: "Thermal beanieRUNNERS IN YOUR CLIMATE · 78% AT 32–41°",
        said: "Thermal beanieRunners in your climate, 78 percent at 32 to 41 degrees",
      },
      {
        drawn: "Trail socksNO VERDICTS YET",
        said: "Trail socksNo verdicts yet",
      },
    ]);
    // The same thing said of the view, so a change to a line's wording
    // moves the fixture and not this.
    expect(kitRows()).toStrictEqual(
      view.pieces.map((piece) => ({
        drawn: `${piece.name ?? ""}${drawn(piece.line.shown).join(" · ")}`,
        said: `${piece.name ?? ""}${piece.line.said}`,
      })),
    );
  });

  it("holds each part of a line together, so the line wraps only at its mark", () => {
    draw(probableCall());
    const [zip] = within(partOrThrow("kit")).getAllByRole("listitem");

    expect(
      [...(zip?.querySelectorAll(".whitespace-nowrap") ?? [])].map(
        (held) => held.textContent,
      ),
    ).toStrictEqual(["DIALED 8 OF 9", "32–41°"]);
  });

  it("follows the reader's unit, since the view formatted the line", () => {
    draw(probableCall(), { unit: "c" });

    expect(kitRows()[0]).toStrictEqual({
      drawn: "Merino half-zipDIALED 8 OF 9 · 0–5°",
      said: "Merino half-zipDialed 8 of 9, 0 to 5 degrees",
    });
  });

  it("says the engine's sentences in the hi-viz field", () => {
    const { view } = draw(probableCall());

    expect(partOrThrow("paragraph").textContent).toBe(
      "You've been too cold twice on runs like this. Skip the gloves — too much twice on runs like this.",
    );
    expect(partOrThrow("paragraph").textContent).toBe(view.paragraph);
  });

  it("puts the feed's block between the paragraph and the why-nots", () => {
    draw(probableCall());
    const feed = partOrThrow("same-conditions");

    expect(isBefore(partOrThrow("paragraph"), feed)).toBe(true);
    expect(isBefore(feed, partOrThrow("why-nots"))).toBe(true);
    expect(isBefore(partOrThrow("kit"), partOrThrow("paragraph"))).toBe(true);
    expect(isBefore(partOrThrow("heading"), partOrThrow("kit"))).toBe(true);
  });

  it("offers the why-nots under their caption", () => {
    draw(probableCall());

    expect(
      screen.getByRole("heading", { level: 2, name: "Why not" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Why not the tee?" }),
    ).toBeInTheDocument();
  });

  it("draws neither the borrowed field, the no-forecast note nor the count", () => {
    draw(probableCall());

    expect(part("borrowed")).toBeNull();
    expect(part("no-forecast")).toBeNull();
    expect(part("count")).toBeNull();
  });

  it("has nothing axe objects to", async () => {
    const { container } = draw(probableCall());

    expect(await violations(container)).toStrictEqual([]);
  });
});

describe("B2, a confident Call", () => {
  it("says WEAR THIS, with CONFIDENT in the chip PROBABLE takes", () => {
    draw(confidentCall());
    const heading = partOrThrow("heading");

    expect(headline()).toHaveAccessibleName("Wear this");
    expect(drawnText(heading)).toBe(
      `${WHEN}Wear thisCONFIDENT · 11 RUNS LIKE THIS`,
    );
    expect(saidText(heading)).toBe(
      `${WHEN}Wear thisConfident, 11 runs like this`,
    );
  });
});

describe("B2 with nothing in the slots", () => {
  it("draws no hour line and nothing where the feed's block goes", () => {
    const { view, facts } = drawnFrom(probableCall());
    render(<CallScreen view={view} facts={facts} />);

    expect(drawnText(partOrThrow("heading"))).toBe(
      "Probably wearPROBABLE · 4 RUNS LIKE THIS",
    );
    // No empty line stands where the hour line would: the verb, then the chip.
    expect(
      [...partOrThrow("heading").children].map((child) => child.tagName),
    ).toStrictEqual(["H1", "SPAN"]);
    expect(part("same-conditions")).toBeNull();
    expect(
      [...partOrThrow("call").querySelectorAll<HTMLElement>(":scope > *")].map(
        (child) => child.dataset.part,
      ),
    ).toStrictEqual(["heading", "kit", "paragraph", "why-nots"]);
  });

  // What a route's `hour && <X />` or `x ? <X /> : null` hands in with no
  // hour: React draws none of these, so neither may the hour line.
  it.each([NOTHING, false, true, ""])(
    "draws no hour line over the verb when the slot holds %j",
    (when) => {
      const { view, facts } = drawnFrom(probableCall());
      render(
        <CallScreen
          view={view}
          facts={facts}
          slots={{ when, sameConditions: undefined }}
        />,
      );

      expect(
        [...partOrThrow("heading").children].map((child) => child.tagName),
      ).toStrictEqual(["H1", "SPAN"]);
    },
  );

  it.each([NOTHING, false, true, ""])(
    "draws no hour line over the no-forecast heading when the slot holds %j",
    (when) => {
      const { view, facts } = drawnFrom(noForecastCall());
      render(
        <CallScreen
          view={view}
          facts={facts}
          slots={{ when, sameConditions: undefined }}
        />,
      );

      expect(
        [...partOrThrow("heading").children].map((child) => child.tagName),
      ).toStrictEqual(["H1", "DIV"]);
    },
  );

  it("draws no hour line over the borrowed heading with none in the slot", () => {
    const { view, facts } = drawnFrom(borrowedCall());
    render(<CallScreen view={view} facts={facts} />);

    expect(
      [...partOrThrow("heading").children].map((child) => child.tagName),
    ).toStrictEqual(["H1", "P"]);
  });
});

describe("B2 with no sentence and nothing left out", () => {
  it("has no hi-viz field and no why-nots, not empty ones", () => {
    const kit = probableCall().kit.slice(2);
    draw(probableCall({ kit, ranking: kit, evidence: [] }));

    expect(part("paragraph")).toBeNull();
    expect(part("why-nots")).toBeNull();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
  });

  it("has no list for a kit with no piece", () => {
    draw(probableCall({ kit: [], ranking: [] }));

    expect(part("kit")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("draws the line alone for a piece the lookup has no name for", () => {
    const { view, facts } = drawnFrom(probableCall());
    const [zip] = view.pieces;
    if (zip === undefined) throw new Error("no piece");
    render(
      <CallScreen
        view={{ ...view, pieces: [{ ...zip, name: undefined }] }}
        facts={facts}
      />,
    );

    expect(kitRows()).toStrictEqual([
      {
        drawn: "DIALED 8 OF 9 · 32–41°",
        said: "Dialed 8 of 9, 32 to 41 degrees",
      },
    ]);
    expect(
      within(partOrThrow("kit")).getByRole("listitem").children,
    ).toHaveLength(1);
  });
});

describe("C1b, a borrowed Call at home", () => {
  it("says whose runs it leans on in the field, on ink, with no kicker of its own", () => {
    const { view } = draw(borrowedCall());
    if (view.header.kind !== "call") throw new Error("not a Call");
    const field = partOrThrow("borrowed");

    expect(field).toHaveAttribute("data-ground", "ink");
    expect(field).toHaveClass("bg-ground", "text-hiviz-text", "text-body");
    expect(drawnText(field)).toBe(
      "No verdicts from you yet for an hour like this. This comes from runners in your climate, not from you.",
    );
    expect(saidText(field)).toBe(
      "No verdicts from you yet for an hour like this. This comes from runners in your climate, not from you.",
    );
    expect(drawnText(field)).toBe(view.header.body?.shown);
  });

  it("names the Call borrowed inside its one heading, as words a reader hears", () => {
    draw(borrowedCall());

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Borrowed call, Probably wear",
      }),
    ).toBe(headline());
    // The heading says the words it draws and no other: the said form
    // adds only the comma.
    expect(drawnText(headline())).toBe("Borrowed callProbably wear");
    expect(saidText(headline())).toBe("Borrowed call,Probably wear");
  });

  it("draws BORROWED CALL as a MONO.xs tag over the verb, hi-viz on ink", () => {
    draw(borrowedCall());
    const tag = qualifierTag();

    expect(drawnText(tag)).toBe("Borrowed call");
    expect(tag).toHaveAttribute("data-ground", "ink");
    expect(tag).toHaveClass("self-start", "bg-ground", "text-hiviz-text");
    expect(tag.firstElementChild).toHaveClass("font-mono", "text-mono-xs");
  });

  it("puts the hour line over the heading and the field under it, with no chip", () => {
    const { view } = draw(borrowedCall());
    if (view.header.kind !== "call") throw new Error("not a Call");
    const field = partOrThrow("borrowed");

    expect(isBefore(screen.getByText(WHEN), headline())).toBe(true);
    expect(isBefore(headline(), field)).toBe(true);
    expect(drawnText(partOrThrow("heading"))).toBe(
      `${WHEN}Borrowed callProbably wear${view.header.body?.shown ?? ""}`,
    );
  });

  it("draws the pieces with the lines the view gives them", () => {
    const { view } = draw(borrowedCall());

    expect(kitRows()).toStrictEqual(
      view.pieces.map((piece) => ({
        drawn: `${piece.name ?? ""}${drawn(piece.line.shown).join(" · ")}`,
        said: `${piece.name ?? ""}${piece.line.said}`,
      })),
    );
    expect(kitRows().map((row) => row.drawn)).toStrictEqual([
      "SingletRUNNERS IN YOUR CLIMATE · 81% AT 77–86°",
      "Split shortsRUNNERS IN YOUR CLIMATE · 74% AT 77–86°",
      "Mesh capWORKS AT 68–90°",
    ]);
  });

  it("has no paragraph, no no-forecast note and no count", () => {
    const { view } = draw(borrowedCall());

    expect(view.paragraph).toBeUndefined();
    expect(part("paragraph")).toBeNull();
    expect(part("no-forecast")).toBeNull();
    expect(part("count")).toBeNull();
  });

  it("has nothing axe objects to", async () => {
    const { container } = draw(borrowedCall());

    expect(await violations(container)).toStrictEqual([]);
  });
});

describe("C0a, a Call with no forecast", () => {
  it("names the Call no-forecast inside its one heading, as words a reader hears", () => {
    draw(noForecastCall());

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "No forecast, Probably wear",
      }),
    ).toBe(headline());
    expect(drawnText(headline())).toBe("No forecastProbably wear");
    expect(saidText(headline())).toBe("No forecast,Probably wear");
  });

  it("draws NO FORECAST as a MONO.xs tag over the verb, in an ink outline", () => {
    draw(noForecastCall());
    const tag = qualifierTag();

    expect(drawnText(tag)).toBe("No forecast");
    expect(tag).not.toHaveAttribute("data-ground");
    expect(tag).toHaveClass("self-start", "border", "border-ink");
    expect(tag.firstElementChild).toHaveClass("font-mono", "text-mono-xs");
  });

  it("says why under the heading, then the chip over all the runner's runs, with no card and no IN BAND", () => {
    const { container } = draw(noForecastCall());
    const note = partOrThrow("no-forecast");

    expect(isBefore(screen.getByText(WHEN), headline())).toBe(true);
    expect(isBefore(headline(), note)).toBe(true);
    expect(note).not.toHaveClass("rounded-card", "bg-panel");
    expect(screen.getByText(SENTENCE)).toHaveClass("text-body", "text-quiet");
    expect(drawnText(note)).toBe(`${SENTENCE}PROBABLE · 23 RUNS`);
    expect(saidText(note)).toBe(`${SENTENCE}Probable, 23 runs`);
    expect(drawnText(partOrThrow("heading"))).toBe(
      `${WHEN}No forecastProbably wear${SENTENCE}PROBABLE · 23 RUNS`,
    );
    expect(container.textContent).not.toMatch(/like this/iu);
  });

  it("has no paragraph and no borrowed field, and still offers the why-nots", () => {
    const { view } = draw(noForecastCall());

    expect(view.paragraph).toBeUndefined();
    expect(part("paragraph")).toBeNull();
    expect(part("borrowed")).toBeNull();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toStrictEqual(["Why not the tee?+", "Why not the vest?+"]);
  });

  it("draws the pieces with the lines the view gives them", () => {
    const { view } = draw(noForecastCall());

    expect(kitRows().map((row) => row.drawn)).toStrictEqual(
      view.pieces.map(
        (piece) => `${piece.name ?? ""}${drawn(piece.line.shown).join(" · ")}`,
      ),
    );
  });

  it("draws NO FORECAST and its note over a header with a body, and no borrowed field", () => {
    // No scorer sends this: with no forecast confidenceOf answers
    // `probable`, never `borrowed`. The header would still carry a body
    // (where the kit came from), and no forecast is what the screen draws.
    const call: CallResult = { ...noForecastCall(), confidence: "borrowed" };
    const { view } = draw(call);
    expect(view.header.kind === "call" && view.header.body).toBeTruthy();

    expect(headline()).toHaveAccessibleName("No forecast, Probably wear");
    expect(partOrThrow("no-forecast")).toBeInTheDocument();
    expect(part("borrowed")).toBeNull();
    expect(drawnText(partOrThrow("heading"))).toBe(
      `${WHEN}No forecastProbably wear${SENTENCE}PROBABLE · 23 RUNS`,
    );
  });

  it("has nothing axe objects to", async () => {
    const { container } = draw(noForecastCall());

    expect(await violations(container)).toStrictEqual([]);
  });
});

describe("C0a for a runner with no place", () => {
  it("says there is no forecast until a place is added, and leads to where one is", async () => {
    const { view, facts } = drawnFrom(noForecastCall());
    const { router, container } = await renderWithRouter(
      <CallScreen
        view={view}
        facts={{ ...facts, hasPlace: false }}
        slots={{ when: WHEN, sameConditions: undefined }}
      />,
    );

    expect(await screen.findByText(NO_PLACE)).toHaveClass(
      "text-body",
      "text-quiet",
    );
    expect(screen.queryByText(SENTENCE)).toBeNull();
    const note = partOrThrow("no-forecast");
    expect(drawnText(note)).toBe(
      `${NO_PLACE}Add where you runPROBABLE · 23 RUNS`,
    );
    expect(await violations(container)).toStrictEqual([]);

    await userEvent
      .setup()
      .click(within(note).getByRole("link", { name: "Add where you run" }));
    expect(router.state.location.pathname).toBe(
      "/onboarding/settings/calibration",
    );
  });

  it("keeps the failed forecast's sentence, with no link, for a runner with a place", () => {
    const { view, facts } = drawnFrom(noForecastCall());
    render(<CallScreen view={view} facts={{ ...facts, hasPlace: true }} />);

    expect(screen.getByText(SENTENCE)).toBeVisible();
    expect(screen.queryByText(NO_PLACE)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("C0b, below the verdict threshold", () => {
  it("draws the count alone, whatever kit the view lists", () => {
    // The count's header over a view that still holds a kit and why-nots,
    // so this holds whether or not the engine lists one below the threshold.
    const { header } = drawnFrom(belowThresholdCall()).view;
    const above = drawnFrom(probableCall());
    const { container } = render(
      <CallScreen
        view={{ ...above.view, header }}
        facts={above.facts}
        slots={{ when: WHEN, sameConditions: <aside>the feed</aside> }}
      />,
    );

    expect(above.view.pieces).not.toHaveLength(0);
    expect(above.facts.whyNots).not.toHaveLength(0);
    expect(part("count")).not.toBeNull();
    expect(container.children).toHaveLength(1);
    expect(part("call")).toBeNull();
    expect(part("kit")).toBeNull();
    expect(part("why-nots")).toBeNull();
    expect(screen.queryByText("the feed")).toBeNull();
    expect(screen.queryByText(WHEN)).toBeNull();
  });

  it("makes the count the screen's one heading", () => {
    draw(belowThresholdCall());

    expect(
      screen.getAllByRole("heading").map((heading) => heading.textContent),
    ).toStrictEqual(["7 more verdicts"]);
  });

  it("hands the runner's verdict total to the count", () => {
    draw(belowThresholdCall(0), { hasVerdicts: true });

    expect(
      screen.getByText(
        "Verdicts count on runs with conditions. Yours so far have none.",
      ),
    ).toBeInTheDocument();
  });

  it("has nothing axe objects to", async () => {
    const { container } = draw(belowThresholdCall());

    expect(await violations(container)).toStrictEqual([]);
  });
});
