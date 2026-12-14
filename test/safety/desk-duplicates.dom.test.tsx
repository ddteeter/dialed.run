import { render, screen, within } from "@testing-library/react";
import type { MatcherFunction } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DeskDuplicates } from "../../src/modules/safety/review/components/DeskDuplicates";
import type { DuplicateCandidate } from "../../src/modules/safety/review/duplicates";
import { duplicatesReport } from "../../src/modules/safety/review/duplicates-report";
import { bracketed } from "../ui/bracketed";
import { drawnText, saidText } from "../modules/spoken-text";

/**
 * The header's counts, by what they draw and what they say: the arrow
 * is drawn and said "become", each dot drawn and said as a comma (#1639
 * A10). The innermost element that draws them all.
 */
function counts(drawn: string, said: string): MatcherFunction {
  const whole = `[${drawn}]`;
  return (_content, element) =>
    element !== null &&
    drawnText(element) === whole &&
    saidText(element) === said &&
    [...element.children].every((child) => drawnText(child) !== whole);
}

/**
 * Operator Screens D2 (task 110): a heading and its variants per probable
 * product, read-only (D-30).
 */

function candidate(
  brand: string,
  variants: readonly (readonly [string, number])[],
): DuplicateCandidate {
  return {
    brand,
    products: variants.map(([name, pieces]) => ({
      id: `${brand}:${name}`,
      name,
      normalizedName: name.toLowerCase(),
      pieces,
    })),
  };
}

/**
 * The board as the Desk builds it, when a test renders it rather than
 * while the file is collected (#1844).
 */
function board() {
  return duplicatesReport([
    candidate("Nike", [
      ["Pegasus 41", 14],
      ["Air Zoom Pegasus 41", 5],
    ]),
    candidate("Tracksmith", [
      ["Harrier Long Sleeve", 29],
      ["Harrier LS", 6],
      ["Harrier long-sleeve tee", 3],
    ]),
  ]);
}

function renderReport(report = board()) {
  return render(<DeskDuplicates report={report} />);
}

function cards(): HTMLElement[] {
  return screen
    .getAllByRole("heading", { level: 2 })
    .map((heading) => heading.closest("li") ?? heading);
}

