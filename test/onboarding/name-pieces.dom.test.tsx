import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { NamePieces } from "../../src/modules/onboarding/components/NamePieces";
import { CHIP } from "../../src/ui";
import type {
  NameableItem,
  NamedResult,
} from "../../src/modules/onboarding/naming";
import { carriedSince } from "../ui/carry-spy";
import { saidText } from "../modules/spoken-text";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
A tap-list piece's brand, as the row stores it: none.
*/
const NOTHING = z.null().parse(JSON.parse("null"));

/**
 * Screen P2.5 (design §AC), whose argument is that a category cannot
 * remember.
 *
 * The assertions that matter most are the ones about what it refuses to
 * do: it never gates, it never claims to know a stranger's favourites, and
 * it never tells the runner something the build cannot back up.
 */
function piece(name: string, category = "Top"): NameableItem {
  return {
    // A slug, because the real thing is a ULID and the id ends up inside a
    // `datalist` id. The first version used the label verbatim, which put
    // a space in an HTML id — invalid, and it broke `querySelector` in a
    // way that looked like a test-harness quirk rather than a bad fixture.
    itemId: name.toLowerCase().replaceAll(" ", "-"),
    label: name,
    subtitle: [category, "Generic"],
    shown: { brand: NOTHING, name },
  };
}

const SIX = [
  piece("Running tights", "Bottom"),
  piece("Merino base layer"),
  piece("Beanie", "Headwear"),
  piece("Running gloves", "Gloves"),
  piece("Short sleeve tee"),
  piece("Running socks", "Socks"),
];

function renderScreen(
  overrides: {
    items?: readonly NameableItem[];
    totalCount?: number;
    result?: NamedResult;
    models?: readonly string[];
    /**
    What every naming is answered with instead of a result.
    */
    failure?: Error;
    onStale?: () => void;
  } = {},
) {
  const items = overrides.items ?? SIX;
  const nameGarment = vi.fn(() =>
    overrides.failure === undefined
      ? Promise.resolve(
          overrides.result ?? {
            label: "Smartwool Intraknit 200",
            subtitle: ["Top", "Matched"],
            isNamed: true,
            shown: { brand: "Smartwool", name: "Intraknit 200" },
          },
        )
      : Promise.reject(overrides.failure),
  );
  const onBrandInput = vi.fn();
  render(
    <NamePieces
      offer={{ items, totalCount: overrides.totalCount ?? items.length }}
      nameGarment={nameGarment}
      brandOptions={["Smartwool", "Smartwater"]}
      onBrandInput={onBrandInput}
      modelOptions={overrides.models ?? ["Intraknit 200", "Classic 150"]}
      onStale={overrides.onStale}
    />,
  );
  return { nameGarment, onBrandInput };
}

const counter = () => screen.getByText(/of \d+ named$/);

/**
 * Opens the first offer. Named by what it does rather than indexed at the
 * call site, so no test needs a non-null assertion to reach it — and the
 * first row is always "Running tights", which is closet order (rule 02).
 */
function pieceRows(): Element[] {
  return [...document.querySelectorAll("[data-part='piece-row']")];
}

async function nameFirst(user: ReturnType<typeof userEvent.setup>) {
  const [first] = screen.getAllByRole("button", { name: "Name it" });
  // R61·334.2: a chip, never picked, since pressing it opens the row.
  expect(first).toHaveClass("target", "shrink-0", ...CHIP.split(" "));
  expect(first).not.toHaveAttribute("aria-pressed");
  await user.click(first ?? counter());
}

