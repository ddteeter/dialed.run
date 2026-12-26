import { notifyManager } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { READ_DEADLINE_S } from "../../src/lib/contracts";
import {
  GarmentForm,
  type GarmentFormProps,
} from "../../src/modules/closet/components/GarmentForm";
import type { GarmentLink } from "../../src/modules/closet/components/link-fill";
import type {
  LinkFill,
  ReadState,
} from "../../src/modules/enrichment/link-reads";
import { keepAsPicked } from "../photo-steps";

/**
 * F opened from a pasted link (Design 390.2–390.3): what the read fills,
 * the FROM LINK tag and its teal edge, "Waiting for the page", the poll
 * and where it stops, and the one band a miss shows. On a clock the test
 * owns: the poll is every two seconds and the deadline two minutes.
 */

const LINK = "https://shop.example.com/merino-half-zip";
const WAITING = "Waiting for the page";
const MISSED_SAID =
  "Couldn't read the page. Fill in the rest yourself. The link stays on the piece.";
const TAGGED_CLASS =
  "relative flex flex-col [&_.field-box:not([data-invalid])]:border-dialed-text";
const UNTAGGED_CLASS = "relative flex flex-col";

const FULL: LinkFill = {
  name: "Merino half-zip",
  brand: "Harrier",
  category: "top",
  type: "halfZip",
  layer: "base",
  weight: "light",
  fabric: "merino",
  windResistant: true,
  waterResistant: false,
};

type Poll = NonNullable<GarmentLink["poll"]>;
type Answer = Awaited<ReturnType<Poll>>;

/**
 * TanStack Query tells the form about an answer from a `setTimeout(…, 0)`,
 * which on a fake clock waits for the next move; a microtask lands it in
 * the move that brought it, as the real clock would within a frame.
 */
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
  notifyManager.setScheduler(queueMicrotask);
});

afterEach(() => {
  notifyManager.setScheduler((callback) => {
    globalThis.setTimeout(callback, 0);
  });
  vi.useRealTimers();
});

/**
 * Moves the clock, and lets what it wakes land, half a second at a time:
 * React renders what a poll's answer changed only once the `act()` around
 * the move ends, so one long move would run every ask in it before the
 * form had seen the first answer.
 */
async function elapse(ms: number): Promise<void> {
  let left = ms;
  do {
    const step = Math.min(left, 500);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(step);
    });
    left -= step;
  } while (left > 0);
}

function typist() {
  return userEvent.setup({
    advanceTimers: (ms) => {
      vi.advanceTimersByTime(ms);
    },
  });
}

/**
A poll that answers each ask with the next answer, and the last one after that.
*/
function polling(...answers: Answer[]) {
  return vi.fn<Poll>(() => {
    const next = answers.length > 1 ? answers.shift() : answers[0];
    return next === undefined
      ? Promise.reject(new Error("no answer"))
      : Promise.resolve(next);
  });
}

function answer(state: ReadState, values: LinkFill = {}): Answer {
  return { state, values };
}

function renderLinked(
  link: GarmentLink | undefined,
  overrides: Partial<GarmentFormProps> = {},
) {
  const save = vi.fn<GarmentFormProps["save"]>(() =>
    Promise.resolve({ id: "01ITEM" }),
  );
  const form = (opened: GarmentLink | undefined) => (
    <GarmentForm
      heading="Add a garment"
      tempUnit="c"
      save={save}
      onSaved={() => Promise.resolve()}
      submitLabel="Add to closet"
      pendingLabel="Adding"
      successMessage="Added to your closet."
      photo={{
        upload: () => Promise.resolve({ ok: true }),
        remove: () => Promise.resolve(),
        renderStep: keepAsPicked,
      }}
      initial={{ productUrl: LINK }}
      link={opened}
      {...overrides}
    />
  );
  const view = render(form(link));
  return {
    save,
    relink: (next: GarmentLink) => {
      view.rerender(form(next));
    },
  };
}

function wrapperOf(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>("[data-part='link-field']");
}

/**
Whether a field carries FROM LINK, read off its wrapper.
*/
function isTagged(element: HTMLElement): boolean {
  const wrapper = wrapperOf(element);
  return (
    wrapper?.dataset.state === "from-link" &&
    wrapper.textContent.startsWith("From link")
  );
}

const nameBox = () => screen.getByLabelText("Model / name");
const brandBox = () => screen.getByLabelText("Brand");
const linkBox = () =>
  screen.getByRole("textbox", { name: "Product link, optional" });
