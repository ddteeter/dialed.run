import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { CalibrateForm } from "../../src/modules/onboarding/components/CalibrateForm";
import type { Calibration } from "../../src/modules/onboarding/inputs";
import type { CalibrationStart } from "../../src/modules/onboarding/calibration-start";
import type { CityLookup } from "../../src/lib/contracts/city-lookup";
import { carriedSince } from "../ui/carry-spy";
import { drawnText, saidText } from "../modules/spoken-text";

/**
 * Screen O1, with round 22's location step (item 19). The behaviour that
 * matters is what a runner can finish *without*: no location, no city, no
 * unit change. One question.
 */
const DEFAULTS = { temp: "f", distance: "mi" } as const;

const FOUND: CityLookup = {
  kind: "found",
  places: [
    {
      address: "Minneapolis, MN, United States",
      lat: 44.98,
      lng: -93.27,
      parts: {
        city: "Minneapolis",
        region: "Minnesota",
        country: "United States",
      },
      stamp: "a-stamp",
    },
  ],
  hasMore: false,
};

function renderForm(
  overrides: {
    locate?: () => Promise<{ lat: number; lng: number } | undefined>;
    lookUpCity?: (input: { data: { label: string } }) => Promise<CityLookup>;
    defaults?: { temp: "f" | "c"; distance: "mi" | "km" };
    start?: CalibrationStart;
  } = {},
) {
  // Typed and echoing its input, so `mock.calls[0]` has a shape.
  const save = vi.fn((input: { data: Calibration }) => Promise.resolve(input));
  const onSaved = vi.fn();
  const lookUpCity = vi.fn(
    overrides.lookUpCity ??
      ((): Promise<CityLookup> => Promise.resolve({ kind: "unavailable" })),
  );
  render(
    <CalibrateForm
      start={
        overrides.start ?? {
          from: "locale",
          units: overrides.defaults ?? DEFAULTS,
        }
      }
      locate={overrides.locate ?? (() => Promise.resolve(undefined))}
      lookUpCity={lookUpCity}
      saveCalibration={save}
      onSaved={onSaved}
    />,
  );
  return { save, onSaved, lookUpCity, user: userEvent.setup() };
}

const submit = () => screen.getByRole("button", { name: "Next" });
const saveButton = () => screen.getByRole("button", { name: "Save" });
const locateButton = () =>
  screen.getByRole("button", { name: "Use my location" });

