import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type {
  CityLookup,
  FoundPlace,
} from "../../src/lib/contracts/city-lookup";
import { CITY_HINT, CityFinder } from "../../src/ui";
import { INK_HOVER_CLASS } from "../../src/ui/form";
import type { FieldProps } from "../../src/ui";

/**
 * The typed city (round 26 #12; #967): the field and Find beside it, each
 * city found as "Weather for {city}" with Use this, and nothing used
 * until Use this. The same field on O1 and Your conditions.
 */

const FOUND: FoundPlace = {
  address: "Portland, OR, United States",
  lat: 45.52,
  lng: -122.68,
  parts: { city: "Portland", region: "Oregon", country: "United States" },
  stamp: "a-stamp",
};

/**
Find's answer of one city, `FOUND`.
*/
const ANSWER: CityLookup = { kind: "found", places: [FOUND], hasMore: false };

/**
Portland, Maine: with `FOUND`, the two cities "Portland" names.
*/
const MAINE: FoundPlace = {
  address: "Portland, ME, United States",
  lat: 43.66,
  lng: -70.26,
  parts: { city: "Portland", region: "Maine", country: "United States" },
  stamp: "maine-stamp",
};

/**
The zone the test's browser resolves, which Find sends (Design 410).
*/
const BROWSER_ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone;

type LookUp = (input: {
  data: { label: string; timeZone?: string | undefined };
}) => Promise<CityLookup>;

function Harness({
  lookUp,
  onUse,
  announce,
  field,
  error,
  using,
  onSubmit,
  footnote,
}: Readonly<{
  lookUp: LookUp;
  onUse: (place: FoundPlace) => void;
  announce: (status: string) => void;
  field?: (name: string) => FieldProps;
  error?: string;
  using?: boolean;
  onSubmit: () => void;
  footnote?: string;
}>) {
  const [value, setValue] = useState("");
  // The screen's one region, as Your conditions keeps it: what the finder
  // announced, and what it is saying now.
  const [status, setStatus] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <CityFinder
        name="cityLabel"
        label="Your city"
        value={value}
        onChange={setValue}
        field={field}
        error={error}
        lookUp={lookUp}
        onUse={onUse}
        using={using}
        announce={(sentence) => {
          announce(sentence);
          setStatus(sentence);
        }}
        saying={status}
        footnote={footnote === undefined ? undefined : <p>{footnote}</p>}
      />
    </form>
  );
}

function setup(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  const lookUp = vi.fn<LookUp>(props.lookUp ?? (() => Promise.resolve(ANSWER)));
  const onUse = vi.fn<(place: FoundPlace) => void>();
  const announce = vi.fn<(status: string) => void>();
  const onSubmit = vi.fn<() => void>();
  render(
    <Harness
      onUse={onUse}
      announce={announce}
      onSubmit={onSubmit}
      {...props}
      lookUp={lookUp}
    />,
  );
  return { lookUp, onUse, announce, onSubmit, user: userEvent.setup() };
}

const field = () => screen.getByLabelText("Your city");
const findButton = () => screen.getByRole("button", { name: "Find" });
const findPart = () => part("find");

/**
The field's message line, by the id its description points at.
*/
function messageLine(): HTMLElement | null {
  return document.querySelector(`#${CSS.escape(field().id)}-message`);
}