describe("the header", () => {
  it("names the page", () => {
    renderReport();
    expect(
      screen.getByRole("heading", { level: 1, name: "Duplicates" }),
    ).toBeTruthy();
  });

  it("counts names, probable products and pieces affected", () => {
    renderReport();
    expect(
      screen.getByText(
        counts(
          "5 names → 2 probable products · 57 pieces affected",
          "5 names become 2 probable products, 57 pieces affected",
        ),
      ),
    ).toBeTruthy();
  });

  it("sets the count beside the heading, not at the far edge (N3-16)", () => {
    renderReport();
    const head = screen.getByRole("heading", {
      level: 1,
      name: "Duplicates",
    }).parentElement;
    expect(head).toHaveClass("flex", "flex-wrap", "items-baseline", "gap-3");
    expect(head).not.toHaveClass("justify-between");
  });

  it("says the arrow as a word and hides the glyph", () => {
    renderReport();
    const arrow = screen.getByText("→");
    expect(arrow.getAttribute("aria-hidden")).toBe("true");
    expect(arrow.nextElementSibling?.textContent).toBe("become ");
    expect(arrow.nextElementSibling?.className).toContain("sr-only");
  });

  it("counts one of each in the singular", () => {
    // Not a state the query can produce (a group has two names at
    // least), but it is the one input where every noun is singular.
    renderReport(duplicatesReport([candidate("Ciele", [["GoCap", 1]])]));
    expect(
      screen.getByText(
        counts(
          "1 name → 1 probable product · 1 piece affected",
          "1 name become 1 probable product, 1 piece affected",
        ),
      ),
    ).toBeTruthy();
    expect(screen.getByText(bracketed("1 piece"))).toBeTruthy();
  });

  it("states that nothing here acts", () => {
    renderReport();
    expect(screen.getByText(/^Nothing here does anything\./u)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("the groups", () => {
  it("draws one card per probable product, most pieces first", () => {
    renderReport();
    expect(
      cards().map((card) => within(card).getByRole("heading").textContent),
    ).toEqual(["Tracksmith[38 pieces]", "Nike[19 pieces]"]);
  });

  it("draws each as 197's card, its count one unbroken token (R62·361.1, #1137)", () => {
    renderReport();
    for (const card of cards()) {
      expect(card).toHaveClass("rounded-card", "border", "border-hairline");
    }
    const [tracksmith] = cards();
    const count = within(tracksmith ?? document.body).getByText(
      bracketed("38 pieces"),
    );
    expect(count).toHaveClass("shrink-0", "whitespace-nowrap");
  });

  it("puts the probable name first, in bold", () => {
    renderReport();
    const [tracksmith] = cards();
    const rows = within(tracksmith ?? document.body).getAllByRole("listitem");
    const strong = rows[0]?.querySelector("strong");
    expect(strong?.firstChild?.textContent).toBe("Harrier Long Sleeve");
    // #1128: heard as the probable spelling, which bold alone never said.
    expect(strong?.textContent).toBe("Harrier Long Sleeve, probable spelling");
    expect(
      within(strong ?? document.body).getByText(", probable spelling"),
    ).toHaveClass("sr-only");
    expect(rows[1]?.querySelector("strong")).toBeNull();
    expect(rows[1]?.textContent).toBe("Harrier LS6 pieces");
  });

  it("names each count as pieces for a screen reader", () => {
    renderReport(
      duplicatesReport([
        candidate("Janji", [
          ["Thermal Tights", 2],
          ["Thermal Tight", 1],
        ]),
      ]),
    );
    const rows = within(cards()[0] ?? document.body).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Thermal Tights, probable spelling2 pieces",
      "Thermal Tight1 piece",
    ]);
  });

  it("renders a runner-typed name as text, never markup", () => {
    renderReport(
      duplicatesReport([
        candidate("<b>Acme</b>", [
          ["<img src=x onerror=alert(1)>", 2],
          ["Plain", 1],
        ]),
      ]),
    );
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
    expect(screen.getByText("<b>Acme</b>")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("a clean catalogue", () => {
  it("says so under a zeroed count, and draws no cards", () => {
    renderReport(duplicatesReport([]));
    expect(
      screen.getByText(
        "No near-misses. Every product name under each brand is distinct.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        counts(
          "0 names · 0 probable products · 0 pieces affected",
          "0 names, 0 probable products, 0 pieces affected",
        ),
      ),
    ).toBeTruthy();
    // Round 46, 110a: nothing becomes anything at zero, so no arrow.
    expect(screen.queryByText("→")).toBeNull();
    expect(screen.queryByText(/become/u)).toBeNull();
    // Body text on the column, not the intro's small size.
    const clean = screen.getByText(/^No near-misses\./u);
    expect(clean.className).toContain("text-body");
    expect(clean.className).toContain("max-w-column");
    expect(screen.queryAllByRole("heading", { level: 2 })).toEqual([]);
  });

  it("does not show the clean line beside groups", () => {
    renderReport();
    expect(screen.queryByText(/^No near-misses\./u)).toBeNull();
  });
});

describe("a report cut at its limit (#390)", () => {
  it("says it read only that many, under the intro, beside the groups", () => {
    // 7, not the cap: the line says the number it is handed.
    renderReport(
      duplicatesReport(
        [
          candidate("Ciele", [
            ["GoCap", 1],
            ["Go Cap", 1],
          ]),
        ],
        7,
      ),
    );
    const cut = screen.getByText(
      "Read the first 7 products only. Near-misses past them aren't shown.",
    );
    expect(cut).toHaveClass("text-small", "text-muted", "max-w-column");
    expect(cut.previousElementSibling).toHaveTextContent(/^Nothing here/u);
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
  });

  it("scopes the clean line to what it read", () => {
    renderReport(duplicatesReport([], 7));
    expect(
      screen.getByText("No near-misses in the first 7 products."),
    ).toHaveClass("text-body");
    expect(screen.queryByText(/Every product name/u)).toBeNull();
  });

  it("says a cut at one product in the singular (#1348)", () => {
    renderReport(duplicatesReport([], 1));
    expect(
      screen.getByText("No near-misses in the first 1 product."),
    ).toBeVisible();
  });

  it("says a cut at one product in the singular when it found some", () => {
    renderReport(
      duplicatesReport(
        [
          candidate("Ciele", [
            ["GoCap", 1],
            ["Go Cap", 1],
          ]),
        ],
        1,
      ),
    );
    expect(
      screen.getByText(
        "Read the first 1 product only. Near-misses past them aren't shown.",
      ),
    ).toBeVisible();
  });

  it("says nothing about a cut when the read was whole", () => {
    renderReport(duplicatesReport([]));
    expect(screen.queryByText(/products only/u)).toBeNull();
  });
});
