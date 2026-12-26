import { act, render, screen, waitFor } from "@testing-library/react";
import { drawnText, saidText } from "./spoken-text";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { GarmentForm } from "../../src/modules/closet/components/GarmentForm";
import type { GarmentFormProps } from "../../src/modules/closet/components/GarmentForm";
import { garmentCategoriesInOrder } from "../../src/lib/contracts/garment-fields";
import { estimateTempRange } from "../../src/lib/contracts/thermal";
import { formatWorksAt } from "../../src/lib/contracts/measures";
import { carriedSince } from "../ui/carry-spy";
import { keepAsPicked } from "../photo-steps";

/**
 * Screen F, driven.
 *
 * The form's whole subject is which fields a category admits, and that is
 * derived from `garmentSchema` rather than restated — so the assertion
 * worth making is that the rendered form and the schema agree, for every
 * category, rather than that one arrangement produces some markup.
 *
 * **What `save` receives is a parsed `Garment`, not the form's state.**
 * That is the R-17 change: the form runs `garmentFormSchema`, which
 * reshapes and validates before anything is called, so a blank text field
 * arrives absent rather than as `""` and an invalid one never arrives at
 * all. Before this the route did the parse, inside a `void`-ed handler,
 * and an invalid garment threw into an unhandled rejection — the button
 * silently did nothing.
 */

type SaveMock = ReturnType<typeof vi.fn<GarmentFormProps["save"]>>;

/**
A `<select>` by its label, narrowed rather than cast — the options are the
subject of two tests and `HTMLElement` does not have them.
*/
function selectFor(label: string): HTMLSelectElement {
  const element = screen.getByLabelText(label);
  if (!(element instanceof HTMLSelectElement)) {
    throw new TypeError(`${label} is not a select`);
  }
  return element;
}

function formProps(
  overrides: Partial<GarmentFormProps>,
  save: SaveMock,
): GarmentFormProps {
  return {
    heading: "Add a garment",
    tempUnit: "c",
    save,
    // navigation is the route's, not the form's
    onSaved: () => Promise.resolve(),
    submitLabel: "Save",
    pendingLabel: "Saving",
    successMessage: "Saved.",
    photo: {
      upload: () => Promise.resolve({ ok: true }),
      remove: () => Promise.resolve(),
      renderStep: keepAsPicked,
    },
    ...overrides,
  };
}

function renderForm(overrides: Partial<GarmentFormProps> = {}) {
  const save: SaveMock = vi.fn(() => Promise.resolve({ id: "01ITEM" }));
  const props = formProps(overrides, save);
  const view = render(<GarmentForm {...props} />);
  return {
    save: (overrides.save ?? save) as SaveMock,
    rerender: (next: Partial<GarmentFormProps>) => {
      view.rerender(<GarmentForm {...props} {...next} />);
    },
  };
}

async function saved(save: SaveMock) {
  await waitFor(() => {
    expect(save).toHaveBeenCalled();
  });
  return save.mock.calls[0]?.[0] as Record<string, unknown>;
}

/**
Every value a `<select>` offers, in order.
*/
function optionValues(label: string): string[] {
  return [...selectFor(label).options].map((option) => option.value);
}

function optionLabels(label: string): (string | null)[] {
  return [...selectFor(label).options].map((option) => option.textContent);
}

/**
The `name` attribute a control carries — the string `useFormSubmit` focuses
and marks by.
*/
function named(label: string | RegExp): string | null {
  return screen.getByLabelText(label).getAttribute("name");
}

function brandOptions(): string[] {
  const list = document.querySelector("#garment-brand-options");
  return [...(list?.querySelectorAll("option") ?? [])].map(
    (option) => option.value,
  );
}