function part(name: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-part="${CSS.escape(name)}"]`,
  );
  if (element === null) throw new Error(`no ${name}`);
  return element;
}

describe("CityFinder", () => {
  it("draws the field with round 26's hint and Find beside it", () => {
    setup();
    expect(field()).toHaveAttribute("name", "cityLabel");
    expect(field()).toHaveAttribute("autocomplete", "address-level2");
    expect(screen.getByText(CITY_HINT)).toBeVisible();
    expect(CITY_HINT).toBe(
      "Add the state or country. We'll show you the place we found before we use it.",
    );
    expect(findButton()).toHaveAttribute("type", "button");
    expect(document.querySelector('[data-part="resolved"]')).toBeNull();
    // Nothing is wrong yet, so the field is described by its hint and
    // points at no message.
    expect(field()).not.toHaveAttribute("aria-invalid");
    expect(field()).toHaveAccessibleDescription(CITY_HINT);
    expect(field()).toHaveAttribute("aria-describedby", `${field().id}-hint`);
  });

  it("finds once, shows the provider's place, and uses nothing until Use this", async () => {
    const { lookUp, onUse, announce, user } = setup();

    await user.type(field(), "  Portland  ");
    await user.click(findButton());

    expect(lookUp).toHaveBeenCalledTimes(1);
    expect(lookUp).toHaveBeenCalledWith({
      data: { label: "Portland", timeZone: BROWSER_ZONE },
    });
    const resolved = await screen.findByText("Portland, OR, United States");
    expect(resolved.closest("p")).toHaveTextContent(
      "Weather for Portland, OR, United States",
    );
    expect(screen.getByText("Not it? Add more to the name.")).toBeVisible();
    expect(announce).toHaveBeenCalledWith(
      "Weather for Portland, OR, United States.",
    );
    expect(onUse).not.toHaveBeenCalled();

    const useThis = screen.getByRole("button", { name: "Use this" });
    expect(useThis).toHaveAttribute("type", "button");
    // An ink button drawn by hand, so it takes the ink tint itself (#450).
    expect(useThis).toHaveClass("bg-ink", ...INK_HOVER_CLASS.split(" "));
    // "Use this" alone says nothing; the place it would use is its
    // description, from the sentence already on screen.
    expect(useThis).toHaveAccessibleDescription(
      "Weather for Portland, OR, United States",
    );
    await user.click(useThis);
    // The place as Find answered it, stamp and all.
    expect(onUse).toHaveBeenCalledWith(FOUND);
  });

  it("draws the found place for the eye while the region says it, and Use this still names it (#1123)", async () => {
    const { user } = setup();

    await user.type(field(), "Portland");
    await user.click(findButton());

    const resolved = await screen.findByText("Portland, OR, United States");
    // The region says "Weather for …", so the drawn sentence is hidden from
    // a reader: heard once (the owner's rule, 2026-12-03).
    const drawn = resolved.closest("[aria-hidden]");
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    expect(drawn).toHaveTextContent("Weather for Portland, OR, United States");
    expect(drawn?.closest("p")).toHaveClass("m-0", "text-body");
    // Hidden, it is still Use this's description: a reference reads what
    // it points at, hidden or not.
    expect(
      screen.getByRole("button", { name: "Use this" }),
    ).toHaveAccessibleDescription("Weather for Portland, OR, United States");
  });

  it("hides nothing for a caller that keeps no region of its own", async () => {
    const user = userEvent.setup();
    render(
      <CityFinder
        name="cityLabel"
        label="Your city"
        value="Portland"
        onChange={vi.fn()}
        lookUp={() => Promise.resolve(ANSWER)}
        onUse={vi.fn()}
        announce={vi.fn()}
      />,
    );

    await user.click(findButton());

    const resolved = await screen.findByText("Portland, OR, United States");
    expect(resolved.closest("[aria-hidden]")).toBeNull();
  });

  it("hides no field message for a caller that keeps no region of its own", () => {
    render(
      <CityFinder
        name="cityLabel"
        label="Your city"
        value=""
        onChange={vi.fn()}
        error="Press Find, or clear the field to skip."
        lookUp={vi.fn<LookUp>()}
        onUse={vi.fn()}
        announce={vi.fn()}
      />,
    );

    expect(messageLine()).toHaveTextContent(
      "Press Find, or clear the field to skip.",
    );
    expect(messageLine()).not.toHaveAttribute("aria-hidden");
  });

  it("draws its own message for a reader too once the region says something else", async () => {
    const user = userEvent.setup();
    render(
      <CityFinder
        name="cityLabel"
        label="Your city"
        value="Portlnd"
        onChange={vi.fn()}
        lookUp={() => Promise.resolve({ kind: "not-found" })}
        onUse={vi.fn()}
        announce={vi.fn()}
        saying="Saved."
      />,
    );

    await user.click(findButton());

    await screen.findByText(/^We couldn't find "Portlnd"/u);
    expect(messageLine()).toHaveTextContent(/^We couldn't find "Portlnd"/u);
    expect(messageLine()).not.toHaveAttribute("aria-hidden");
  });

  it("names the found place as the chip will, and hands on Find's own string (R58·294)", async () => {
    const county: FoundPlace = {
      address: "Minneapolis, Hennepin County, Minnesota, United States",
      lat: 44.98,
      lng: -93.27,
      parts: {
        city: "Minneapolis",
        region: "Minnesota",
        country: "United States",
      },
      stamp: "minneapolis-stamp",
    };
    const { onUse, announce, user } = setup({
      lookUp: () =>
        Promise.resolve({ kind: "found", places: [county], hasMore: false }),
    });

    await user.type(field(), "Minneapolis");
    await user.click(findButton());

    const resolved = await screen.findByText("Minneapolis, MN, United States");
    expect(resolved.closest("p")).toHaveTextContent(
      /^Weather for Minneapolis, MN, United States$/u,
    );
    expect(announce).toHaveBeenCalledWith(
      "Weather for Minneapolis, MN, United States.",
    );
    await user.click(screen.getByRole("button", { name: "Use this" }));
    expect(onUse).toHaveBeenCalledWith(county);
  });

  it("lists each city Find found in its order, the name in bold, then region and country, each with its own Use this (Design 410)", async () => {
    const { onUse, announce, user } = setup({
      lookUp: () =>
        Promise.resolve({
          kind: "found",
          places: [MAINE, FOUND],
          hasMore: false,
        }),
    });

    await user.type(field(), "Portland");
    await user.click(findButton());

    const list = await screen.findByRole("list");
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(
      /^Portland Maine · United StatesUse this/u,
    );
    expect(rows[1]).toHaveTextContent(
      /^Portland Oregon · United StatesUse this/u,
    );
    for (const row of rows) {
      expect(within(row).getByText("Portland").tagName).toBe("STRONG");
    }
    expect(announce).toHaveBeenCalledWith("2 places match. Pick yours.");
    // No row is what the region said, so each is drawn for a reader too.
    for (const row of rows) {
      expect(row.querySelector("p")?.closest("[aria-hidden]")).toBeNull();
      expect(row.querySelector(":scope p [aria-hidden]")).toBeNull();
    }
    // The hint once, under the list, not beside each button.
    expect(screen.getAllByText("Not it? Add more to the name.")).toHaveLength(
      1,
    );
    expect(
      screen.getByText("Not it? Add more to the name.").closest("li"),
    ).toBeNull();
    expect(screen.queryByText(/^More places match/u)).toBeNull();

    const [maineButton, oregon = maineButton] = screen.getAllByRole("button", {
      name: "Use this",
    });
    expect(maineButton).toHaveAttribute("type", "button");
    expect(maineButton).toHaveAccessibleDescription(
      "Portland Maine · United States",
    );
    expect(oregon).toHaveAttribute("type", "button");
    expect(oregon).toHaveAccessibleDescription(
      "Portland Oregon · United States",
    );
    await user.click(maineButton ?? document.body);
    expect(onUse).toHaveBeenCalledExactlyOnceWith(MAINE);
  });

  it("reads a city with no region as its country alone", async () => {
    const berlin: FoundPlace = {
      address: "Berlin, Germany",
      lat: 52.52,
      lng: 13.41,
      parts: { city: "Berlin", region: undefined, country: "Germany" },
      stamp: "berlin-stamp",
    };
    const { user } = setup({
      lookUp: () =>
        Promise.resolve({
          kind: "found",
          places: [berlin, FOUND],
          hasMore: false,
        }),
    });

    await user.type(field(), "Berlin");
    await user.click(findButton());

    const rows = within(await screen.findByRole("list")).getAllByRole(
      "listitem",
    );
    expect(rows[0]).toHaveTextContent(/^Berlin GermanyUse this/u);
  });

  it("says when more cities match than it shows, and how to narrow them, in place of Not it (Design 410)", async () => {
    const { announce, user } = setup({
      lookUp: () =>
        Promise.resolve({
          kind: "found",
          places: [FOUND, MAINE],
          hasMore: true,
        }),
    });

    await user.type(field(), "Portland");
    await user.click(findButton());

    const more = await screen.findByText(
      "More places match. Add a state or country, like “Portland, Maine”.",
    );
    expect(more.closest("li")).toBeNull();
    expect(more).toHaveClass("text-small", "text-quiet");
    expect(screen.queryByText("Not it? Add more to the name.")).toBeNull();
    expect(announce).toHaveBeenCalledWith(
      "More than 2 places match. Pick yours, or add a state or country.",
    );
  });

  it("sends Find the browser's time zone, so the cities in it come first", async () => {
    const lookUp = vi.fn<LookUp>(() => Promise.resolve(ANSWER));
    const { user } = setup({ lookUp });

    await user.type(field(), "Portland");
    await user.click(findButton());

    await screen.findByText("Portland, OR, United States");
    expect(lookUp).toHaveBeenCalledExactlyOnceWith({
      data: {
        label: "Portland",
        timeZone: BROWSER_ZONE,
      },
    });
  });

  it("keeps one city's sentence and Not it beside its Use this", async () => {
    const { announce, user } = setup({
      lookUp: () =>
        Promise.resolve({ kind: "found", places: [FOUND], hasMore: false }),
    });

    await user.type(field(), "Portland");
    await user.click(findButton());

    await screen.findByText("Portland, OR, United States");
    expect(announce).toHaveBeenCalledWith(
      "Weather for Portland, OR, United States.",
    );
    expect(screen.getByText("Not it? Add more to the name.")).toBeVisible();
  });

  it("shows several cities' Use this in flight together, while the caller saves", async () => {
    const { user } = setup({
      lookUp: () =>
        Promise.resolve({
          kind: "found",
          places: [FOUND, MAINE],
          hasMore: false,
        }),
      using: true,
    });

    await user.type(field(), "Portland");
    await user.click(findButton());

    await screen.findByRole("list");
    const saving = screen.getAllByRole("button", { name: "Saving" });
    expect(saving).toHaveLength(2);
    for (const button of saving) {
      expect(button).toHaveAttribute("aria-busy", "true");
    }
  });

  it("draws one city as one sentence, not a list", async () => {
    const { user } = setup();
    await user.type(field(), "Portland");
    await user.click(findButton());

    await screen.findByText("Portland, OR, United States");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("finds on Enter, and Enter never submits the form around it", async () => {
    const { lookUp, onSubmit, user } = setup();

    await user.type(field(), "Portland{Enter}");

    await screen.findByText("Portland, OR, United States");
    expect(lookUp).toHaveBeenCalledWith({
      data: { label: "Portland", timeZone: BROWSER_ZONE },
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("finds once on Enter on Find, and still never submits the form", async () => {
    // Find sits in the field's row now (ui/form.tsx's `BesideTheBox`),
    // inside the box that takes Enter — so Enter on Find is caught there
    // and must not also fire the button's own click: one lookup, not two.
    const { lookUp, onSubmit, user } = setup();

    await user.type(field(), "Portland");
    findButton().focus();
    await user.keyboard("{Enter}");

    await screen.findByText("Portland, OR, United States");
    expect(lookUp).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sits Find in the box's row, level with it", () => {
    setup();
    expect(findButton().closest('[data-part="field-row"]')).toContainElement(
      field(),
    );
  });

  it("edges Find in the secondary's hairline, never ink (R58·308)", () => {
    setup();
    expect(findButton()).toHaveClass(
      "rounded-pill",
      "border-hairline",
      "dark:border-hairline-2",
      "font-semibold",
    );
    expect(findButton()).not.toHaveClass("border-ink");
  });

  it("lets other keys through to the field", async () => {
    const { lookUp, user } = setup();
    await user.type(field(), "Bend");
    expect(field()).toHaveValue("Bend");
    expect(lookUp).not.toHaveBeenCalled();
  });

  it("says in the field when nothing was typed, and asks nobody", async () => {
    const { lookUp, announce, user } = setup();

    await user.click(findButton());

    expect(screen.getByText("Type the city you run in.")).toBeVisible();
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(field()).toHaveAccessibleDescription("Type the city you run in.");
    expect(announce).toHaveBeenCalledWith("Type the city you run in.");
    expect(lookUp).not.toHaveBeenCalled();
  });

  it("puts a place nobody can find on the field, quoting what was typed", async () => {
    const { announce, user } = setup({
      lookUp: () => Promise.resolve({ kind: "not-found" }),
    });

    await user.type(field(), "Portlnd, OR");
    await user.click(findButton());

    const message = `We couldn't find "Portlnd, OR". Check the spelling, or try a nearby city.`;
    expect(await screen.findByText(message)).toBeVisible();
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(announce).toHaveBeenCalledWith(message);
    // A field message, not the band: the fix is in the field.
    expect(document.querySelector('[data-part="failure-band"]')).toBeNull();
    // And the hint steps aside for it, in the description too.
    expect(screen.queryByText(CITY_HINT)).toBeNull();
    expect(field()).toHaveAccessibleDescription(message);
    expect(field()).toHaveAttribute(
      "aria-describedby",
      `${field().id}-message`,
    );
    // The region says it, so the drawn copy is hidden from a reader and
    // stays the field's description: heard once (#1123).
    expect(messageLine()).toHaveAttribute("aria-hidden", "true");
  });

  it("shows the NOT FOUND YET band when the lookup fails, and Try again asks again", async () => {
    const answers: CityLookup[] = [{ kind: "unavailable" }, ANSWER];
    const { lookUp, announce, user } = setup({
      lookUp: () => Promise.resolve(answers.shift() ?? ANSWER),
    });

    await user.type(field(), "Portland");
    await user.click(findButton());

    const band = await screen.findByText("Not found yet");
    expect(band.closest('[data-part="failure-band"]')).toHaveTextContent(
      "Couldn't look that up.",
    );
    expect(field()).not.toHaveAttribute("aria-invalid");
    expect(announce).toHaveBeenCalledWith(
      "Not found yet. Couldn't look that up.",
    );
    // The region says the band's words, so they are drawn for the eye
    // only, and Try again stays a reader's (#1123).
    expect(band).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Couldn't look that up.")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).not.toHaveAttribute("aria-hidden");

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Portland, OR, United States");
    expect(lookUp).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-part="failure-band"]')).toBeNull();
  });

  it("draws the band for a reader too once the region says something else", async () => {
    const user = userEvent.setup();
    render(
      <CityFinder
        name="cityLabel"
        label="Your city"
        value="Portland"
        onChange={vi.fn()}
        lookUp={() => Promise.resolve({ kind: "unavailable" })}
        onUse={vi.fn()}
        announce={vi.fn()}
        saying="Saved."
      />,
    );

    await user.click(findButton());

    expect(await screen.findByText("Not found yet")).not.toHaveAttribute(
      "aria-hidden",
    );
    expect(screen.getByText("Couldn't look that up.")).not.toHaveAttribute(
      "aria-hidden",
    );
  });

  it("treats a request that never came back as a failed lookup", async () => {
    const { announce, user } = setup({
      lookUp: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    await user.type(field(), "Portland");
    await user.click(findButton());
    expect(await screen.findByText("Not found yet")).toBeVisible();
    expect(announce).toHaveBeenCalledWith(
      "Not found yet. Couldn't look that up.",
    );
    // And it stops looking: the field is the runner's again.
    expect(findPart()).not.toHaveAttribute("aria-busy");
    expect(field()).not.toHaveAttribute("readonly");
  });

  it("breathes while it looks, holds the field, and ignores a second press", async () => {
    const pending = Promise.withResolvers<CityLookup>();
    const { lookUp, user } = setup({ lookUp: () => pending.promise });

    await user.type(field(), "Portland");
    await user.click(findButton());

    expect(findPart()).toHaveAttribute("aria-busy", "true");
    expect(findPart()).toHaveAttribute("aria-disabled", "true");
    expect(findPart()).toHaveAccessibleName("Finding");
    expect(field()).toHaveAttribute("readonly");
    await user.click(findPart());
    expect(lookUp).toHaveBeenCalledTimes(1);

    pending.resolve(ANSWER);
    await screen.findByText("Portland, OR, United States");
    expect(findPart()).not.toHaveAttribute("aria-busy");
    expect(field()).not.toHaveAttribute("readonly");
  });

  it("forgets what Find said once the name changes", async () => {
    const { user } = setup({
      lookUp: () => Promise.resolve({ kind: "not-found" }),
    });
    await user.type(field(), "Atlantis");
    await user.click(findButton());
    await screen.findByText(/We couldn't find "Atlantis"/u);

    await user.type(field(), "x");

    expect(screen.queryByText(/We couldn't find/u)).toBeNull();
    expect(field()).not.toHaveAttribute("aria-invalid");
  });

  it("drops a found place when the name changes, so Use this cannot use a stale one", async () => {
    const { user } = setup();
    await user.type(field(), "Portland");
    await user.click(findButton());
    await screen.findByText("Portland, OR, United States");

    await user.type(field(), ", ME");

    expect(document.querySelector('[data-part="resolved"]')).toBeNull();
  });

  it("clears an old field message before it asks again, typed or not", async () => {
    const answers: CityLookup[] = [{ kind: "not-found" }, ANSWER];
    const { user } = setup({
      lookUp: () => Promise.resolve(answers.shift() ?? ANSWER),
    });
    await user.type(field(), "Portland");
    await user.click(findButton());
    await screen.findByText(/We couldn't find "Portland"/u);

    await user.click(findButton());

    await screen.findByText("Portland, OR, United States");
    expect(screen.queryByText(/We couldn't find/u)).toBeNull();
    expect(field()).not.toHaveAttribute("aria-invalid");
  });

  it("clears an old answer before it asks again", async () => {
    const answers: CityLookup[] = [ANSWER, { kind: "not-found" }];
    const { user } = setup({
      lookUp: () => Promise.resolve(answers.shift() ?? ANSWER),
    });
    await user.type(field(), "Portland");
    await user.click(findButton());
    await screen.findByText("Portland, OR, United States");

    await user.click(findButton());

    await screen.findByText(/We couldn't find "Portland"/u);
    expect(document.querySelector('[data-part="resolved"]')).toBeNull();
  });

  it("shows the surrounding form's message when it has none of its own", async () => {
    const onInput = vi.fn<() => void>();
    const { user } = setup({
      error: "Press Find, or clear the field to skip.",
      field: (name) => ({
        name,
        readOnly: false,
        "aria-invalid": true,
        "aria-describedby": `${name}-message`,
        onInput,
      }),
    });

    expect(
      screen.getByText("Press Find, or clear the field to skip."),
    ).toBeVisible();
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(field()).toHaveAccessibleDescription(
      "Press Find, or clear the field to skip.",
    );
    // Not a sentence this finder's region is saying, so nothing hides it.
    expect(messageLine()).not.toHaveAttribute("aria-hidden");

    await user.type(field(), "P");
    expect(onInput).toHaveBeenCalled();
  });

  it("is read-only while the surrounding form is saving", () => {
    setup({
      field: (name) => ({
        name,
        readOnly: true,
        "aria-invalid": undefined,
        "aria-describedby": undefined,
        onInput: vi.fn<() => void>(),
      }),
    });
    expect(field()).toHaveAttribute("readonly");
  });

  it("says Use this is in flight while the caller saves", async () => {
    const { user } = setup({ using: true });
    await user.type(field(), "Portland");
    await user.click(findButton());
    await screen.findByText("Portland, OR, United States");

    expect(part("use-this")).toHaveAttribute("aria-busy", "true");
    expect(part("use-this")).toHaveAccessibleName("Saving");
  });
});

describe("CityFinder's footnote (R55·216)", () => {
  it("shows the caller's line under the finder, and with a place found", async () => {
    const user = userEvent.setup();
    setup({ footnote: "We'll save it." });
    expect(screen.getByText("We'll save it.")).toBeVisible();
    await user.type(screen.getByLabelText("Your city"), "Portland");
    await user.click(screen.getByRole("button", { name: "Find" }));
    await screen.findByRole("button", { name: "Use this" });
    expect(screen.getByText("We'll save it.")).toBeVisible();
  });

  it("gives way while the field has a message of its own, and comes back on typing", async () => {
    const user = userEvent.setup();
    setup({
      footnote: "We'll save it.",
      lookUp: () => Promise.resolve({ kind: "not-found" }),
    });
    await user.type(screen.getByLabelText("Your city"), "Atlantis");
    await user.click(screen.getByRole("button", { name: "Find" }));
    await screen.findByText(/We couldn't find "Atlantis"/u);
    expect(screen.queryByText("We'll save it.")).toBeNull();
    await user.type(screen.getByLabelText("Your city"), "x");
    expect(screen.getByText("We'll save it.")).toBeVisible();
  });
});
