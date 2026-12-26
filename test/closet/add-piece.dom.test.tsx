import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import {
  AddPiece,
  type AddPieceProps,
} from "../../src/modules/closet/components/AddPiece";
import { ulidSchema } from "../../src/lib/ids";
import { SECONDARY_PILL } from "../../src/ui";
import type { LinkRead } from "../../src/modules/enrichment/link-reads";
import { withBell } from "../modules/feed-fixtures";
import { keepAsPicked } from "../photo-steps";

/**
 * The closet's add, link first (Design 390.1): the first step's paste and
 * its three ways on, and what each answer of the read opens F with.
 */

const MISSED =
  "Couldn't read the page. Fill in the rest yourself. The link stays on the piece.";

/**
The first step's refusal: at this step there is nothing else to save yet.
*/
const DENIED_HERE =
  "That link isn't allowed here. Try a different one, or add the piece by hand.";

type Read = AddPieceProps["read"];
type Poll = AddPieceProps["poll"];

function renderAdd(read: Read, poll: Poll = vi.fn<Poll>()) {
  const save = vi.fn<AddPieceProps["form"]["save"]>(() =>
    Promise.resolve({ id: "01ITEM" }),
  );
  const change = vi.fn<AddPieceProps["form"]["change"]>(() =>
    Promise.resolve(),
  );
  render(
    <AddPiece
      read={read}
      poll={poll}
      zone={{ homeZone: "America/Chicago" }}
      several={<a href="#several">Paste several links</a>}
      form={{
        heading: "Add a piece",
        back: <a href="#closet">Closet</a>,
        tempUnit: "c",
        save,
        change,
        onSaved: () => Promise.resolve(),
        submitLabel: "Add to closet",
        pendingLabel: "Adding",
        successMessage: "Added to your closet.",
        photo: {
          upload: () => Promise.resolve({ ok: true }),
          remove: () => Promise.resolve(),
          renderStep: keepAsPicked,
        },
      }}
    />,
  );
  return { save, change };
}

function reading(answer: LinkRead) {
  return vi.fn<Read>(() => Promise.resolve(answer));
}

const pasteBox = () => screen.getByLabelText("Paste a product link");
const continuePill = () => screen.getByRole("button", { name: "Continue" });
const linkBox = () =>
  screen.findByRole("textbox", { name: "Product link, optional" });
const band = () => document.querySelector("[data-part='read-missed']");

async function paste(value: string) {
  const user = userEvent.setup();
  await user.type(pasteBox(), value);
  await user.click(continuePill());
  return user;
}