describe("GarmentForm: what it is leads", () => {
  it("asks Category and Type first, then Brand and Name (round 35 #52b)", () => {
    // The type picks the glyph and the defaults, so it comes before the
    // identity, at every width.
    renderForm();
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        "form [name='category'], form [name='type'], form [name='brand'], form [name='name']",
      ),
    ].map((control) => control.getAttribute("name"));
    // Tops have several types, so the chips are there: each chip is a
    // `type` radio, and the order is what matters.
    expect(
      controls.filter((name, index) => name !== controls[index - 1]),
    ).toStrictEqual(["category", "type", "brand", "name"]);
  });

  it("titles the page in sentence case at TYPE.title (Round 55 · 190)", () => {
    renderForm();
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent(/^Add a garment$/);
    expect(heading).toHaveClass("font-display", "text-title");
    expect(heading).not.toHaveClass("uppercase");
  });

  it("rules What is it? as the next group is ruled (Round 55 · 190)", () => {
    renderForm();
    const legend = screen.getByText("What is it?");
    expect(legend.tagName).toBe("LEGEND");
    expect(legend).toHaveClass("mb-3", "font-display", "text-heading");
    const group = legend.closest("[data-part='what-is-it']");
    expect(group).toHaveClass("border-t", "border-hairline", "pt-6");
  });

  it("saves with a category and a name alone — never blocked on a brand", async () => {
    // D-27: a generic entry is one submit away.
    const user = userEvent.setup();
    const { save } = renderForm();

    await user.type(screen.getByLabelText(/Model \/ name/), "Long sleeve top");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const garment = await saved(save);
    expect(save).toHaveBeenCalledTimes(1);
    expect(garment).toMatchObject({
      name: "Long sleeve top",
      category: "top",
    });
    // Absent, not empty: `garmentBase` is a strictObject over optionals,
    // so `""` would be a value the contract has to carry rather than a
    // brand nobody typed.
    expect(garment.brand).toBeUndefined();
  });

  it("offers every category, in the contract's order, with its label", () => {
    renderForm();

    const options = [...selectFor("Category").options];

    expect(options.map((option) => option.value)).toStrictEqual([
      ...garmentCategoriesInOrder,
    ]);
    // And the labels a person actually reads. A missing one renders as a
    // blank row in the picker, which no value assertion would catch.
    expect(options.map((option) => option.textContent)).toStrictEqual([
      "Top",
      "Bottom",
      "Headwear",
      "Neckwear",
      "Gloves",
      "Socks",
      "Shoes",
      "Accessory",
    ]);
  });

  it("starts every field empty, so nothing is a value the user did not choose", () => {
    // The blank start matters: a pre-selected weight is an invention that
    // reaches the database looking like an answer.
    renderForm();

    expect(screen.getByLabelText(/Brand/)).toHaveValue("");
    expect(screen.getByLabelText(/Model \/ name/)).toHaveValue("");
    expect(screen.getByLabelText("Size")).toHaveValue("");
    expect(screen.getByLabelText("Colorway")).toHaveValue("");
    expect(screen.getByLabelText("Layer")).toHaveValue("");
    expect(screen.getByLabelText("Weight")).toHaveValue("");
    expect(screen.getByLabelText("Fabric")).toHaveValue("");
    expect(screen.getByLabelText("Wind resistant")).not.toBeChecked();
    expect(screen.getByLabelText("Water resistant")).not.toBeChecked();
  });

  it("submits those blanks as absences, not as empty strings", async () => {
    // The rendered `<select>` cannot tell us this on its own: a value that
    // matches no option shows as the first option regardless, so an
    // initial value of nonsense looks identical to an initial value of "".
    // What the caller receives is the thing that matters — and after R-17
    // that is the parsed garment, where "not answered" is absence.
    const user = userEvent.setup();
    const { save } = renderForm();

    await user.type(screen.getByLabelText(/Model \/ name/), "Tee");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // A top admits all five attributes; the three enums went unanswered
    // and the two booleans have a real answer, which is `false`.
    // `toEqual`, not `toStrictEqual`: zod keeps an optional key whose value
    // resolved to `undefined`, and "absent" versus "present and undefined"
    // is not a distinction this form is making.
    expect(await saved(save)).toEqual({
      name: "Tee",
      category: "top",
      windResistant: false,
      waterResistant: false,
    });
  });

  it("records the plain text fields a user types", async () => {
    const user = userEvent.setup();
    const { save } = renderForm();

    await user.type(screen.getByLabelText(/Model \/ name/), "Harrier");
    await user.type(screen.getByLabelText("Size"), "M");
    await user.type(screen.getByLabelText("Colorway"), "Navy");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await saved(save)).toMatchObject({
      name: "Harrier",
      size: "M",
      color: "Navy",
    });
  });

  it("submits through its own handler, never the browser's", async () => {
    const user = userEvent.setup();
    const { save } = renderForm();
    await user.type(screen.getByLabelText(/Model \/ name/), "Tee");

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

    await saved(save);
    expect(prevented).toBe(true);
  });

  it("starts from the values it is given, and keeps the rest empty", () => {
    renderForm({
      initial: { brand: "Tracksmith", name: "Harrier", category: "shoes" },
      submitLabel: "Save changes",
    });

    expect(screen.getByLabelText(/Brand/)).toHaveValue("Tracksmith");
    expect(screen.getByLabelText(/Model \/ name/)).toHaveValue("Harrier");
    expect(screen.getByLabelText("Category")).toHaveValue("shoes");
    expect(screen.getByLabelText("Size")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeVisible();
  });
});