describe("the question", () => {
  it("asks the design's question, with its five answers and their offsets", () => {
    renderForm();

    expect(
      screen.getByRole("group", {
        name: "Compared to people you run with, do you run warm or cold?",
      }),
    ).toBeInTheDocument();
    // R55·227: the legend asks, so it is set at TYPE.heading, not mono.
    const legend = screen.getByText(
      "Compared to people you run with, do you run warm or cold?",
      { selector: "legend" },
    );
    expect(legend).toHaveClass("font-display", "text-heading");
    const offsets: readonly (readonly [string, string])[] = [
      ["Always freezing", "+8\u{00B0}"],
      ["Run a little cold", "+4\u{00B0}"],
      ["About average", "0\u{00B0}"],
      ["Run a little warm", "\u{2212}4\u{00B0}"],
      ["Sweating in a t-shirt at 40°", "\u{2212}8\u{00B0}"],
    ];
    for (const [answer, offset] of offsets) {
      expect(
        screen.getByLabelText(new RegExp(`^${answer}`, "u")).closest("label"),
      ).toHaveTextContent(offset);
    }
    // #1124: each offset is said as words (owner, 2026-12-03).
    expect(
      screen.getByRole("radio", { name: "Always freezing plus 8 degrees" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: "About average no offset" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", {
        name: "Sweating in a t-shirt at 40° minus 8 degrees",
      }),
    ).toBeInTheDocument();
  });

  it("moves the offsets when the unit changes", async () => {
    const { user } = renderForm();
    const alwaysFreezing = () =>
      screen.getByLabelText(/^Always freezing/u).closest("label");
    expect(alwaysFreezing()).toHaveTextContent("+8°");

    await user.click(screen.getByRole("radio", { name: "Celsius" }));

    expect(alwaysFreezing()).toHaveTextContent("+4°");
    expect(
      screen.getByRole("radio", { name: "Always freezing plus 4 degrees" }),
    ).toBeInTheDocument();
  });

  it("names the warm end's temperature in the selected unit (#1581)", async () => {
    const { user } = renderForm();
    expect(
      screen.getByRole("radio", {
        name: "Sweating in a t-shirt at 40° minus 8 degrees",
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Celsius" }));

    // 40°F is 4°C: a runner on Celsius read the fixed "40°" as 40°C.
    expect(
      screen.getByRole("radio", {
        name: "Sweating in a t-shirt at 4° minus 4 degrees",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/at 40°/u)).toBeNull();
  });

  it("finishes on the one required answer", async () => {
    const { user, save, onSaved } = renderForm();

    await user.click(screen.getByLabelText(/^Always freezing/u));
    await user.click(submit());

    expect(save).toHaveBeenCalledWith({
      data: {
        thermalLevel: 2,
        cityLabel: undefined,
        lat: undefined,
        lng: undefined,
        stamp: undefined,
        tempUnit: "f",
        distanceUnit: "mi",
      },
    });
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Calibrated.");
  });

  it("writes the negative end of the scale as a negative number", async () => {
    const { user, save } = renderForm();

    await user.click(screen.getByLabelText(/^Sweating in a t-shirt at 40°/u));
    await user.click(submit());

    expect(save.mock.calls[0]?.[0]).toMatchObject({
      data: { thermalLevel: -2 },
    });
  });

  it("refuses to submit with no answer, in the schema's words", async () => {
    const { user, save } = renderForm();

    await user.click(submit());

    expect(save).not.toHaveBeenCalled();
    expect(
      await screen.findByText("Pick the one that sounds most like you."),
    ).toBeVisible();
    // Never the `disabled` attribute on a submit.
    expect(submit()).not.toHaveAttribute("disabled");
  });

  it("names each field in the summary by the words on the screen", async () => {
    const { user, save } = renderForm();

    await user.click(screen.getByLabelText("Where you run"));
    await user.paste("x".repeat(201));
    await user.click(submit());

    expect(save).not.toHaveBeenCalled();
    expect(
      await screen.findByRole("button", {
        name: "Warm or cold — Pick the one that sounds most like you.",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Where you run — / }),
    ).toBeVisible();
  });

  it("keeps the submit in the page rather than letting the browser post it", () => {
    renderForm();
    const form = submit().closest("form");
    if (form === null) throw new Error("the submit is not inside a form");
    // `dispatchEvent` answers false when a handler cancelled the default.
    expect(fireEvent.submit(form)).toBe(false);
  });
});

describe("where you run: Find, then Use this (round 26 #12)", () => {
  it("offers the city field with Find, and no list of any kind", () => {
    renderForm();
    expect(screen.getByLabelText("Where you run")).toBeVisible();
    expect(screen.getByRole("button", { name: "Find" })).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("never asks while typing, and Enter finds rather than submitting", async () => {
    const { user, lookUpCity, save } = renderForm({
      lookUpCity: () => Promise.resolve(FOUND),
    });

    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    expect(lookUpCity).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Where you run"), "{Enter}");

    expect(lookUpCity).toHaveBeenCalledTimes(1);
    expect(lookUpCity).toHaveBeenCalledWith({
      // With the browser's zone, which CityFinder sends (Design 410).
      data: {
        label: "Minneapolis",
        timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("makes the found place the chip on Use this, and saves it with its coordinates and stamp", async () => {
    const { user, save } = renderForm({
      lookUpCity: () => Promise.resolve(FOUND),
    });

    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByRole("button", { name: "Find" }));
    await user.click(await screen.findByRole("button", { name: "Use this" }));

    const chip = document.querySelector("[data-part='city-chip']");
    expect(chip).toHaveTextContent("Minneapolis, MN, United States");
    // Uppercase is CSS, so the accessible name stays in normal case.
    expect(chip?.querySelector(".uppercase")).toHaveTextContent(
      "Minneapolis, MN, United States",
    );
    expect(chip).toHaveClass("bg-teal");
    expect(screen.queryByLabelText("Where you run")).toBeNull();
    expect(save).not.toHaveBeenCalled();

    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(submit());
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      data: {
        cityLabel: "Minneapolis, MN, United States",
        lat: 44.98,
        lng: -93.27,
        stamp: "a-stamp",
      },
    });
  });

  it("refuses Next with a typed city nobody found, on the field, and saves nothing", async () => {
    const { user, save, lookUpCity } = renderForm();

    await user.type(screen.getByLabelText("Where you run"), "Seattle, WA");
    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(submit());

    expect(
      await screen.findByText("Press Find, or clear the field to skip."),
    ).toBeVisible();
    expect(screen.getByLabelText("Where you run")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await waitFor(() => {
      expect(screen.getByLabelText("Where you run")).toHaveFocus();
    });
    expect(save).not.toHaveBeenCalled();
    expect(lookUpCity).not.toHaveBeenCalled();
  });

  it("sends no city, and asks nothing, for a field of spaces", async () => {
    const { user, save, lookUpCity } = renderForm();

    await user.click(screen.getByLabelText(/^About average/u));
    await user.type(screen.getByLabelText("Where you run"), " ".repeat(3));
    await user.click(submit());

    expect(save.mock.calls[0]?.[0]).toMatchObject({
      data: { cityLabel: undefined },
    });
    expect(lookUpCity).not.toHaveBeenCalled();
  });

  it("sends the located place, not the text left in the field under the chip", async () => {
    const { user, save, lookUpCity } = renderForm({
      locate: () => Promise.resolve({ lat: 1, lng: 2 }),
    });
    await user.type(screen.getByLabelText("Where you run"), "Mi");
    await user.click(locateButton());
    await waitFor(() => {
      expect(document.querySelector("[data-part='city-chip']")).not.toBeNull();
    });

    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(submit());

    expect(save.mock.calls[0]?.[0]).toMatchObject({
      data: { cityLabel: undefined, lat: 1, lng: 2 },
    });
    expect(lookUpCity).not.toHaveBeenCalled();
  });

  it("brings the field back empty on the chip's ×, the one way out (R55·228 (d))", async () => {
    const { user } = renderForm({ lookUpCity: () => Promise.resolve(FOUND) });
    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByRole("button", { name: "Find" }));
    await user.click(await screen.findByRole("button", { name: "Use this" }));

    expect(screen.queryByRole("button", { name: "Change city" })).toBeNull();
    await user.click(
      screen.getByRole("button", {
        name: "Remove Minneapolis, MN, United States",
      }),
    );

    expect(screen.getByLabelText("Where you run")).toHaveValue("");
    expect(document.querySelector("[data-part='city-chip']")).toBeNull();
  });

  it("names the place by city, region and country, one line at field height (R55·228)", async () => {
    const { user, save } = renderForm({
      lookUpCity: () =>
        Promise.resolve({
          kind: "found",
          places: [
            {
              address: "Minneapolis, Hennepin County, Minnesota, United States",
              lat: 44.98,
              lng: -93.27,
              parts: {
                city: "Minneapolis",
                region: "Minnesota",
                country: "United States",
              },
              stamp: "a-stamp",
            },
          ],
          hasMore: false,
        }),
    });
    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByRole("button", { name: "Find" }));
    await user.click(await screen.findByRole("button", { name: "Use this" }));

    const chip = document.querySelector("[data-part='city-chip']");
    expect(chip?.firstElementChild).toHaveTextContent(
      /^Minneapolis, MN, United States$/u,
    );
    expect(chip?.firstElementChild).toHaveClass("truncate", "uppercase");
    expect(chip).toHaveClass("min-h-field", "max-w-full", "items-center");
    expect(
      screen.getByRole("button", {
        name: "Remove Minneapolis, MN, United States",
      }),
    ).toHaveClass("shrink-0");
    // The chip's words only: what is saved is the provider's.
    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(submit());
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      data: {
        cityLabel: "Minneapolis, Hennepin County, Minnesota, United States",
      },
    });
  });

  it("takes the form's Press Find message away once Find has a place (R55·228 (a))", async () => {
    const answer = Promise.withResolvers<CityLookup>();
    const { user } = renderForm({ lookUpCity: () => answer.promise });
    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(submit());
    await screen.findByText("Press Find, or clear the field to skip.");

    await user.click(screen.getByRole("button", { name: "Find" }));
    // Still there while Find is out: only an answer clears it.
    expect(
      screen.getByText("Press Find, or clear the field to skip."),
    ).toBeVisible();
    await act(async () => {
      answer.resolve(FOUND);
      await answer.promise;
    });

    expect(
      await screen.findByRole("button", { name: "Use this" }),
    ).toBeVisible();
    expect(
      screen.queryByText("Press Find, or clear the field to skip."),
    ).toBeNull();
  });

  it("keeps the form's message when Find finds nothing", async () => {
    const { user } = renderForm({
      lookUpCity: () => Promise.resolve({ kind: "unavailable" }),
    });
    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(submit());
    await screen.findByText("Press Find, or clear the field to skip.");

    await user.click(screen.getByRole("button", { name: "Find" }));

    await screen.findByText("Not found yet");
    expect(
      screen.getByText("Press Find, or clear the field to skip."),
    ).toBeVisible();
  });

  it("removes the chip by its named remove button too", async () => {
    const { user, save } = renderForm({
      locate: () => Promise.resolve({ lat: 1, lng: 2 }),
    });
    await user.click(locateButton());

    await user.click(
      await screen.findByRole("button", { name: "Remove your location" }),
    );

    expect(screen.getByLabelText("Where you run")).toHaveValue("");
    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(submit());
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      data: { lat: undefined, lng: undefined },
    });
  });

  it("names a found place in its remove button", async () => {
    const { user } = renderForm({ lookUpCity: () => Promise.resolve(FOUND) });
    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByRole("button", { name: "Find" }));
    await user.click(await screen.findByRole("button", { name: "Use this" }));

    expect(
      screen.getByRole("button", {
        name: "Remove Minneapolis, MN, United States",
      }),
    ).toBeVisible();
  });

  it("says what Find found in the screen's status region", async () => {
    const { user } = renderForm({ lookUpCity: () => Promise.resolve(FOUND) });
    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByRole("button", { name: "Find" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Weather for Minneapolis, MN, United States.",
      );
    });
  });

  it("draws what Find found for the eye while the region says it, so it is heard once (#1123)", async () => {
    const { user } = renderForm({ lookUpCity: () => Promise.resolve(FOUND) });
    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByRole("button", { name: "Find" }));

    const place = await screen.findByText("Minneapolis, MN, United States");
    expect(place.closest("[aria-hidden]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("draws Not found yet for the eye while the region says it, and Try again stays a reader's (#1123)", async () => {
    const { user } = renderForm({
      lookUpCity: () => Promise.resolve({ kind: "unavailable" }),
    });
    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByRole("button", { name: "Find" }));

    const kicker = await screen.findByText("Not found yet");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Not found yet. Couldn't look that up.",
    );
    expect(kicker.closest("[aria-hidden]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(
      screen
        .getByRole("button", { name: "Try again" })
        .closest("[aria-hidden]"),
    ).toBeNull();
  });
});

describe("Use my location (round 22, item 19)", () => {
  it("is a text button under the field that breathes while it asks", async () => {
    const answer = Promise.withResolvers<{ lat: number; lng: number }>();
    const { user } = renderForm({ locate: () => answer.promise });

    await user.click(locateButton());

    expect(locateButton()).toHaveAttribute("aria-busy", "true");
    expect(locateButton()).not.toHaveAttribute("disabled");
    expect(locateButton().querySelectorAll(".breathe")).toHaveLength(2);
    expect(locateButton()).toHaveClass("underline");
    // Its words start at the column's edge, not centred in the pending
    // label's width (#630 F-08).
    expect(locateButton().firstElementChild).toHaveClass("justify-items-start");

    await act(async () => {
      answer.resolve({ lat: 44.98, lng: -93.27 });
      await answer.promise;
    });
  });

  it("asks once however often it is pressed while asking", async () => {
    const answer = Promise.withResolvers<undefined>();
    const locate = vi.fn(() => answer.promise);
    const { user } = renderForm({ locate });

    await user.click(locateButton());
    await user.click(locateButton());
    expect(locate).toHaveBeenCalledTimes(1);

    await act(async () => {
      answer.resolve(undefined);
      await answer.promise;
    });
  });

  it("becomes the chip when granted, and the coordinates are carried", async () => {
    const { user, save } = renderForm({
      locate: () => Promise.resolve({ lat: 44.98, lng: -93.27 }),
    });

    await user.click(locateButton());

    const chip = await waitFor(() => {
      const found = document.querySelector("[data-part='city-chip']");
      expect(found).not.toBeNull();
      return found;
    });
    // Located, not named: a measured value, in brackets.
    expect(chip).toHaveTextContent("[44.98, -93.27]");

    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(submit());
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      data: { cityLabel: undefined, lat: 44.98, lng: -93.27 },
    });
  });

  it("when denied, says so plainly and puts focus in the field — never a failure", async () => {
    const { user, save } = renderForm({
      locate: () => Promise.resolve(undefined),
    });

    await user.click(locateButton());

    const line = await screen.findByText(
      "We couldn’t get your location. Type your city instead.",
    );
    expect(line).toHaveClass("text-quiet");
    // Directly under the action it answers (R55·228 (b)).
    expect(locateButton().nextElementSibling).toBe(line);
    expect(line.className).not.toMatch(/failure|hiviz/u);
    await waitFor(() => {
      expect(screen.getByLabelText("Where you run")).toHaveFocus();
    });
    expect(document.querySelector("[data-part='failure-band']")).toBeNull();
    expect(locateButton()).not.toHaveAttribute("aria-busy");

    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(submit());
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("clears the denied line as soon as it is asked again", async () => {
    const second = Promise.withResolvers<undefined>();
    const answers = [Promise.resolve(undefined), second.promise];
    const { user } = renderForm({
      locate: () => answers.shift() ?? Promise.resolve(undefined),
    });
    await user.click(locateButton());
    await screen.findByText(
      "We couldn’t get your location. Type your city instead.",
    );

    await user.click(locateButton());

    // Gone while the second ask is still out — not only once it lands.
    expect(locateButton()).toHaveAttribute("aria-busy", "true");
    expect(
      screen.queryByText(
        "We couldn’t get your location. Type your city instead.",
      ),
    ).toBeNull();

    await act(async () => {
      second.resolve(undefined);
      await second.promise;
    });
  });

  it("lets the denied line go once a city is typed (R55·228 (b))", async () => {
    const { user } = renderForm({ locate: () => Promise.resolve(undefined) });
    await user.click(locateButton());
    await screen.findByText(
      "We couldn’t get your location. Type your city instead.",
    );

    await user.type(screen.getByLabelText("Where you run"), "M");

    expect(
      screen.queryByText(
        "We couldn’t get your location. Type your city instead.",
      ),
    ).toBeNull();
    expect(screen.getByLabelText("Where you run")).toHaveValue("M");
  });

  it("stops breathing and says so when the browser cannot even ask", async () => {
    // No geolocation at all throws rather than resolving to nothing.
    const { user } = renderForm({
      locate: () => Promise.reject(new TypeError("no geolocation")),
    });

    await user.click(locateButton());

    expect(
      await screen.findByText(
        "We couldn’t get your location. Type your city instead.",
      ),
    ).toBeVisible();
    expect(locateButton()).not.toHaveAttribute("aria-busy");
    await waitFor(() => {
      expect(screen.getByLabelText("Where you run")).toHaveFocus();
    });
  });

  it("says nothing about location before it has been asked", () => {
    renderForm();
    expect(screen.queryByText(/We couldn’t get your location/u)).toBeNull();
    expect(document.querySelector("[data-part='city-chip']")).toBeNull();
  });
});

describe("units: two segmented pairs (round 22, item 19)", () => {
  it("offers °F/°C and mi/km, defaulted from the locale", () => {
    renderForm({ defaults: { temp: "c", distance: "km" } });

    expect(
      screen.getByRole("group", { name: "Temperature" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Distance" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Celsius" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Fahrenheit" })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "kilometres" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "miles" })).not.toBeChecked();
  });

  it("draws each unit's symbol and says its word (Round 71 · 425)", () => {
    renderForm({ defaults: { temp: "f", distance: "mi" } });

    for (const [group, symbols, words] of [
      ["Temperature", ["°F", "°C"], ["Fahrenheit", "Celsius"]],
      ["Distance", ["mi", "km"], ["miles", "kilometres"]],
    ] as const) {
      const radios = within(
        screen.getByRole("group", { name: group }),
      ).getAllByRole("radio");
      expect(radios.map((radio) => drawnText(radio.closest("label")))).toEqual(
        symbols,
      );
      expect(radios.map((radio) => saidText(radio.closest("label")))).toEqual(
        words,
      );
    }
  });

  it("sends what the runner picked", async () => {
    const { user, save } = renderForm();

    await user.click(screen.getByLabelText(/^About average/u));
    await user.click(screen.getByRole("radio", { name: "Celsius" }));
    await user.click(screen.getByRole("radio", { name: "kilometres" }));
    await user.click(submit());

    expect(save.mock.calls[0]?.[0]).toMatchObject({
      data: { tempUnit: "c", distanceUnit: "km" },
    });
  });
});

describe("CalibrateForm: a lapsed session (Au7, D-155)", () => {
  it("carries page to log-in", () => {
    carriedSince();
    renderForm();

    expect(carriedSince()).toEqual(["page"]);
  });
});

/**
 * Settings › How you run (#1134): the same question, started on what is
 * saved, sending back only what the runner changed.
 */
describe("from settings", () => {
  const SAVED: CalibrationStart = {
    from: "profile",
    units: { temp: "c", distance: "km" },
    thermalLevel: 1,
    place: { label: "Duluth, MN, United States", lat: 46.79, lng: -92.1 },
  };

  it("starts on the saved answer, units and place, under a Save", () => {
    renderForm({ start: SAVED });

    expect(screen.getByLabelText(/^Run a little cold/u)).toBeChecked();
    expect(screen.getByRole("radio", { name: "Celsius" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "kilometres" })).toBeChecked();
    expect(document.querySelector("[data-part='city-chip']")).toHaveTextContent(
      "Duluth, MN, United States",
    );
    // The offsets are in the saved unit, not the locale's.
    expect(
      screen.getByLabelText(/^Always freezing/u).closest("label"),
    ).toHaveTextContent("+4°");
    expect(saveButton()).toBeVisible();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });

  /**
   * Settings › How you run on `SAVED`, with a button that reads the page
   * again: `next` in a new object, as a loader hands it over.
   */
  function renderReloading(next: CalibrationStart) {
    const save = vi.fn((input: { data: Calibration }) =>
      Promise.resolve(input),
    );
    function Reloaded() {
      const [start, setStart] = useState(SAVED);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setStart(next);
            }}
          >
            read again
          </button>
          <CalibrateForm
            start={start}
            locate={() => Promise.resolve(undefined)}
            lookUpCity={() => Promise.resolve({ kind: "unavailable" })}
            saveCalibration={save}
            onSaved={vi.fn()}
          />
        </>
      );
    }
    render(<Reloaded />);
    return { save, user: userEvent.setup() };
  }

  it("shows what the page loads when it reads again (#2285)", async () => {
    const { user } = renderReloading({
      from: "profile",
      units: { temp: "f", distance: "mi" },
      thermalLevel: -1,
      place: { label: "Bend, OR, United States", lat: 44.06, lng: -121.31 },
    });

    await user.click(screen.getByRole("button", { name: "read again" }));

    expect(screen.getByLabelText(/^Run a little cold/u)).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "Fahrenheit" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "miles" })).toBeChecked();
    expect(document.querySelector("[data-part='city-chip']")).toHaveTextContent(
      "Bend, OR, United States",
    );
  });

  it("still sends only the answer once the page has read the same place again (#2285)", async () => {
    const { user, save } = renderReloading({
      ...SAVED,
      place: { label: "Duluth, MN, United States", lat: 46.79, lng: -92.1 },
    });

    await user.click(screen.getByRole("button", { name: "read again" }));
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({ data: { thermalLevel: 1 } });
  });

  it("sends only a changed answer once the page has read the same place again (#2284)", async () => {
    const { user, save } = renderReloading({
      ...SAVED,
      place: { label: "Duluth, MN, United States", lat: 46.79, lng: -92.1 },
    });

    await user.click(screen.getByRole("button", { name: "read again" }));
    await user.click(screen.getByLabelText(/^Run a little warm/u));
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({ data: { thermalLevel: -1 } });
  });

  it("sends only a changed answer once the page has read newer units (#2284)", async () => {
    // Units saved elsewhere since this page was kept: sending the form's
    // first ones back as a change would undo that save.
    const { user, save } = renderReloading({
      ...SAVED,
      units: { temp: "f", distance: "mi" },
    });

    await user.click(screen.getByRole("button", { name: "read again" }));
    await user.click(screen.getByLabelText(/^Run a little warm/u));
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({ data: { thermalLevel: -1 } });
  });

  it("keeps an answer the runner has changed when the page reads another field again (#2285)", async () => {
    const { user, save } = renderReloading({
      ...SAVED,
      units: { temp: "f", distance: "mi" },
    });

    await user.click(screen.getByLabelText(/^Run a little warm/u));
    await user.click(screen.getByRole("button", { name: "read again" }));

    expect(screen.getByLabelText(/^Run a little warm/u)).toBeChecked();
    expect(screen.getByRole("radio", { name: "Fahrenheit" })).toBeChecked();
    await user.click(saveButton());
    expect(save).toHaveBeenCalledWith({ data: { thermalLevel: -1 } });
  });

  it("sends only the answer when nothing else changed, so the saved units and place stay", async () => {
    const { user, save, onSaved } = renderForm({ start: SAVED });

    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({ data: { thermalLevel: 1 } });
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledOnce();
    });
  });

  it("sends a changed answer and a changed unit, and nothing it did not change", async () => {
    const { user, save } = renderForm({ start: SAVED });

    await user.click(screen.getByLabelText(/^Run a little warm/u));
    await user.click(screen.getByRole("radio", { name: "Fahrenheit" }));
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({
      data: { thermalLevel: -1, tempUnit: "f" },
    });
  });

  it("sends a changed distance unit alone", async () => {
    const { user, save } = renderForm({ start: SAVED });

    await user.click(screen.getByRole("radio", { name: "miles" }));
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({
      data: { thermalLevel: 1, distanceUnit: "mi" },
    });
  });

  it("sends a new place found in place of the saved one", async () => {
    const { user, save } = renderForm({
      start: SAVED,
      lookUpCity: () => Promise.resolve(FOUND),
    });

    await user.click(
      screen.getByRole("button", {
        name: "Remove Duluth, MN, United States",
      }),
    );
    await user.type(screen.getByLabelText("Where you run"), "Minneapolis");
    await user.click(screen.getByRole("button", { name: "Find" }));
    await user.click(await screen.findByRole("button", { name: "Use this" }));
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({
      data: {
        thermalLevel: 1,
        cityLabel: "Minneapolis, MN, United States",
        lat: 44.98,
        lng: -93.27,
        stamp: "a-stamp",
      },
    });
  });

  it("keeps the saved place when the chip is removed and the field left blank", async () => {
    const { user, save } = renderForm({ start: SAVED });

    await user.click(
      screen.getByRole("button", {
        name: "Remove Duluth, MN, United States",
      }),
    );
    await user.click(saveButton());

    // Every place field is empty, so nothing of the place is sent.
    expect(save).toHaveBeenCalledWith({
      data: {
        thermalLevel: 1,
        cityLabel: undefined,
        lat: undefined,
        lng: undefined,
        stamp: undefined,
      },
    });
  });

  it("sends the browser's location in place of the saved place", async () => {
    const { user, save } = renderForm({
      start: SAVED,
      locate: () => Promise.resolve({ lat: 44.98, lng: -93.27 }),
    });

    await user.click(
      screen.getByRole("button", {
        name: "Remove Duluth, MN, United States",
      }),
    );
    await user.click(locateButton());
    await screen.findByRole("button", { name: "Remove your location" });
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({
      data: {
        thermalLevel: 1,
        cityLabel: undefined,
        lat: 44.98,
        lng: -93.27,
        stamp: undefined,
      },
    });
  });

  it("refuses a typed city nobody found, where no place was saved", async () => {
    const { user, save } = renderForm({
      start: { ...SAVED, place: undefined },
    });

    await user.type(screen.getByLabelText("Where you run"), "Duluth");
    await user.click(saveButton());

    expect(save).not.toHaveBeenCalled();
    expect(
      await screen.findAllByText("Press Find, or clear the field to skip."),
    ).not.toHaveLength(0);
  });

  it("starts on no answer for a runner who never gave one", () => {
    renderForm({ start: { ...SAVED, thermalLevel: undefined } });

    for (const radio of screen.getAllByRole("radio")) {
      if (radio.getAttribute("name") === "thermalLevel") {
        expect(radio).not.toBeChecked();
      }
    }
    expect(screen.getByLabelText(/^Run a little cold/u)).not.toBeChecked();
  });
});