describe("the first step", () => {
  it("leads with the link, its hint, Continue, and the two other ways on", () => {
    renderAdd(vi.fn<Read>());

    expect(
      screen.getByRole("heading", { level: 1, name: "Add a piece" }),
    ).toBeVisible();
    expect(pasteBox()).toHaveAttribute("type", "url");
    expect(pasteBox()).toHaveAttribute("placeholder", "https://");
    expect(pasteBox()).toHaveAccessibleDescription(
      "We fill in what the store page says. You set the size and color.",
    );
    expect(continuePill()).toHaveAttribute("type", "submit");
    expect(screen.getByRole("button", { name: "Add by hand" })).toHaveAttribute(
      "type",
      "button",
    );
    expect(
      screen.getByRole("link", { name: "Paste several links" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Closet" })).toBeVisible();
    expect(screen.queryByLabelText("Model / name")).toBeNull();
  });

  it("draws Add by hand as the secondary pill", () => {
    renderAdd(vi.fn<Read>());

    expect(screen.getByRole("button", { name: "Add by hand" })).toHaveClass(
      "target",
      ...SECONDARY_PILL.split(" "),
    );
  });

  it("submits through its own handler, never the browser's", async () => {
    renderAdd(vi.fn<Read>());
    let prevented: boolean | undefined;
    const watch = (event: Event) => {
      prevented = event.defaultPrevented;
    };
    document.addEventListener("submit", watch);
    try {
      await userEvent.setup().click(continuePill());
    } finally {
      document.removeEventListener("submit", watch);
    }

    expect(prevented).toBe(true);
  });

  it("says nothing on its way to F, which has its own status region", async () => {
    renderAdd(reading({ readId: "R1", state: "filled", values: {} }));
    const region = screen.getByRole("status");
    const said: string[] = [];
    const watcher = new MutationObserver(() => {
      said.push(region.textContent);
    });
    watcher.observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });

    await paste("https://shop.example.com/p");
    await linkBox();
    watcher.disconnect();

    expect(said.filter((sentence) => sentence !== "")).toStrictEqual([]);
  });

  it("opens today's F by hand, with no link and no read", async () => {
    const read = vi.fn<Read>();
    renderAdd(read);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Add by hand" }));

    expect(await linkBox()).toHaveValue("");
    expect(screen.getByLabelText("Category")).toHaveValue("top");
    expect(screen.queryByLabelText("Paste a product link")).toBeNull();
    expect(document.querySelector("[data-part='link-field']")).toBeNull();
    expect(band()).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    ["nothing", "", "That isn't a link. Paste the address of the shop's page."],
    [
      "not a link",
      "nope",
      "That isn't a link. Paste the address of the shop's page.",
    ],
    [
      "a dialed.run page",
      "dialed.run/closet",
      "That's a dialed.run page. Paste the address of the shop's page.",
    ],
  ])(
    "checks %s on Continue, in the save's words, before any read",
    async (_case, typed, sentence) => {
      const read = vi.fn<Read>();
      renderAdd(read);
      const user = userEvent.setup();
      if (typed !== "") await user.type(pasteBox(), typed);

      await user.click(continuePill());

      await waitFor(() => {
        expect(pasteBox()).toHaveAccessibleDescription(sentence);
      });
      expect(pasteBox()).toHaveAttribute("aria-invalid", "true");
      expect(read).not.toHaveBeenCalled();
    },
  );

  it("reads the link with its scheme, saying [CONTINUING] while it does", async () => {
    const held = Promise.withResolvers<LinkRead>();
    const read = vi.fn<Read>(() => held.promise);
    renderAdd(read);
    const pill = continuePill();

    await paste("janji.com/afo");

    expect(read).toHaveBeenCalledWith({
      data: { url: "https://janji.com/afo" },
    });
    expect(pill).toHaveAttribute("aria-busy", "true");
    expect(pill).toHaveAccessibleName("Continuing");
    held.resolve({ readId: "R1", state: "filled", values: { name: "Afo" } });

    expect(await linkBox()).toHaveValue("https://janji.com/afo");
    expect(screen.getByLabelText("Model / name")).toHaveValue("Afo");
  });

  it("keeps a denied link on the field, in the first step's words, and reads nothing more", async () => {
    renderAdd(reading({ state: "unread", reason: "denied" }));

    await paste("https://denied.example.com/p");

    await waitFor(() => {
      expect(pasteBox()).toHaveAccessibleDescription(DENIED_HERE);
    });
    expect(pasteBox()).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(DENIED_HERE);
    expect(
      screen.queryByRole("textbox", { name: "Product link, optional" }),
    ).toBeNull();
  });
});

describe("F from the first step", () => {
  it.each([
    ["a failed read", { state: "unread", reason: "failed" }],
    ["a link the read refused", { state: "unread", reason: "not-a-link" }],
  ] as const)(
    "opens on %s with the link kept and the miss band",
    async (_case, answer) => {
      renderAdd(reading(answer));

      await paste("https://shop.example.com/p");

      expect(await linkBox()).toHaveValue("https://shop.example.com/p");
      expect(band()).not.toBeNull();
      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent(MISSED);
      });
    },
  );

  it("opens over the runner's count with the link kept, and when their reads come back", async () => {
    // 8:00 AM in Chicago, 2026-12-01; the window ends at 8:00 PM.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 11, 1, 14));
    const until = Date.UTC(2026, 11, 2, 2) / 1000;
    renderAdd(reading({ state: "unread", reason: "over-limit", until }));

    await paste("https://shop.example.com/p");

    expect(await linkBox()).toHaveValue("https://shop.example.com/p");
    expect(band()).toHaveTextContent(
      "Link limit reachedYou can try this link at 8:00 PM, or fill in the rest yourself.",
    );
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Link limit reached. You can try this link at 8:00 PM, or fill in the rest yourself.",
      );
    });
    vi.useRealTimers();
  });

  it("answers a lost connection with the form's band, and Try again asks again", async () => {
    const read = vi
      .fn<Read>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ readId: "R1", state: "filled", values: {} });
    renderAdd(read);

    const user = await paste("https://shop.example.com/p");
    const failed = await waitFor(() => {
      const shown = document.querySelector("[data-part='failure-band']");
      expect(shown).not.toBeNull();
      return shown;
    });
    expect(failed).toHaveTextContent(/^Nothing saved/u);
    expect(
      screen.queryByRole("textbox", { name: "Product link, optional" }),
    ).toBeNull();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await linkBox()).toHaveValue("https://shop.example.com/p");
    expect(read).toHaveBeenCalledTimes(2);
    expect(band()).toBeNull();
  });

  it("opens a pending read with [READING], and asks after it with the poll", async () => {
    const poll = vi.fn<Poll>(() =>
      Promise.resolve({ state: "filled", values: { brand: "Janji" } }),
    );
    renderAdd(reading({ readId: "R9", state: "pending", values: {} }), poll);

    await paste("https://shop.example.com/p");

    await waitFor(() => {
      expect(screen.getByLabelText("Brand")).toHaveValue("Janji");
    });
    expect(poll).toHaveBeenCalledWith({ data: { readId: "R9" } });
    expect(band()).toBeNull();
  });

  it("opens a read that missed with the band", async () => {
    renderAdd(reading({ readId: "R9", state: "missed", values: {} }));

    await paste("https://shop.example.com/p");

    expect(await linkBox()).toHaveValue("https://shop.example.com/p");
    expect(band()).not.toBeNull();
  });
});