describe("GarmentForm: the failure path R-17 was about", () => {
  it("gives every control its own field name", () => {
    // Not decoration: `useFormSubmit` focuses a failed field by
    // `[name="…"]`, and reads `aria-invalid`/`aria-describedby` out of a
    // map keyed by the same string. A control wired to the wrong name — or
    // to none — still renders, still submits, and silently stops being
    // markable or focusable when its own value is the one at fault.
    renderForm();

    expect(named(/Brand/)).toBe("brand");
    expect(named("Category")).toBe("category");
    expect(named("Layer")).toBe("layer");
    expect(named("Weight")).toBe("weight");
    expect(named("Fabric")).toBe("fabric");
    expect(named("Wind resistant")).toBe("windResistant");
    expect(named("Water resistant")).toBe("waterResistant");
    expect(named("Size")).toBe("size");
    expect(named("Colorway")).toBe("color");
  });

  it("marks a field and says why, instead of doing nothing", async () => {
    // The bug R-17 replaced: the parse used to throw into a `void`-ed
    // handler — no message, no mark, a button that did nothing at all.
    const user = userEvent.setup();
    const { save } = renderForm();

    await user.type(screen.getByLabelText(/Model \/ name/), "x".repeat(81));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(save).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Model \/ name/)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("announces one field failure in the words the contract fixes", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText(/Model \/ name/), "x".repeat(81));
    await user.click(screen.getByRole("button", { name: "Save" }));

    // One sentence, on every outcome, into the one live region.
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Nothing saved. One field needs a fix.",
    );
  });

  it("summarises once two fields fail at once", async () => {
    // By count, per the contract: 1 is a field message, 2+ is a summary
    // block as well.
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText(/Model \/ name/), "Harrier");
    await user.type(screen.getByLabelText(/Brand/), "b".repeat(61));
    await user.type(screen.getByLabelText("Size"), "s".repeat(21));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Nothing saved. 2 fields need a fix.",
    );
    // Each row focuses its field, and is a button — a form is not a
    // document.
    expect(screen.getByRole("button", { name: /Brand/ })).toBeVisible();
  });

  it("marks the button and no field when the save itself fails", async () => {
    // The distinction the contract exists to draw: nothing was saved and
    // the fix is *not* inside the form, so no field is marked.
    const user = userEvent.setup();
    const save: SaveMock = vi.fn(() => Promise.reject(new Error("network")));
    renderForm({ save });

    await user.type(screen.getByLabelText(/Model \/ name/), "Harrier");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // The band's own sentence, not "Nothing saved" — that phrase is in the
    // live region too, so matching it finds both.
    expect(
      await screen.findByText("We had a problem on our end. Nothing changed."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.getByLabelText(/Model \/ name/)).not.toHaveAttribute(
      "aria-invalid",
    );
    // The values are never cleared on a form failure.
    expect(screen.getByLabelText(/Model \/ name/)).toHaveValue("Harrier");
  });

  it("announces the success sentence too", async () => {
    const user = userEvent.setup();
    renderForm({ successMessage: "Added to your closet." });

    await user.type(screen.getByLabelText(/Model \/ name/), "Harrier");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Added to your closet.",
    );
  });
});