const select = (label: string) => screen.getByLabelText(label);
function firstOption(label: string): string | undefined {
  const element = select(label);
  if (!(element instanceof HTMLSelectElement)) {
    throw new TypeError(`${label} is not a select`);
  }
  return element.options[0]?.textContent;
}
const typeChip = (name: string) => screen.getByRole("radio", { name });
const check = (name: string) => screen.getByRole("checkbox", { name });
const band = () => document.querySelector("[data-part='read-missed']");
const status = () => screen.getByRole("status");
const reading = () => document.querySelector("[data-part='reading']");

describe("F's afterSubmit (Design 392)", () => {
  it("puts what it is handed under the submit, inside the form", () => {
    renderLinked(undefined, {
      afterSubmit: <button type="button">Remove draft</button>,
    });
    const submit = screen.getByRole("button", { name: "Add to closet" });
    const after = screen.getByRole("button", { name: "Remove draft" });
    expect(
      submit.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(after.closest("form")).toBe(submit.closest("form"));
  });
});

describe("F opened from a read that filled", () => {
  it("fills every field the link states, each tagged FROM LINK with the teal edge", () => {
    renderLinked({ readId: "R1", state: "filled", values: FULL });

    expect(nameBox()).toHaveValue("Merino half-zip");
    expect(brandBox()).toHaveValue("Harrier");
    expect(select("Category")).toHaveValue("top");
    expect(typeChip("Half-zip")).toBeChecked();
    expect(select("Layer")).toHaveValue("base");
    expect(select("Weight")).toHaveValue("light");
    expect(select("Fabric")).toHaveValue("merino");
    expect(check("Wind resistant")).toBeChecked();
    expect(check("Water resistant")).not.toBeChecked();

    for (const field of [
      nameBox(),
      brandBox(),
      select("Category"),
      typeChip("Half-zip"),
      select("Layer"),
      select("Weight"),
      select("Fabric"),
      check("Wind resistant"),
      check("Water resistant"),
    ]) {
      expect(isTagged(field)).toBe(true);
      expect(wrapperOf(field)?.className).toBe(TAGGED_CLASS);
    }
  });

  it("never tags size, colour or visibility, which a link never fills", () => {
    renderLinked({ readId: "R1", state: "filled", values: FULL });

    expect(wrapperOf(screen.getByLabelText("Size"))).toBeNull();
    expect(wrapperOf(screen.getByLabelText("Colorway"))).toBeNull();
    expect(wrapperOf(screen.getByRole("radio", { name: "Black" }))).toBeNull();
    expect(wrapperOf(screen.getByRole("radio", { name: "Hi-viz" }))).toBeNull();
  });

  it("leaves a field the link did not state untagged and empty", () => {
    renderLinked({
      readId: "R1",
      state: "filled",
      values: { name: "Merino half-zip" },
    });

    expect(isTagged(nameBox())).toBe(true);
    expect(isTagged(brandBox())).toBe(false);
    expect(wrapperOf(brandBox())?.className).toBe(UNTAGGED_CLASS);
    expect(wrapperOf(brandBox())?.hasAttribute("data-state")).toBe(false);
    expect(brandBox()).toHaveValue("");
    expect(brandBox()).not.toHaveAttribute("placeholder");
  });

  it("keeps a value F opened with, which the link does not fill over", () => {
    renderLinked(
      {
        readId: "R1",
        state: "filled",
        values: { name: "Theirs", brand: "Harrier" },
      },
      { initial: { productUrl: LINK, name: "Given" } },
    );

    expect(nameBox()).toHaveValue("Given");
    expect(isTagged(nameBox())).toBe(false);
    expect(brandBox()).toHaveValue("Harrier");
  });

  it("starts no timer for a read that has already answered", async () => {
    renderLinked({
      readId: "R1",
      state: "filled",
      values: FULL,
      poll: polling(answer("filled")),
    });

    await elapse(0);

    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops the tag when the runner changes the field, keeping their focus", async () => {
    renderLinked({ readId: "R1", state: "filled", values: FULL });
    const user = typist();
    const box = nameBox();

    await user.type(box, "!");

    expect(nameBox()).toBe(box);
    expect(box).toHaveFocus();
    expect(box).toHaveValue("Merino half-zip!");
    expect(isTagged(box)).toBe(false);
    expect(isTagged(brandBox())).toBe(true);
    expect(isTagged(typeChip("Half-zip"))).toBe(true);
  });

  it("drops a select's tag when the runner picks another", async () => {
    renderLinked({ readId: "R1", state: "filled", values: FULL });
    const user = typist();

    await user.selectOptions(select("Fabric"), "cotton");
    await user.click(check("Wind resistant"));

    expect(isTagged(select("Fabric"))).toBe(false);
    expect(isTagged(check("Wind resistant"))).toBe(false);
    expect(isTagged(select("Weight"))).toBe(true);
  });

  it("clears the type and its tag when the runner changes the category", async () => {
    renderLinked({ readId: "R1", state: "filled", values: FULL });
    const user = typist();

    await user.selectOptions(select("Category"), "bottom");

    expect(isTagged(select("Category"))).toBe(false);
    expect(screen.queryByRole("radio", { name: "Half-zip" })).toBeNull();
    const chips = screen.getAllByRole("radio", { name: /Shorts|Tights/u });
    for (const chip of chips) {
      expect(chip).not.toBeChecked();
      expect(isTagged(chip)).toBe(false);
    }
  });

  it("drops a type that is not the stated category's", () => {
    renderLinked({
      readId: "R1",
      state: "filled",
      values: { category: "top", type: "shorts" },
    });

    expect(select("Category")).toHaveValue("top");
    expect(isTagged(select("Category"))).toBe(true);
    expect(
      screen.queryByRole("radio", { checked: true, name: "Shorts" }),
    ).toBeNull();
    for (const chip of screen.getAllByRole("radio")) {
      expect(isTagged(chip)).toBe(false);
    }
  });

  it("fills the category before the type, whichever the read names first", () => {
    renderLinked({
      readId: "R1",
      state: "filled",
      values: { type: "shorts", category: "bottom" },
    });

    expect(select("Category")).toHaveValue("bottom");
    expect(typeChip("Shorts")).toBeChecked();
    expect(isTagged(typeChip("Shorts"))).toBe(true);
  });

  it("leads with the link, without [READING] or a band, and keeps it once", () => {
    renderLinked({ readId: "R1", state: "filled", values: FULL });

    expect(linkBox()).toHaveValue(LINK);
    expect(
      screen.getAllByRole("textbox", { name: "Product link, optional" }),
    ).toHaveLength(1);
    const form = linkBox().closest("form");
    const first = form?.querySelector("input, select");
    expect(first).toBe(linkBox());
    expect(reading()).toBeNull();
    expect(band()).toBeNull();
    expect(status()).toHaveTextContent("");
  });

  it("gives the leading link no hint, since its read needs no brand or model", () => {
    renderLinked({ readId: "R1", state: "filled", values: FULL });

    expect(linkBox()).not.toHaveAccessibleDescription();
    expect(screen.queryByText(/Needs a brand and model/)).toBeNull();
  });
});

describe("F while the page is read", () => {
  it("shows [READING] on the link and waits in every empty field it may fill", () => {
    renderLinked({ readId: "R1", state: "pending", values: {} });

    expect(reading()).toHaveTextContent(/^\[Reading\]$/u);
    const row = wrapperless(linkBox());
    expect(within(row).getByText("Reading")).toBeVisible();
    expect(nameBox()).toHaveAttribute("placeholder", WAITING);
    expect(brandBox()).toHaveAttribute("placeholder", WAITING);
    for (const label of ["Layer", "Weight", "Fabric"]) {
      expect(firstOption(label)).toBe(WAITING);
    }
    // Size, colour and visibility never fill, so they never wait.
    expect(screen.getByLabelText("Size")).not.toHaveAttribute("placeholder");
    expect(band()).toBeNull();
  });

  it("does not wait in a field the runner emptied, which is theirs now", async () => {
    renderLinked({ readId: "R1", state: "pending", values: {} });
    const user = typist();

    await user.type(nameBox(), "x");
    await user.clear(nameBox());

    expect(nameBox()).not.toHaveAttribute("placeholder");
    expect(brandBox()).toHaveAttribute("placeholder", WAITING);
  });

  it("asks at once and every two seconds, filling only what is untouched and empty", async () => {
    const poll = polling(
      answer("pending"),
      answer("filled", {
        name: "Merino half-zip",
        brand: "Harrier",
        fabric: "merino",
      }),
    );
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });
    const user = typist();
    await user.type(brandBox(), "Mine");

    await elapse(0);
    expect(poll).toHaveBeenCalledTimes(1);
    expect(poll).toHaveBeenLastCalledWith({ data: { readId: "R1" } });
    await elapse(1999);
    expect(poll).toHaveBeenCalledTimes(1);
    await elapse(1);

    expect(poll).toHaveBeenCalledTimes(2);
    expect(nameBox()).toHaveValue("Merino half-zip");
    expect(isTagged(nameBox())).toBe(true);
    expect(brandBox()).toHaveValue("Mine");
    expect(isTagged(brandBox())).toBe(false);
    expect(select("Fabric")).toHaveValue("merino");
    expect(reading()).toBeNull();
    expect(nameBox()).not.toHaveAttribute("placeholder");
  });

  it("leaves the category alone once the runner has picked a type", async () => {
    const poll = polling(
      answer("pending"),
      answer("filled", {
        category: "bottom",
        type: "shorts",
        name: "Split short",
      }),
    );
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });
    const user = typist();
    await user.click(typeChip("Tee"));

    await elapse(2000);

    expect(nameBox()).toHaveValue("Split short");
    expect(select("Category")).toHaveValue("top");
    expect(isTagged(select("Category"))).toBe(false);
    expect(typeChip("Tee")).toBeChecked();
  });

  it("fills only what the read states, and nothing for what it leaves out", async () => {
    const poll = polling(answer("filled", { brand: "Harrier" }));
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });

    await elapse(0);

    expect(brandBox()).toHaveValue("Harrier");
    expect(isTagged(brandBox())).toBe(true);
    expect(isTagged(nameBox())).toBe(false);
    expect(isTagged(select("Weight"))).toBe(false);
    const chips = screen.getAllByRole("radio", { name: /Tee|Half-zip/u });
    for (const chip of chips) {
      expect(isTagged(chip)).toBe(false);
    }
  });

  it("stops asking once the read is filled", async () => {
    const poll = polling(answer("filled", { name: "Tee" }));
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });

    await elapse(20_000);

    expect(poll).toHaveBeenCalledTimes(1);
    expect(nameBox()).toHaveValue("Tee");
    // Nothing left waiting: neither the next ask nor the deadline.
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops asking once the read is missed, and shows the band", async () => {
    const poll = polling(answer("pending"), answer("missed"));
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });

    await elapse(20_000);

    expect(poll).toHaveBeenCalledTimes(2);
    expect(band()).not.toBeNull();
    expect(reading()).toBeNull();
  });

  it("keeps asking through a poll that fails", async () => {
    const poll = vi
      .fn<Poll>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(answer("filled", { name: "Tee" }));
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });

    await elapse(0);
    expect(nameBox()).toHaveValue("");
    // A failed ask is not asked again sooner: the next is the poll's own.
    await elapse(1500);
    expect(poll).toHaveBeenCalledTimes(1);
    await elapse(500);

    expect(poll).toHaveBeenCalledTimes(2);
    expect(nameBox()).toHaveValue("Tee");
  });

  it("keeps the miss when the first answer lands after the deadline", async () => {
    // One slow ask, still on its way at the two-minute mark, that then
    // says "pending": the read is a miss by then, and stays one.
    const poll = vi.fn<Poll>(
      () =>
        new Promise((resolve) => {
          globalThis.setTimeout(
            () => {
              resolve(answer("pending"));
            },
            READ_DEADLINE_S * 1000 + 1000,
          );
        }),
    );
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });

    await elapse(READ_DEADLINE_S * 1000 + 5000);

    expect(band()).not.toBeNull();
    expect(reading()).toBeNull();
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("asks after a new read at once when F is handed one", async () => {
    const poll = polling(answer("pending"));
    const { relink } = renderLinked({
      readId: "R1",
      state: "pending",
      values: {},
      poll,
    });
    await elapse(0);
    expect(poll).toHaveBeenLastCalledWith({ data: { readId: "R1" } });

    relink({ readId: "R2", state: "pending", values: {}, poll });
    await elapse(0);

    expect(poll).toHaveBeenCalledTimes(2);
    expect(poll).toHaveBeenLastCalledWith({ data: { readId: "R2" } });
  });

  it("stops at the deadline, two minutes after F opened, as a miss", async () => {
    const poll = polling(answer("pending"));
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });

    await elapse(READ_DEADLINE_S * 1000 - 1);
    expect(band()).toBeNull();
    expect(reading()).not.toBeNull();
    // Every two seconds, counted from each answer: about sixty asks.
    const asked = poll.mock.calls.length;
    expect(asked).toBeGreaterThanOrEqual(READ_DEADLINE_S / 2 - 1);
    expect(asked).toBeLessThanOrEqual(READ_DEADLINE_S / 2 + 1);

    await elapse(1);
    expect(band()).not.toBeNull();
    expect(reading()).toBeNull();
    expect(nameBox()).not.toHaveAttribute("placeholder");
    // An ask due at the same instant may still go; none after it.
    const atDeadline = poll.mock.calls.length;
    expect(atDeadline - asked).toBeLessThanOrEqual(1);
    await elapse(10_000);
    expect(poll.mock.calls).toHaveLength(atDeadline);
  });

  it("shows no band at the deadline when the read had filled something", async () => {
    const poll = polling(answer("pending", { name: "Tee" }));
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });

    await elapse(READ_DEADLINE_S * 1000);

    expect(nameBox()).toHaveValue("Tee");
    expect(reading()).toBeNull();
    expect(band()).toBeNull();
  });

  it.each([
    ["no read id", { poll: polling(answer("filled", { name: "Tee" })) }],
    ["no poll", { readId: "R1" }],
  ])(
    "asks nothing with %s, and still ends at the deadline",
    async (_case, given) => {
      const link: GarmentLink = { state: "pending", values: {}, ...given };
      renderLinked(link);

      await elapse(10_000);
      expect(nameBox()).toHaveValue("");
      expect(link.poll ?? vi.fn()).not.toHaveBeenCalled();
      expect(reading()).not.toBeNull();
      // The deadline alone: no ask is scheduled.
      expect(vi.getTimerCount()).toBe(1);
      await elapse(READ_DEADLINE_S * 1000);
      expect(band()).not.toBeNull();
    },
  );

  it("saves while the page is still being read", async () => {
    const poll = polling(answer("pending"));
    const { save } = renderLinked({
      readId: "R1",
      state: "pending",
      values: {},
      poll,
    });
    const user = typist();
    await user.type(nameBox(), "Half zip");
    await user.click(typeChip("Half-zip"));

    await user.click(screen.getByRole("button", { name: "Add to closet" }));
    await elapse(0);

    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      name: "Half zip",
      category: "top",
      type: "halfZip",
      productUrl: LINK,
    });
    expect(reading()).not.toBeNull();
  });

  it("saves a switch the read may still answer as unstated, and one the runner set as set", async () => {
    const { save } = renderLinked({
      readId: "R1",
      state: "pending",
      values: {},
      poll: polling(answer("pending")),
    });
    const user = typist();
    await user.type(nameBox(), "Half zip");
    await user.click(typeChip("Half-zip"));
    await user.click(check("Water resistant"));

    await user.click(screen.getByRole("button", { name: "Add to closet" }));
    await elapse(0);

    const garment = save.mock.calls[0]?.[0];
    expect(garment).not.toHaveProperty("windResistant");
    expect(garment).toMatchObject({ waterResistant: true });
  });

  it("saves the switches as they stand once the read has answered", async () => {
    const { save } = renderLinked({
      readId: "R1",
      state: "filled",
      values: {},
    });
    const user = typist();
    await user.type(nameBox(), "Half zip");
    await user.click(typeChip("Half-zip"));

    await user.click(screen.getByRole("button", { name: "Add to closet" }));
    await elapse(0);

    expect(save.mock.calls[0]?.[0]).toMatchObject({
      windResistant: false,
      waterResistant: false,
    });
  });

  it("lets the read go once the runner changes the link: no more asking, filling or waiting", async () => {
    const poll = polling(answer("pending"), answer("filled", FULL));
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });
    await elapse(0);
    const asked = poll.mock.calls.length;
    const user = typist();

    await user.type(linkBox(), "-jacket");
    await elapse(10_000);

    expect(poll).toHaveBeenCalledTimes(asked);
    expect(reading()).toBeNull();
    expect(nameBox()).toHaveValue("");
    expect(nameBox()).not.toHaveAttribute("placeholder");
    expect(band()).toBeNull();
  });

  it("shows no band at the deadline for a link the runner changed", async () => {
    renderLinked({
      readId: "R1",
      state: "pending",
      values: {},
      poll: polling(answer("pending")),
    });
    const user = typist();

    await user.type(linkBox(), "-jacket");
    await elapse(READ_DEADLINE_S * 1000);

    expect(band()).toBeNull();
  });

  it("fills nothing from an answer already on its way when the link changed", async () => {
    const inFlight = Promise.withResolvers<Answer>();
    const poll = vi.fn<Poll>(() => inFlight.promise);
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });
    await elapse(0);
    expect(poll).toHaveBeenCalledTimes(1);
    const user = typist();
    await user.type(linkBox(), "-jacket");

    inFlight.resolve(answer("filled", FULL));
    await elapse(0);

    expect(nameBox()).toHaveValue("");
  });
});