describe("the add's key (#1409, design 325)", () => {
  it("saves with one key a mount, and resends it on Try again", async () => {
    const { save } = renderAdd(vi.fn<Read>());
    save.mockRejectedValueOnce(new Error("D1 is down"));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add by hand" }));
    await user.type(await screen.findByLabelText("Model / name"), "Plain tee");
    await user.click(screen.getByRole("radio", { name: "Half-zip" }));

    await user.click(screen.getByRole("button", { name: "Add to closet" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });

    const [first, retry] = save.mock.calls.map(([, key]) => key);
    expect(ulidSchema.safeParse(first).success).toBe(true);
    expect(retry).toBe(first);
  });
});

const name = () => screen.findByLabelText("Model / name");
const add = () => screen.getByRole("button", { name: "Add to closet" });

/**
F by hand as a half-zip named "Plain tee", and the first press made.
*/
async function pressedOnce(save: ReturnType<typeof renderAdd>["save"]) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Add by hand" }));
  await user.type(await name(), "Plain tee");
  await user.click(screen.getByRole("radio", { name: "Half-zip" }));
  await user.click(add());
  await waitFor(() => {
    expect(save).toHaveBeenCalledTimes(1);
  });
  // The band takes focus a moment after it is drawn: a key typed before
  // that would land on the field and the next on Try again.
  const again = await screen.findByRole("button", { name: "Try again" });
  await waitFor(() => {
    expect(again).toHaveFocus();
  });
  return user;
}

describe("an Add pressed again after one that got no answer (#2280)", () => {
  const LOST = new TypeError("Failed to fetch");

  it("follows the Add with an edit of the piece it answered, when the fields changed since", async () => {
    const { save, change } = renderAdd(vi.fn<Read>());
    save.mockRejectedValueOnce(LOST);
    const user = await pressedOnce(save);

    await user.type(await name(), " two");
    await user.click(add());

    await waitFor(() => {
      expect(change).toHaveBeenCalledTimes(1);
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(change).toHaveBeenCalledWith(
      "01ITEM",
      expect.objectContaining({ name: "Plain tee two" }),
    );
    expect(change.mock.calls[0]?.[1]).toStrictEqual(save.mock.calls[1]?.[0]);
  });

  it("makes no edit when the same fields are sent again", async () => {
    const { save, change } = renderAdd(vi.fn<Read>());
    save.mockRejectedValueOnce(LOST);
    const user = await pressedOnce(save);

    await user.click(add());

    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(change).not.toHaveBeenCalled();
  });

  it("makes no edit after an Add that was answered the first time", async () => {
    const { save, change } = renderAdd(vi.fn<Read>());
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add by hand" }));
    await user.type(await name(), "Plain tee");
    await user.click(screen.getByRole("radio", { name: "Half-zip" }));

    await user.click(add());

    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(change).not.toHaveBeenCalled();
  });

  it("edits when the fields are back at the first press's after another lost press sent others", async () => {
    const { save, change } = renderAdd(vi.fn<Read>());
    save.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST);
    const user = await pressedOnce(save);
    await user.type(await name(), "!");
    await user.click(add());
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });

    await user.type(await name(), "{Backspace}");
    await user.click(add());

    // Either lost press may be the one the key holds.
    await waitFor(() => {
      expect(change).toHaveBeenCalledWith(
        "01ITEM",
        expect.objectContaining({ name: "Plain tee" }),
      );
    });
  });

  it("says the save failed when the edit does, and edits again on the next press", async () => {
    const { save, change } = renderAdd(vi.fn<Read>());
    save.mockRejectedValueOnce(LOST);
    change.mockRejectedValueOnce(LOST);
    const user = await pressedOnce(save);
    await user.type(await name(), " two");

    await user.click(add());
    await waitFor(() => {
      expect(change).toHaveBeenCalledTimes(1);
    });
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(change).toHaveBeenCalledTimes(2);
    });
    expect(save).toHaveBeenCalledTimes(3);
  });
});