describe("GarmentForm: the brand suggestions", () => {
  type Search = NonNullable<GarmentFormProps["searchBrands"]>;

  it("asks the lookup for what is typed, and offers the brands it answers (#2280)", async () => {
    const user = userEvent.setup();
    const searchBrands = vi.fn<Search>(() =>
      Promise.resolve([{ name: "Tracksmith" }, { name: "Trail Butter" }]),
    );
    renderForm({ searchBrands });
    expect(brandOptions()).toStrictEqual([]);

    await user.type(screen.getByLabelText(/Brand/), "Tra");

    expect(searchBrands).toHaveBeenLastCalledWith({ data: { prefix: "Tra" } });
    await waitFor(() => {
      expect(brandOptions()).toStrictEqual(["Tracksmith", "Trail Butter"]);
    });
  });

  it("keeps the answer to what is typed now when an earlier one lands after it (#2280)", async () => {
    const user = userEvent.setup();
    type Brands = Awaited<ReturnType<Search>>;
    const answers = new Map<string, (brands: Brands) => void>();
    const searchBrands = vi.fn<Search>(
      ({ data }) =>
        new Promise((resolve) => {
          answers.set(data.prefix, resolve);
        }),
    );
    renderForm({ searchBrands });
    await user.type(screen.getByLabelText(/Brand/), "Ni");

    act(() => {
      answers.get("Ni")?.([{ name: "Nike" }]);
    });
    await waitFor(() => {
      expect(brandOptions()).toStrictEqual(["Nike"]);
    });
    act(() => {
      answers.get("N")?.([{ name: "Nike" }, { name: "New Balance" }]);
    });
    // A turn for the late answer to land in, were it kept.
    await act(async () => {
      await Promise.resolve();
    });

    expect(brandOptions()).toStrictEqual(["Nike"]);
  });

  it("leaves the suggestions as they are when a lookup fails (#2280)", async () => {
    const user = userEvent.setup();
    const searchBrands = vi
      .fn<Search>()
      .mockResolvedValueOnce([{ name: "Nike" }])
      .mockRejectedValueOnce(new Error("offline"));
    renderForm({ searchBrands });

    await user.type(screen.getByLabelText(/Brand/), "N");
    await waitFor(() => {
      expect(brandOptions()).toStrictEqual(["Nike"]);
    });
    await user.type(screen.getByLabelText(/Brand/), "i");
    await waitFor(() => {
      expect(searchBrands).toHaveBeenCalledTimes(2);
    });

    expect(brandOptions()).toStrictEqual(["Nike"]);
    expect(screen.getByLabelText(/Brand/)).toHaveValue("Ni");
  });

  it("takes a brand happily with nobody listening", async () => {
    // `search?.()`: the lookup is optional. Without the optional call this
    // throws on the first keystroke.
    const user = userEvent.setup();
    // An exception thrown inside an event handler surfaces as an uncaught
    // error rather than failing the assertion that follows it, so it has
    // to be listened for. Without the optional call this throws on every
    // keystroke and the form still looks like it works.
    const raised: string[] = [];
    const watch = (event: ErrorEvent) => {
      raised.push(event.message);
    };
    globalThis.addEventListener("error", watch);
    let save: ReturnType<typeof renderForm>["save"];
    try {
      save = renderForm().save;
      await user.type(screen.getByLabelText(/Brand/), "Nike");
      await user.type(screen.getByLabelText(/Model \/ name/), "Pegasus");
      await user.click(screen.getByRole("button", { name: "Save" }));
    } finally {
      globalThis.removeEventListener("error", watch);
    }

    expect(raised).toStrictEqual([]);
    expect(await saved(save)).toMatchObject({ brand: "Nike" });
  });

  it("still records the brand it was given while suggesting", async () => {
    // Both halves of the change handler: the field updates *and* the
    // caller hears about it. Dropping either leaves the other looking fine.
    const user = userEvent.setup();
    const { save } = renderForm({ searchBrands: () => Promise.resolve([]) });

    await user.type(screen.getByLabelText(/Brand/), "Nike");
    await user.type(screen.getByLabelText(/Model \/ name/), "Pegasus");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await saved(save)).toMatchObject({ brand: "Nike" });
  });
});