describe("F when the read missed", () => {
  it("shows one band above the fields, in the ruling's words, and says it", async () => {
    renderLinked({ state: "missed", values: {} });
    await elapse(0);

    const shown = band();
    expect(shown).toHaveTextContent(
      /^Couldn't read the pageFill in the rest yourself\. The link stays on the piece\.$/u,
    );
    expect(shown).not.toHaveAttribute("role");
    expect(shown?.querySelector("button")).toBeNull();
    expect(document.querySelectorAll("[data-part='read-missed']")).toHaveLength(
      1,
    );
    expect(linkBox().closest("form")?.firstElementChild).toBe(shown);
    expect(status()).toHaveTextContent(MISSED_SAID);
    expect(linkBox()).toHaveValue(LINK);
  });

  it("opens with it for a link that was never read", async () => {
    renderLinked({ state: "unread", values: {} });
    await elapse(0);

    expect(band()).not.toBeNull();
    expect(status()).toHaveTextContent(MISSED_SAID);
    expect(nameBox()).not.toHaveAttribute("placeholder");
  });

  it("says a link that is not allowed on its field, with no band saying it stays (#2292)", async () => {
    renderLinked({ state: "unread", values: {}, isDenied: true });
    await elapse(0);

    expect(band()).toBeNull();
    expect(status()).not.toHaveTextContent(MISSED_SAID);
    expect(linkBox()).toHaveAttribute("aria-invalid", "true");
    expect(linkBox()).toHaveAccessibleDescription(
      /That link isn't allowed here\. Remove it to save the rest\./u,
    );
  });

  it("shows no band for a read that missed on a link not allowed since (#2292)", async () => {
    renderLinked({ readId: "R1", state: "missed", values: {}, isDenied: true });
    await elapse(0);

    expect(band()).toBeNull();
    expect(linkBox()).toHaveAttribute("aria-invalid", "true");
  });

  it("opens a link that is allowed with nothing said on its field", async () => {
    renderLinked({ state: "unread", values: {} });
    await elapse(0);

    expect(linkBox()).not.toHaveAttribute("aria-invalid");
  });

  it("opens Edit with its stored errors, whatever its link (#2292)", async () => {
    renderLinked(undefined, {
      stored: {
        errors: {
          productUrl:
            "That link isn't allowed here. Remove it to save the rest.",
        },
        placeholders: {},
      },
    });
    await elapse(0);

    expect(linkBox()).toHaveAttribute("aria-invalid", "true");
  });

  it("leaves focus where the runner is when it appears", async () => {
    const poll = polling(answer("missed"));
    renderLinked({ readId: "R1", state: "pending", values: {}, poll });
    const user = typist();
    await user.click(brandBox());

    await elapse(0);

    expect(band()).not.toBeNull();
    expect(brandBox()).toHaveFocus();
    expect(status()).toHaveTextContent(MISSED_SAID);
  });

  it("shows no band for a read that filled anything", () => {
    renderLinked({ readId: "R1", state: "missed", values: { name: "Tee" } });

    expect(band()).toBeNull();
    expect(isTagged(nameBox())).toBe(true);
  });
});

describe("F by hand", () => {
  it("has no link lead, no tags and no band, and the link where it was", () => {
    renderLinked(undefined, { initial: undefined });

    expect(document.querySelector("[data-part='link-field']")).toBeNull();
    expect(band()).toBeNull();
    expect(reading()).toBeNull();
    const form = linkBox().closest("form");
    expect(form?.querySelector("input, select")).toBe(select("Category"));
    expect(linkBox()).toHaveValue("");
    expect(linkBox()).toHaveAccessibleDescription(
      "We'll read the shop's page for what it's made of. Needs a brand and model.",
    );
    expect(nameBox()).not.toHaveAttribute("placeholder");
  });
});

/**
The box's row, where [READING] sits beside it.
*/
function wrapperless(element: HTMLElement): HTMLElement {
  const row = element.closest<HTMLElement>("[data-part='field-row']");
  if (row === null) throw new Error("the link has no row");
  return row;
}