describe("F's selects after Add by hand, as a screen reader gets them", () => {
  /**
   * F renders on the client once the runner leaves the paste step, so no
   * option carries the `selected` attribute React writes only in server
   * HTML. The e2e transcripts read that attribute (Guidepup) and say "not
   * selected"; what a screen reader is given is the browser's selection,
   * the option's `selected` property, which these pin.
   */
  it.each([
    ["Category", "top", "Top"],
    ["Layer", "", "Not set"],
    ["Weight", "", "Not set"],
    ["Fabric", "", "Not set"],
  ])(
    "%s's chosen option is selected, through the property and the role",
    async (label, value, option) => {
      renderAdd(vi.fn<Read>());
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "Add by hand" }));
      const select = await screen.findByRole("combobox", { name: label });

      expect(select).toHaveValue(value);
      const chosen = within(select).getByRole("option", {
        name: option,
        selected: true,
      });
      expect(chosen).toHaveProperty("selected", true);
      expect(
        within(select).getAllByRole("option", { selected: true }),
      ).toStrictEqual([chosen]);
    },
  );
});

/**
 * F with or without its sheet framing (#1106), with a bell and a closet
 * that a page would draw.
 */
function renderInSheet(isInSheet: boolean) {
  render(
    withBell(
      <AddPiece
        read={vi.fn<Read>()}
        poll={vi.fn<Poll>()}
        zone={{ homeZone: "America/Chicago" }}
        form={{
          heading: "Add a piece",
          isInSheet,
          back: <a href="#closet">Closet</a>,
          tempUnit: "c",
          save: () => Promise.resolve({ id: "01ITEM" }),
          change: () => Promise.resolve(),
          onSaved: () => Promise.resolve(),
          submitLabel: "Add to closet",
          pendingLabel: "Adding",
          successMessage: "Added to your closet.",
          // A closet beside F, which a sheet still leaves out.
          rail: { nearby: {}, reread: () => Promise.resolve({}) },
          photo: {
            upload: () => Promise.resolve({ ok: true }),
            remove: () => Promise.resolve(),
            renderStep: keepAsPicked,
          },
        }}
      />,
    ),
  );
}

function sheetPrimary(): Element | null {
  return document.querySelector("[data-part='primary']");
}

describe("in a sheet, over A2 with an empty closet (#1106)", () => {
  it("draws no heading, back link or bell at the paste: the sheet's title and ✕ are those", () => {
    renderInSheet(true);

    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByRole("link", { name: "Closet" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Notifications" })).toBeNull();
    expect(sheetPrimary()).toHaveClass("flex", "flex-col", "gap-6");
    expect(sheetPrimary()).not.toHaveClass("mx-auto", "px-4", "py-8");
    expect(pasteBox()).toBeVisible();
  });

  it("opens F the same way, with no rail beside it", async () => {
    const user = userEvent.setup();
    renderInSheet(true);

    await user.click(screen.getByRole("button", { name: "Add by hand" }));

    expect(await screen.findByLabelText("Brand")).toBeVisible();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.queryByRole("link", { name: "Closet" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Notifications" })).toBeNull();
    expect(document.querySelector("[data-part='rail']")).toBeNull();
    expect(sheetPrimary()).toHaveClass("flex", "flex-col", "gap-6");
    expect(sheetPrimary()).not.toHaveClass("mx-auto");
  });

  it("is the page, with all of those, outside a sheet", async () => {
    const user = userEvent.setup();
    renderInSheet(false);

    expect(
      screen.getByRole("heading", { level: 1, name: "Add a piece" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Closet" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeVisible();
    expect(sheetPrimary()).toHaveClass("mx-auto", "px-4", "py-8");

    await user.click(screen.getByRole("button", { name: "Add by hand" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Add a piece" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeVisible();
    expect(document.querySelector("[data-part='rail']")).not.toBeNull();
  });
});