describe("GarmentForm: the attributes a category admits", () => {
  const ATTRIBUTE_LABELS = [
    "Layer",
    "Weight",
    "Fabric",
    "Wind resistant",
    "Water resistant",
  ] as const;

  it.each([
    ["top", ["Layer", "Weight", "Fabric", "Wind resistant", "Water resistant"]],
    ["socks", ["Weight", "Fabric"]],
    ["shoes", ["Water resistant"]],
    ["accessory", []],
  ] as const)(
    "shows exactly the right fields for %s",
    async (category, expected) => {
      // Derived from `garmentSchema`, not restated: a category that gains an
      // attribute in the schema gains the field here, and this is what says
      // so.
      const user = userEvent.setup();
      renderForm();

      await user.selectOptions(screen.getByLabelText("Category"), category);

      const shown = ATTRIBUTE_LABELS.filter(
        (label) => screen.queryByLabelText(label) !== null,
      );
      expect(shown).toStrictEqual(expected);
    },
  );

  it("records the attribute a user picks", async () => {
    const user = userEvent.setup();
    const { save } = renderForm();

    await user.type(screen.getByLabelText(/Model \/ name/), "Houdini");
    await user.selectOptions(screen.getByLabelText("Layer"), "outer");
    await user.selectOptions(screen.getByLabelText("Weight"), "light");
    await user.selectOptions(screen.getByLabelText("Fabric"), "synthetic");
    await user.click(screen.getByLabelText("Wind resistant"));
    await user.click(screen.getByLabelText("Water resistant"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await saved(save)).toMatchObject({
      layer: "outer",
      weight: "light",
      fabric: "synthetic",
      windResistant: true,
      waterResistant: true,
    });
  });

  it("offers every enum value the schema holds, and no other", () => {
    // The options are read from `layerSchema.options` and friends rather
    // than written out, so a value added to the contract appears here
    // without anyone editing the form. This is what says so.
    renderForm();

    expect(optionValues("Layer")).toStrictEqual(["", "base", "mid", "outer"]);
    expect(optionValues("Weight")).toStrictEqual(["", "light", "mid", "heavy"]);
    expect(optionValues("Fabric")).toStrictEqual([
      "",
      "synthetic",
      "merino",
      "cotton",
      "blend",
      "down",
    ]);
  });

  it("labels every one of them, so no row in the picker is blank", () => {
    // The values are derived from the schema; the display names are not,
    // and cannot be — "synthetic" is a contract value, "Synthetic" is
    // English. A missing one renders as an empty row that still selects a
    // real value, which no value assertion would catch. The leading "Not
    // set" is the "not saying" option, which is a real answer here.
    renderForm();

    expect(optionLabels("Layer")).toStrictEqual([
      "Not set",
      "Base",
      "Mid",
      "Outer",
    ]);
    expect(optionLabels("Weight")).toStrictEqual([
      "Not set",
      "Light",
      "Mid",
      "Heavy",
    ]);
    expect(optionLabels("Fabric")).toStrictEqual([
      "Not set",
      "Synthetic",
      "Merino",
      "Cotton",
      "Blend",
      "Down",
    ]);
  });

  it("offers an em-dash for 'not saying', and reads it back as absent", async () => {
    // The blank option is a real answer — most garments do not know their
    // own fabric, and forcing a pick would put an invention in the data.
    const user = userEvent.setup();
    const { save } = renderForm({ initial: { fabric: "merino" } });

    await user.type(screen.getByLabelText(/Model \/ name/), "Tee");
    await user.selectOptions(screen.getByLabelText("Fabric"), "");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await saved(save)).not.toHaveProperty("fabric");
  });
});