describe("NamePieces", () => {
  it("makes the argument, in design's words", () => {
    renderScreen();

    expect(
      screen.getByText(/A category can’t remember — a product can\./),
    ).toBeVisible();
  });

  it("offers rows, never picks them", () => {
    // Design rule 01, the same doctrine as §AA: rank, never filter. A
    // screen that showed three would be claiming to know a stranger.
    renderScreen();

    expect(screen.getAllByRole("button", { name: "Name it" })).toHaveLength(5);
    expect(
      screen.getByRole("button", { name: "Everything else, 1 more" }),
    ).toBeVisible();
  });

  it("never gates: it brings no Next or Skip of its own, the step's are live", () => {
    // Rule 04 — a fraction, not a quota. P2.5's one Skip/Next (394) is
    // the step's, outside this list (`PasteFirst`).
    renderScreen();
    expect(counter().textContent).toBe("0 of 6 named");
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip for now" })).toBeNull();
  });

  it("expands in place rather than navigating", async () => {
    // Rule 03: it reuses F's resolver, it is not F, and it does not leave
    // the screen — the other rows stay where they were.
    const user = userEvent.setup();
    renderScreen();

    await nameFirst(user);

    expect(screen.getByLabelText("Brand")).toBeVisible();
    expect(screen.getByLabelText("Model")).toBeVisible();
    expect(screen.getByText("Brand alone is enough.")).toBeVisible();
    // Heard with Model, before Save, not after it (#1638 A59).
    expect(screen.getByLabelText("Model")).toHaveAccessibleDescription(
      "Brand alone is enough.",
    );
    expect(screen.getByLabelText("Brand")).not.toHaveAccessibleDescription(
      /alone/u,
    );
    // Still a list of six offers, one of which is open.
    expect(
      screen.getByText("Merino base layer", { ignore: ".sr-only" }),
    ).toBeVisible();
  });

  it("asks for no link and no photo", async () => {
    // Design rule 05, and Q3: a field that swallows a URL and shows
    // nothing would be a promise the build cannot keep — lane 107 does not
    // exist. A photo says nothing about *which* product this is.
    const user = userEvent.setup();
    renderScreen();

    await nameFirst(user);

    expect(screen.queryByLabelText(/link|url/i)).toBeNull();
    expect(screen.queryByLabelText(/photo/i)).toBeNull();
  });

  it("names a piece and counts it", async () => {
    const user = userEvent.setup();
    const { nameGarment } = renderScreen();

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.type(screen.getByLabelText("Model"), "Intraknit 200");
    // R55·229: Save is the row's hairline pill, beside its note.
    expect(screen.getByRole("button", { name: "Save" })).toHaveClass(
      "rounded-pill",
      "border-hairline",
      "bg-transparent",
    );
    expect(screen.getByRole("button", { name: "Save" })).not.toHaveClass(
      "bg-ink",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(nameGarment).toHaveBeenCalledWith({
      data: {
        itemId: "running-tights",
        shown: { brand: NOTHING, name: "Running tights" },
        brand: "Smartwool",
        model: "Intraknit 200",
      },
    });
    await waitFor(() => {
      // Exact, not `toHaveTextContent`: that substring-matches, so a
      // counter that went *down* to "-1 of 6 named" would still contain
      // "1 of 6 named" and pass while counting backwards.
      expect(counter().textContent).toBe("1 of 6 named");
    });
    expect(screen.getByText("Smartwool Intraknit 200")).toBeVisible();
    expect(screen.getByText("Top · Matched")).toBeVisible();
  });

  it("sends no model when only a brand was given", async () => {
    // Rule 04: brand alone is a true answer, and an empty model is not a
    // product name.
    const user = userEvent.setup();
    const { nameGarment } = renderScreen({
      result: {
        label: "Running tights",
        subtitle: ["Smartwool", "No model"],
        isNamed: false,
        shown: { brand: "Smartwool", name: "Running tights" },
      },
    });

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(nameGarment).toHaveBeenCalledWith({
      data: {
        itemId: "running-tights",
        // What the page showed, so a late copy after a rename is refused
        // (#1407).
        shown: { brand: NOTHING, name: "Running tights" },
        brand: "Smartwool",
      },
    });
  });

  it("keeps a brand-only row on offer, and out of the count", async () => {
    // The other half of rule 04. It has told us something true and is not
    // finished — counting it would inflate the fraction against the
    // runner's own sense of what they have done.
    const user = userEvent.setup();
    renderScreen({
      result: {
        label: "Running tights",
        subtitle: ["Smartwool", "No model"],
        isNamed: false,
        shown: { brand: "Smartwool", name: "Running tights" },
      },
    });

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByText("Smartwool · No model")).toBeVisible();
    });
    expect(counter().textContent).toBe("0 of 6 named");
    expect(screen.getAllByRole("button", { name: "Name it" })).toHaveLength(5);
  });

  it("holds a brand-only row's next naming to what the page shows now (#1407)", async () => {
    // The first naming gave it a brand, so the row it shows is no longer
    // the tap list's: a second naming held to the old name would be
    // refused as out of date.
    const user = userEvent.setup();
    const { nameGarment } = renderScreen({
      result: {
        label: "Running tights",
        subtitle: ["Smartwool", "No model"],
        isNamed: false,
        shown: { brand: "Smartwool", name: "Running tights" },
      },
    });
    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText("Smartwool · No model")).toBeVisible();
    });

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.type(screen.getByLabelText("Model"), "Intraknit 200");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(nameGarment).toHaveBeenCalledTimes(2);
    });
    expect(nameGarment).toHaveBeenLastCalledWith({
      data: {
        itemId: "running-tights",
        shown: { brand: "Smartwool", name: "Running tights" },
        brand: "Smartwool",
        model: "Intraknit 200",
      },
    });
  });

  it("reads the page again when a naming is refused as out of date (#1407)", async () => {
    // The page showed a name the piece no longer has: Try again would be
    // refused the same way until the page holds what the piece reads now.
    const user = userEvent.setup();
    const onStale = vi.fn();
    renderScreen({ failure: changedSinceLoaded(), onStale });

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        screen.getByText("This changed since the page loaded.", {
          exact: true,
        }),
      ).toBeVisible();
    });
    expect(onStale).toHaveBeenCalledOnce();
  });

  it("leaves the page as it is when a naming fails for another reason", async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    renderScreen({ failure: new TypeError("Failed to fetch"), onStale });

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    });
    expect(onStale).not.toHaveBeenCalled();
  });

  it("edges the open row in 2px ink, the rest in hairline, and sets the note beside Save (AC2a, R55·229)", async () => {
    const user = userEvent.setup();
    renderScreen();
    for (const row of pieceRows()) {
      expect(row).toHaveClass("border", "border-hairline");
    }

    await nameFirst(user);

    const [open, ...rest] = pieceRows();
    expect(open).toHaveClass("border-2", "border-ink");
    expect(open).not.toHaveClass("border-hairline");
    for (const row of rest) expect(row).toHaveClass("border-hairline");
    const save = screen.getByRole("button", { name: "Save" });
    const note = screen.getByText("Brand alone is enough.");
    expect(save.parentElement).toBe(note.parentElement);
    expect(save.nextElementSibling).toBe(note);
    expect(save.parentElement).toHaveClass("flex", "items-center");
    expect(note).toHaveClass("text-small", "text-quiet");
    // R58·295: AC2a at every width, so the pill hugs on a phone too.
    expect(save).toHaveClass("w-fit", "rounded-pill", "border-hairline");
    expect(save).not.toHaveClass("w-full");
  });

  it("puts the empty save's message in the note's place, never both (R55·229)", async () => {
    const user = userEvent.setup();
    renderScreen();
    await nameFirst(user);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Which brand? That alone is enough."),
    ).toBeVisible();
    expect(screen.queryByText("Brand alone is enough.")).toBeNull();
    // Gone with the note: Model points at nothing that is not there.
    expect(screen.getByLabelText("Model")).not.toHaveAttribute(
      "aria-describedby",
    );
  });

  it("edges a named row in teal, its MATCHED line teal too (AC3a, R55·229)", async () => {
    const user = userEvent.setup();
    renderScreen();
    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // The dot is drawn, the comma said (#1639 A10).
    const drawn = await screen.findByText("Top · Matched");
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    const subtitle = drawn.parentElement;
    expect(saidText(subtitle)).toBe("Top, Matched");
    expect(subtitle).toHaveClass("text-dialed-text");
    expect(subtitle).not.toHaveClass("text-muted");
    const row = subtitle?.closest("[data-part='piece-row']");
    expect(row).toHaveClass("border", "border-teal");
    expect(row).not.toHaveClass("border-ink", "border-hairline");
  });

  it("keeps a brand-only row's edge and line quiet: it is not finished", async () => {
    const user = userEvent.setup();
    renderScreen({
      result: {
        label: "Running tights",
        subtitle: ["Smartwool", "No model"],
        isNamed: false,
        shown: { brand: "Smartwool", name: "Running tights" },
      },
    });
    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const drawn = await screen.findByText("Smartwool · No model");
    const subtitle = drawn.parentElement;
    expect(saidText(subtitle)).toBe("Smartwool, No model");
    expect(subtitle).toHaveClass("text-muted");
    expect(subtitle?.closest("[data-part='piece-row']")).toHaveClass(
      "border-hairline",
    );
  });

  it("asks the schema's question when the brand is blank", async () => {
    // Error copy lives in the schema, and this one has to agree with the
    // caption above it rather than demanding both fields.
    const user = userEvent.setup();
    const { nameGarment } = renderScreen();

    await nameFirst(user);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(nameGarment).not.toHaveBeenCalled();
    expect(
      screen.getByText("Which brand? That alone is enough."),
    ).toBeVisible();
  });

  it("suggests brands as they are typed, and models from that brand, as chips under each field (R55·229)", async () => {
    const user = userEvent.setup();
    const { onBrandInput } = renderScreen();

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smart");

    expect(onBrandInput).toHaveBeenLastCalledWith("Smart");
    // Chips, not a `<datalist>`: no browser ▼ in the field (F-04).
    expect(document.querySelector("datalist")).toBeNull();
    expect(screen.getByLabelText("Brand")).not.toHaveAttribute("list");
    const [brands, models] = document.querySelectorAll(
      "[data-part='suggestions']",
    );
    // #1128: each row is a group a reader hears named, not chips that
    // appear with nothing said (owner, 2026-12-03).
    expect(screen.getByRole("group", { name: "Suggested brands" })).toBe(
      brands,
    );
    expect(screen.getByRole("group", { name: "Suggested models" })).toBe(
      models,
    );
    expect(
      [...(brands?.querySelectorAll("button") ?? [])].map(
        (chip) => chip.textContent,
      ),
    ).toEqual(["Smartwool", "Smartwater"]);
    expect(
      [...(models?.querySelectorAll("button") ?? [])].map(
        (chip) => chip.textContent,
      ),
    ).toEqual(["Intraknit 200", "Classic 150"]);
    const modelChips = models?.querySelectorAll("button") ?? [];
    for (const chip of modelChips) {
      expect(chip).toHaveAttribute("type", "button");
      // R61·334.2: a chip, 44 high with 16 a side, its words in MONO.xs.
      expect(chip).toHaveClass("target", ...CHIP.split(" "));
      expect(chip.firstElementChild).toHaveClass("font-mono", "uppercase");
      // Nothing typed matches a suggestion yet, so none is picked.
      expect(chip).toHaveAttribute("aria-pressed", "false");
    }
    // Each row of chips sits under its own field.
    expect(
      screen
        .getByLabelText("Model")
        .compareDocumentPosition(brands ?? document.body),
    ).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });

  it("fills the field from a chip, asks for that brand's models, and saves it", async () => {
    const user = userEvent.setup();
    const { onBrandInput, nameGarment } = renderScreen();
    await nameFirst(user);

    await user.click(screen.getByRole("button", { name: "Smartwool" }));
    expect(screen.getByLabelText("Brand")).toHaveValue("Smartwool");
    expect(onBrandInput).toHaveBeenLastCalledWith("Smartwool");
    // A chip is ink while the field holds its words, and only that one.
    expect(screen.getByRole("button", { name: "Smartwool" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Smartwater" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Classic 150" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(screen.getByRole("button", { name: "Classic 150" }));
    expect(screen.getByLabelText("Model")).toHaveValue("Classic 150");
    expect(screen.getByRole("button", { name: "Classic 150" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(nameGarment).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(nameGarment).toHaveBeenCalledWith({
      data: {
        itemId: "running-tights",
        shown: { brand: NOTHING, name: "Running tights" },
        brand: "Smartwool",
        model: "Classic 150",
      },
    });
  });

  it("clears the empty save's message when a brand chip is picked", async () => {
    const user = userEvent.setup();
    renderScreen();
    await nameFirst(user);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Which brand? That alone is enough.");

    await user.click(screen.getByRole("button", { name: "Smartwool" }));

    expect(screen.queryByText("Which brand? That alone is enough.")).toBeNull();
    expect(screen.getByText("Brand alone is enough.")).toBeVisible();
  });

  it("draws no chips where there are no suggestions", async () => {
    const user = userEvent.setup();
    renderScreen({ models: [] });
    await nameFirst(user);

    expect(document.querySelectorAll("[data-part='suggestions']")).toHaveLength(
      1,
    );
  });

  it("tells the runner nothing the build cannot back up", async () => {
    // Design's three payout lines need `products.type` (lane 107), an
    // owner count (no read exists) and O4's tagged runs. R-54. This is the
    // one screen whose entire job is to be believed, so it says what
    // happened and stops.
    const user = userEvent.setup();
    renderScreen();

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.type(screen.getByLabelText("Model"), "Intraknit 200");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByText("Smartwool Intraknit 200")).toBeVisible();
    });
    expect(screen.queryByText(/runners own this/i)).toBeNull();
    expect(screen.queryByText(/filter/i)).toBeNull();
    expect(screen.queryByText(/tagged runs/i)).toBeNull();
  });

  it("shows no disclosure when everything fits", () => {
    renderScreen({ items: SIX.slice(0, 3) });

    expect(
      screen.queryByRole("button", { name: /Everything else/ }),
    ).toBeNull();
  });

  it("reveals the rest behind the fold", async () => {
    const user = userEvent.setup();
    renderScreen();
    expect(screen.queryByText("Running socks")).toBeNull();

    await user.click(screen.getByRole("button", { name: /Everything else/ }));

    expect(
      screen.getByText("Running socks", { ignore: ".sr-only" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Fewer" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("announces the piece it named, from one live region", async () => {
    // One region on the screen, and it belongs to the row's own form —
    // §Forms & failure: "two live regions firing at once means one of them
    // is lost". It names the piece, because "1 named" does not tell
    // someone who cannot see the row *which* one.
    const user = userEvent.setup();
    renderScreen();
    expect(screen.queryByRole("status")).toBeNull();

    await nameFirst(user);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.type(screen.getByLabelText("Model"), "Intraknit 200");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(counter().textContent).toBe("1 of 6 named");
    });
  });

  it("says which piece was named, not just that one was", async () => {
    const user = userEvent.setup();
    renderScreen({
      result: {
        label: "Running tights",
        subtitle: ["Smartwool", "No model"],
        isNamed: false,
        shown: { brand: "Smartwool", name: "Running tights" },
      },
    });

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe(
        "Running tights named.",
      );
    });
  });

  it("takes a finished row off offer", async () => {
    // The other side of rule 04's brand-only case: a linked product is
    // done, so the offer goes away rather than inviting a second answer.
    const user = userEvent.setup();
    renderScreen();

    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");
    await user.type(screen.getByLabelText("Model"), "Intraknit 200");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // **Wait for the save to land, then count — not the other way round.**
    // While the form was open the count was already 4, so a `waitFor` on
    // the count succeeds on its first check and never sees the row come
    // back. That passed against a build where a named row kept its offer.
    await waitFor(() => {
      expect(screen.getByText("Smartwool Intraknit 200")).toBeVisible();
    });
    expect(screen.getAllByRole("button", { name: "Name it" })).toHaveLength(4);
  });

  it("names each offer by its visible words, and describes it by its piece", () => {
    // Heard alone, five buttons that all say "Name it" name nothing. D-187:
    // the name is the two visible words, and the row's own visible label
    // is the description, so the piece is not on screen twice.
    renderScreen();

    const offers = screen.getAllByRole("button", { name: "Name it" });
    expect(offers.filter((offer) => offer.hasAttribute("aria-label"))).toEqual(
      [],
    );
    expect(offers.map((offer) => offer.textContent)).toEqual(
      Array.from({ length: 5 }, () => "Name it"),
    );
    const labels = [
      "Running tights",
      "Merino base layer",
      "Beanie",
      "Running gloves",
      "Short sleeve tee",
    ];
    expect(offers).toHaveLength(labels.length);
    for (const [index, offer] of offers.entries()) {
      expect(offer).toHaveAccessibleDescription(labels[index] ?? "");
      // The description is the row's own visible label, not a copy of it.
      const row = offer.closest("[data-part='piece-row']");
      const label = within(
        row instanceof HTMLElement ? row : document.body,
      ).getByText(labels[index] ?? "");
      expect(label).toBeVisible();
      expect(offer).toHaveAttribute("aria-describedby", label.id);
    }
    for (const offer of offers) {
      expect(offer.querySelector(".sr-only")).toBeNull();
    }
  });

  it("hides the offer while its own form is open", async () => {
    // Only one row expands at a time, and the row being named does not
    // also offer to start naming itself.
    const user = userEvent.setup();
    renderScreen();

    await nameFirst(user);

    expect(screen.getAllByRole("button", { name: "Name it" })).toHaveLength(4);
  });

  it("never lets the browser submit the naming form itself", async () => {
    const user = userEvent.setup();
    renderScreen();
    await nameFirst(user);
    await user.type(screen.getByLabelText("Brand"), "Smartwool");

    let prevented: boolean | undefined;
    const watch = (event: Event) => {
      prevented = event.defaultPrevented;
    };
    document.addEventListener("submit", watch);
    try {
      await user.click(screen.getByRole("button", { name: "Save" }));
    } finally {
      document.removeEventListener("submit", watch);
    }

    expect(prevented).toBe(true);
  });
});

describe("NamePieces: a lapsed session (Au7, D-155)", () => {
  it("carries page to log-in", async () => {
    carriedSince();
    renderScreen();
    await nameFirst(userEvent.setup());

    expect(carriedSince()).toEqual(["page"]);
  });
});