describe("GarmentForm: the estimate", () => {
  it("appears once the answers can support one, and follows them", async () => {
    const user = userEvent.setup();
    renderForm();

    expect(screen.queryByText(/Estimated/)).toBeNull();

    await user.selectOptions(screen.getByLabelText("Layer"), "base");
    await user.selectOptions(screen.getByLabelText("Weight"), "light");

    const estimate = await screen.findByText(/Estimated/);
    const first = estimate.textContent;
    expect(drawnText(estimate)).toContain("°");
    expect(drawnText(estimate).startsWith("Estimated [")).toBe(true);
    expect(drawnText(estimate).endsWith("]")).toBe(true);

    // A heavier garment is a different estimate, not a stale one.
    await user.selectOptions(screen.getByLabelText("Weight"), "heavy");
    await waitFor(() => {
      expect(screen.getByText(/Estimated/).textContent).not.toBe(first);
    });
  });

  // R-94: the estimate used to print Celsius to everyone.
  it("gives the estimate in the runner's unit", async () => {
    const user = userEvent.setup();
    renderForm({ tempUnit: "f" });
    await user.selectOptions(screen.getByLabelText("Layer"), "base");
    await user.selectOptions(screen.getByLabelText("Weight"), "light");

    const range = estimateTempRange({
      category: "top",
      layer: "base",
      weight: "light",
    });
    if (range === undefined) throw new Error("no estimate for a light base");
    const estimated = await screen.findByText(/Estimated/);
    expect(drawnText(estimated)).toBe(
      `Estimated [${formatWorksAt(range, "f") ?? ""}]`,
    );
    // Round 53 · 162.3: a light base layer has no high end, so it is
    // said "and up" rather than "55 degrees plus". #1128: and says what
    // is estimated, in C's name for the range (owner, 2026-12-03).
    expect(saidText(estimated)).toBe("Estimated works at, 55 degrees and up");
    expect(formatWorksAt(range, "f")).not.toBe(formatWorksAt(range, "c"));
  });

  it("treats an unanswered layer or weight as unanswered, not as a value", async () => {
    // `=== "" ? undefined : …` — the blank option means "not saying", and
    // passing the empty string through to the estimator would be passing
    // it a value it has no rule for.
    const user = userEvent.setup();
    renderForm({ initial: { weight: "heavy" } });

    const weightOnly = screen.getByText(/Estimated/).textContent;

    // "outer" is the layer the estimator actually branches on.
    await user.selectOptions(screen.getByLabelText("Layer"), "outer");
    await waitFor(() => {
      expect(screen.getByText(/Estimated/).textContent).not.toBe(weightOnly);
    });

    // And back to unanswered: the estimate returns to what it was, rather
    // than treating "" as a third kind of layer.
    await user.selectOptions(screen.getByLabelText("Layer"), "");
    await waitFor(() => {
      expect(screen.getByText(/Estimated/).textContent).toBe(weightOnly);
    });
  });

  it("takes wind resistance into account", async () => {
    const user = userEvent.setup();
    renderForm({ initial: { layer: "outer", weight: "mid" } });

    const before = screen.getByText(/Estimated/).textContent;
    await user.click(screen.getByLabelText("Wind resistant"));

    await waitFor(() => {
      expect(screen.getByText(/Estimated/).textContent).not.toBe(before);
    });
  });
});

describe("GarmentForm: no product link for v1 (round 22, item 17)", () => {
  it("draws round 43's link field after the model, with its hint and placeholder", () => {
    renderForm();

    // The dot drawn, a comma said (#1639's glyph sweep).
    const link = screen.getByRole("textbox", {
      name: "Product link, optional",
    });
    const label = document.querySelector(`label[for='${CSS.escape(link.id)}']`);
    expect(drawnText(label)).toContain("Product link · optional");
    expect(link).toHaveAttribute("type", "url");
    expect(link).toHaveAttribute("placeholder", "brand.com/product…");
    expect(
      screen.getByText(
        "We'll read the shop's page for what it's made of. Needs a brand and model.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Model \/ name/).compareDocumentPosition(link) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // AC2b's old promise stays gone: F never waits on enrichment.
    expect(screen.queryByText(/Enrichment pending/)).toBeNull();
  });

  it("saves a link typed without a scheme as https", async () => {
    const user = userEvent.setup();
    const { save } = renderForm({ initial: { name: "AFO Middle Short" } });

    await user.type(
      screen.getByLabelText(/Product link · optional/),
      "janji.com/afo",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await saved(save)).toMatchObject({
      productUrl: "https://janji.com/afo",
    });
  });

  it("checks the link when the runner leaves it, never while typing", async () => {
    const user = userEvent.setup();
    renderForm();
    const link = screen.getByLabelText(/Product link · optional/);

    await user.type(link, ["ftp:", "//janji.com/afo"].join(""));
    expect(
      screen.queryByText("Use a link that starts with https://."),
    ).toBeNull();

    await user.tab();
    expect(
      screen.getByText("Use a link that starts with https://."),
    ).toBeInTheDocument();
    expect(link).toHaveAttribute("aria-invalid", "true");

    // Typing clears it, as every field's message does.
    await user.type(link, "x");
    expect(
      screen.queryByText("Use a link that starts with https://."),
    ).toBeNull();
  });

  it("takes an explicit http:// link on leaving the box (D-166)", async () => {
    const user = userEvent.setup();
    renderForm();
    const link = screen.getByLabelText(/Product link · optional/);

    await user.type(link, ["http:", "//janji.com/afo"].join(""));
    await user.tab();

    expect(link).not.toHaveAttribute("aria-invalid");
    expect(
      screen.queryByText("Use a link that starts with https://."),
    ).toBeNull();
  });

  it("says a non-link is not a link, and a good one or an empty box says nothing", async () => {
    const user = userEvent.setup();
    renderForm();
    const link = screen.getByLabelText(/Product link · optional/);
    const notALink = "That isn't a link. Paste the address of the shop's page.";

    await user.type(link, "not a link");
    await user.tab();
    expect(screen.getByText(notALink)).toBeInTheDocument();

    await user.clear(link);
    await user.type(link, "janji.com/afo");
    await user.tab();
    expect(screen.queryByText(notALink)).toBeNull();

    // An empty box is no link: leaving it checks nothing, rather than
    // asking the check about a link that isn't there.
    const thrown: unknown[] = [];
    const onError = (event: ErrorEvent): void => {
      thrown.push(event.error);
    };
    globalThis.addEventListener("error", onError);
    await user.clear(link);
    await user.tab();
    globalThis.removeEventListener("error", onError);
    expect(link).not.toHaveAttribute("aria-invalid");
    expect(thrown).toStrictEqual([]);
  });

  it("puts a denied link's refusal on the link field and keeps every other value", async () => {
    const user = userEvent.setup();
    const denied = "That link isn't allowed here. Remove it to save the rest.";
    // The server's refusal, as it arrives: an error carrying a field issue.
    const save = vi.fn<GarmentFormProps["save"]>(() =>
      Promise.reject(
        Object.assign(new Error(denied), {
          issues: [{ path: ["productUrl"], message: denied }],
        }),
      ),
    );
    renderForm({ save, initial: { name: "AFO Middle Short", brand: "Janji" } });

    await user.type(
      screen.getByLabelText(/Product link · optional/),
      "https://shop.example/afo",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(denied)).toBeInTheDocument();
    expect(screen.queryByText(/We had a problem on our end/)).toBeNull();
    expect(screen.getByLabelText(/Model \/ name/)).toHaveValue(
      "AFO Middle Short",
    );
    expect(screen.getByLabelText(/Product link · optional/)).toHaveValue(
      "https://shop.example/afo",
    );
  });

  it("removes a stored link when the box is cleared", async () => {
    const user = userEvent.setup();
    const { save } = renderForm({
      initial: { name: "Harrier", productUrl: "https://example.com/harrier" },
    });

    await user.clear(screen.getByLabelText(/Product link · optional/));
    await user.click(screen.getByRole("button", { name: "Save" }));

    const sent = await saved(save);
    expect(sent.productUrl).toBeUndefined();
  });

  it("opens Edit on a since-denied link's message, focused, with Save still there to refuse", async () => {
    const user = userEvent.setup();
    const denied = "That link isn't allowed here. Remove it to save the rest.";
    const { save } = renderForm({
      initial: { name: "Harrier", productUrl: "https://shop.example/afo" },
      stored: {
        errors: { productUrl: denied },
        placeholders: { weight: undefined, fabric: undefined },
      },
    });
    const link = screen.getByLabelText(/Product link · optional/);

    expect(screen.getByText(denied)).toBeInTheDocument();
    await waitFor(() => {
      expect(link).toHaveFocus();
    });
    // Refused, not disabled: the button still sends, and the server says no.
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).not.toBeDisabled();
    await user.click(button);
    expect(await saved(save)).toMatchObject({
      productUrl: "https://shop.example/afo",
    });
  });

  it("lets a good link's blur clear the message Edit opened on", async () => {
    // A link stored before the https rule reads as one once fixed; the
    // runner's check on leaving the box answers, not the opening error.
    const user = userEvent.setup();
    renderForm({
      initial: { name: "Harrier", productUrl: "https://janji.com/harrier" },
      stored: {
        errors: { productUrl: "Use a link that starts with https://." },
        placeholders: {},
      },
    });
    const link = screen.getByLabelText(/Product link · optional/);
    await waitFor(() => {
      expect(link).toHaveFocus();
    });

    await user.tab();

    expect(
      screen.queryByText("Use a link that starts with https://."),
    ).toBeNull();
    expect(link).not.toHaveAttribute("aria-invalid");
  });

  it("shows the product's weight and fabric as the empty choice on Edit", () => {
    renderForm({
      initial: { name: "Harrier", category: "top" },
      stored: { errors: {}, placeholders: { weight: "mid", fabric: "merino" } },
    });

    expect(selectFor("Weight")).toHaveValue("");
    expect(selectFor("Weight").options[0]?.textContent).toBe("Mid");
    expect(selectFor("Fabric").options[0]?.textContent).toBe("Merino");
  });

  it("reads Not set for the empty choice where the product lends nothing", () => {
    renderForm({ initial: { name: "Harrier", category: "top" } });

    expect(selectFor("Weight").options[0]?.textContent).toBe("Not set");
  });

  it("keeps a stored link, untouched, through an edit", async () => {
    // The field went; the value did not. An edit must not quietly erase
    // what a runner saved before the field was removed.
    const user = userEvent.setup();
    const { save } = renderForm({
      initial: { name: "Harrier", productUrl: "https://example.com/harrier" },
    });

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await saved(save)).toMatchObject({
      productUrl: "https://example.com/harrier",
    });
  });

  it("puts Size, Colorway and the photo after the identity, in that order", () => {
    // Round 22, item 17: "AH1 identity → Size → Colorway → photo well →
    // Add to closet."
    renderForm();

    const order = [
      screen.getByLabelText(/Model \/ name/),
      screen.getByRole("group", { name: "Color" }),
      screen.getByLabelText("Size"),
      screen.getByLabelText("Colorway"),
      screen.getByLabelText(/Add a photo/),
      screen.getByRole("button", { name: "Save" }),
    ];
    for (const [index, element] of order.slice(1).entries()) {
      const before = order[index];
      if (before === undefined) throw new Error("no element before");
      expect(
        before.compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });
});

describe("GarmentForm: a lapsed session (Au7, D-155)", () => {
  it("carries garment to log-in", () => {
    carriedSince();
    renderForm();

    expect(carriedSince()).toEqual(["garment"]);
  });
});

describe("GarmentForm: the gender choice (design 369 §4)", () => {
  it("offers none first, then each gender, by name", () => {
    renderForm();
    expect(optionValues("Gender")).toStrictEqual([
      "",
      "men",
      "women",
      "unisex",
      "kids",
    ]);
    expect(optionLabels("Gender")).toStrictEqual([
      "None",
      "Men's",
      "Women's",
      "Unisex",
      "Kids'",
    ]);
    expect(named("Gender")).toBe("gender");
    expect(selectFor("Gender")).toHaveValue("");
  });

  it("is served at none, before the page hydrates", () => {
    const html = renderToString(<GarmentForm {...formProps({}, vi.fn())} />);
    expect(html).toContain('<option value="" selected="">None</option>');
  });

  it("sits after the model name", () => {
    renderForm();
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        "form [name='name'], form [name='gender']",
      ),
    ].map((control) => control.getAttribute("name"));
    expect(controls).toStrictEqual(["name", "gender"]);
  });

  it("fills from a typed name's gender word while it is at none, and saves it", async () => {
    const user = userEvent.setup();
    const { save } = renderForm();
    await user.type(screen.getByLabelText(/Model \/ name/), "Women's Rover");
    expect(selectFor("Gender")).toHaveValue("women");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await saved(save)).toMatchObject({ gender: "women" });
  });

  it("saves the runner's pick over the name's word", async () => {
    const user = userEvent.setup();
    const { save } = renderForm();
    await user.type(screen.getByLabelText(/Model \/ name/), "Women's Rover");
    await user.selectOptions(screen.getByLabelText("Gender"), "kids");
    expect(selectFor("Gender")).toHaveValue("kids");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await saved(save)).toMatchObject({ gender: "kids" });
  });

  it("goes back to none, and saves none, when the runner picks it", async () => {
    const user = userEvent.setup();
    const { save } = renderForm();
    await user.type(screen.getByLabelText(/Model \/ name/), "Rover");
    await user.selectOptions(screen.getByLabelText("Gender"), "men");
    await user.selectOptions(screen.getByLabelText("Gender"), "");
    expect(selectFor("Gender")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await saved(save)).toMatchObject({ gender: undefined });
  });

  it("shows the choice an edit starts from", () => {
    renderForm({ initial: { name: "Rover", gender: "unisex" } });
    expect(selectFor("Gender")).toHaveValue("unisex");
  });
});
