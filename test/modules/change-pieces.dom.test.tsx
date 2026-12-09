import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ChangePieces } from "../../src/modules/feed/attach/components/ChangePieces";
import type { PiecesContext } from "../../src/modules/feed/attach/pieces";
import type { PickerGroup } from "../../src/modules/feed/attach/picker";
import type { UiGroup } from "../../src/modules/feed/groups";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { CHALK_PILL, INK_HOVER_CLASS, QUIET_CANCEL } from "../../src/ui";
import { expectTheColumn } from "../ui/the-column";
import { expectAvailable, expectBusy } from "../ui/unavailable";
import { renderFeedScreen } from "./feed-fixtures";

/**
 * Change pieces (Round 65 · 380, #1258): A2 reopened from a logged kit,
 * with its pieces pressed, and the save bar that names what a save loses.
 */
const NOTHING = z.null().parse(JSON.parse("null"));

const HALF_ZIP = "01HQA00000000000000000000A";
const TEE = "01HQA00000000000000000000B";
const TIGHTS = "01HQA00000000000000000000C";
const SPLITS = "01HQA00000000000000000000D";
const SOCKS = "01HQA00000000000000000000E";

function piece(
  id: string,
  name: string,
  overrides: Partial<PickerGroup["items"][number]> = {},
): PickerGroup["items"][number] {
  return {
    id,
    name,
    brand: NOTHING,
    category: "top",
    layer: NOTHING,
    matches: true,
    untested: false,
    retired: false,
    photo: undefined,
    typeWord: "Top",
    ...overrides,
  };
}

const conditions = {
  tempC: 5,
  feelsLikeC: 2,
  precipMm: 1,
  condition: "Rain",
  windKph: 5,
  source: "visualcrossing" as const,
  timeZone: "America/Chicago",
  span: { minTempC: 5, maxTempC: 5, minFeelsLikeC: 2, maxFeelsLikeC: 2 },
};

/**
 * The board's kit: a half-zip, the tights flagged TOO MUCH, and socks;
 * the tee and the splits in the closet beside them.
 */
function context(overrides: Partial<PiecesContext> = {}): PiecesContext {
  return {
    entryId: "01ENTRY",
    revision: 4,
    conditions,
    groups: [
      {
        group: "tops",
        items: [
          piece(HALF_ZIP, "Merino half-zip", { brand: "Janji" }),
          piece(TEE, "Harrier tee"),
        ],
        matchCount: 2,
        hiddenByFilterCount: 0,
      },
      {
        group: "bottoms",
        items: [
          piece(TIGHTS, "Winter tights", {
            category: "bottom",
            typeWord: "Bottom",
          }),
          piece(SPLITS, 'Bandit 5" split', {
            category: "bottom",
            typeWord: "Bottom",
          }),
        ],
        matchCount: 2,
        hiddenByFilterCount: 0,
      },
      {
        group: "socks_extras",
        items: [
          piece(SOCKS, "Trail socks", { category: "socks", typeWord: "Socks" }),
        ],
        matchCount: 1,
        hiddenByFilterCount: 0,
      },
    ],
    pieces: [
      { itemId: HALF_ZIP, flag: undefined },
      { itemId: TIGHTS, flag: "too_much" },
      { itemId: SOCKS, flag: undefined },
    ],
    audience: "private",
    ...overrides,
  };
}

type Save = (input: {
  data: { entryId: string; itemIds: string[]; seenRevision: number };
}) => Promise<unknown>;

interface Options {
  context?: PiecesContext;
  changePieces?: Save;
  onSaved?: () => Promise<void>;
  pushed?: UiGroup;
  onPush?: (group: UiGroup) => void;
  onPushDone?: () => void;
}

function changing(options: Options = {}) {
  return (
    <ChangePieces
      context={options.context ?? context()}
      units={{ temp: "f", distance: "mi" }}
      pushed={options.pushed}
      onPush={
        options.onPush ??
        (() => {
          // Below the desk in these tests.
        })
      }
      onPushDone={
        options.onPushDone ??
        (() => {
          // No push to come back from.
        })
      }
      changePieces={options.changePieces ?? (() => Promise.resolve())}
      onSaved={options.onSaved ?? (() => Promise.resolve())}
    />
  );
}

function save(): HTMLElement {
  return screen.getByRole("button", { name: "Save pieces" });
}

function saveWords(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-part='save-words']");
}

describe("ChangePieces: the page", () => {
  it("is A2 titled Change pieces, filtered by feels-like, with the kit's pieces pressed", async () => {
    await renderFeedScreen(changing());

    expect(
      screen.getByRole("heading", { level: 1, name: "Change pieces" }),
    ).toBeVisible();
    expectTheColumn();
    // Nothing has happened yet, so the status region says nothing.
    expect(screen.getByRole("status").textContent).toBe("");
    expect(
      screen.getByRole("button", {
        name: "feels like 36 degrees, damp, matches conditions",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("heading", { level: 2, name: "From the closet" }),
    ).toBeVisible();
    for (const name of ["Janji Merino half-zip", "Winter tights"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    }
    for (const name of ["Harrier tee", 'Bandit 5" split']) {
      expect(screen.getByRole("button", { name })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    }
    // The socks are a chip's, and it holds the kit's pick.
    expect(
      screen.getByRole("button", { name: "Socks / extras, 1 piece, 1 picked" }),
    ).toBeVisible();
  });

  it("goes back to the entry, above the title and on Cancel", async () => {
    const { router } = await renderFeedScreen(changing());

    expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute(
      "href",
      "/feed/entry/01ENTRY",
    );
    const cancel = screen.getByRole("link", { name: "Cancel" });
    expect(cancel).toHaveAttribute("href", "/feed/entry/01ENTRY");
    expect(cancel).toHaveClass("target", ...QUIET_CANCEL.split(" "));

    await userEvent.setup().click(cancel);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/entry/01ENTRY");
    });
  });

  it("draws A2b's push at the desk, back to this page by name", async () => {
    const onPushDone = vi.fn<() => void>();
    await renderFeedScreen(changing({ pushed: "bottoms", onPushDone }));

    expect(screen.getByRole("heading", { name: "Bottoms" })).toBeVisible();
    expect(
      screen.getByRole("checkbox", { name: "Winter tights" }),
    ).toBeChecked();
    expect(screen.getByRole("link", { name: "Change pieces" })).toBeVisible();
    await userEvent.setup().click(screen.getByRole("button", { name: "Done" }));
    expect(onPushDone).toHaveBeenCalledOnce();
  });

  it("draws the page itself for a push to a group the closet does not have", async () => {
    await renderFeedScreen(changing({ pushed: "outer" }));

    expect(
      screen.getByRole("heading", { level: 1, name: "Change pieces" }),
    ).toBeVisible();
  });
});

describe("ChangePieces: the save bar names what a save loses", () => {
  it("is Save pieces alone with no flag lost on a private entry", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(changing());

    // A chip holding picks is ink, and takes --ink-hover (#450).
    expect(
      screen.getByRole("button", { name: "Socks / extras, 1 piece, 1 picked" }),
    ).toHaveClass("bg-ink", ...INK_HOVER_CLASS.split(" "));
    // The socks come off, but carry no flag.
    await user.click(
      screen.getByRole("button", { name: "Socks / extras, 1 piece, 1 picked" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Socks / extras" });
    await user.click(
      within(sheet).getByRole("checkbox", { name: "Trail socks" }),
    );
    await user.click(within(sheet).getByRole("button", { name: "Done" }));

    expect(saveWords()).toBeNull();
    expect(save()).toHaveClass("target", ...CHALK_PILL.split(" "));
  });

  it("names a flagged piece as it comes off, and takes the words back when it is picked again", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(changing());
    const tights = screen.getByRole("button", { name: "Winter tights" });

    await user.click(tights);

    expect(saveWords()?.textContent).toBe(
      "Winter tights comes off, and its [Too much] flag with it. ",
    );
    expect(
      within(saveWords() ?? document.body).getByText("Too much"),
    ).toHaveClass("font-semibold");

    await user.click(tights);
    expect(saveWords()).toBeNull();
  });

  it("names each flagged piece, by its full name, in the kit's order", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      changing({
        context: context({
          pieces: [
            { itemId: HALF_ZIP, flag: "not_enough" },
            { itemId: TIGHTS, flag: "too_much" },
          ],
        }),
      }),
    );

    await user.click(screen.getByRole("button", { name: "Winter tights" }));
    await user.click(
      screen.getByRole("button", { name: "Janji Merino half-zip" }),
    );

    expect(saveWords()?.textContent).toBe(
      "Janji Merino half-zip comes off, and its [Not enough] flag with it. Winter tights comes off, and its [Too much] flag with it. ",
    );
  });

  it("says runners see the change on a shared entry, flag or none", async () => {
    await renderFeedScreen(
      changing({ context: context({ audience: "runners" }) }),
    );

    expect(saveWords()?.textContent).toBe(
      "This run is on the feed, so runners see the new pieces.",
    );
  });

  it("says both on a public entry losing a flag", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      changing({ context: context({ audience: "world" }) }),
    );

    await user.click(screen.getByRole("button", { name: "Winter tights" }));

    expect(saveWords()?.textContent).toBe(
      "Winter tights comes off, and its [Too much] flag with it. This run is on the feed, so runners see the new pieces.",
    );
  });
});

/**
 * The tights retired: on the kit, so Change pieces is handed them, last
 * in their group with their mark.
 */
function retiredTights(flag: "too_much" | undefined) {
  const base = context();
  return context({
    groups: base.groups.map((group) =>
      group.group === "bottoms"
        ? {
            ...group,
            items: [
              piece(SPLITS, 'Bandit 5" split', {
                category: "bottom",
                typeWord: "Bottom",
              }),
              piece(TIGHTS, "Winter tights", {
                category: "bottom",
                typeWord: "Bottom",
                retired: true,
              }),
            ],
          }
        : group,
    ),
    pieces: [
      { itemId: HALF_ZIP, flag: undefined },
      { itemId: TIGHTS, flag },
      { itemId: SOCKS, flag: undefined },
    ],
  });
}

describe("ChangePieces: a retired piece on the kit (R66·387, #1429)", () => {
  it("is pressed with a RETIRED mark, and the live pieces carry none", async () => {
    await renderFeedScreen(changing({ context: retiredTights("too_much") }));

    const tights = screen.getByRole("button", {
      name: "Winter tights Retired",
    });
    expect(tights).toHaveAttribute("aria-pressed", "true");
    const mark = within(tights).getByText("Retired");
    expect(mark).toHaveClass("font-mono", "text-mono-xs", "text-muted");
    expect(
      within(
        screen.getByRole("button", { name: 'Bandit 5" split' }),
      ).queryByText("Retired"),
    ).toBeNull();
  });

  it("says it can't go back on after its flag sentence, as it comes off", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(changing({ context: retiredTights("too_much") }));
    const tights = screen.getByRole("button", {
      name: "Winter tights Retired",
    });

    await user.click(tights);

    expect(saveWords()?.textContent).toBe(
      "Winter tights comes off, and its [Too much] flag with it. It's retired, so it can't go back on. ",
    );
    expect(tights).toBeVisible();
    expect(tights).toHaveAttribute("aria-pressed", "false");

    await user.click(tights);
    expect(saveWords()).toBeNull();
  });

  it("names a retired piece with no flag, then says it can't go back on (owner, 2026-12-01)", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(changing({ context: retiredTights(undefined) }));

    await user.click(
      screen.getByRole("button", { name: "Winter tights Retired" }),
    );

    expect(saveWords()?.textContent).toBe(
      "Winter tights comes off. It's retired, so it can't go back on. ",
    );
  });

  it("marks it in A2b's list too", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(changing({ context: retiredTights(undefined) }));

    await user.click(screen.getByRole("button", { name: "All Bottoms" }));
    const sheet = await screen.findByRole("dialog", { name: "Bottoms" });

    const row = within(sheet).getByRole("checkbox", {
      name: "Winter tights Retired",
    });
    expect(row).toBeChecked();
    expect(
      within(sheet).getByRole("checkbox", { name: 'Bandit 5" split' }),
    ).not.toBeChecked();
  });
});

describe("ChangePieces: saving", () => {
  it("saves the kit as picked, then goes back to the entry", async () => {
    const user = userEvent.setup();
    const changePieces = vi.fn<Save>(() => Promise.resolve());
    const onSaved = vi.fn<() => Promise<void>>(() => Promise.resolve());
    await renderFeedScreen(changing({ changePieces, onSaved }));

    await user.click(screen.getByRole("button", { name: "Winter tights" }));
    await user.click(screen.getByRole("button", { name: 'Bandit 5" split' }));
    await user.click(save());

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledOnce();
    });
    expect(changePieces).toHaveBeenCalledExactlyOnceWith({
      data: {
        entryId: "01ENTRY",
        itemIds: [HALF_ZIP, SOCKS, SPLITS],
        seenRevision: 4,
      },
    });
  });

  it("refuses an empty kit on the picker, in the schema's words, and sends nothing", async () => {
    const user = userEvent.setup();
    const changePieces = vi.fn<Save>(() => Promise.resolve());
    await renderFeedScreen(
      changing({
        changePieces,
        context: context({ pieces: [{ itemId: TEE, flag: undefined }] }),
      }),
    );

    await user.click(screen.getByRole("button", { name: "Harrier tee" }));
    await user.click(save());

    expect(screen.getByText("Pick at least one piece.")).toBeVisible();
    expect(changePieces).not.toHaveBeenCalled();

    // A pick clears it.
    await user.click(screen.getByRole("button", { name: "Harrier tee" }));
    expect(screen.queryByText("Pick at least one piece.")).toBeNull();
  });

  it("clears the refusal once a kit is sent", async () => {
    const user = userEvent.setup();
    const changePieces = vi.fn<Save>(() => Promise.resolve());
    await renderFeedScreen(
      changing({
        changePieces,
        context: context({ pieces: [{ itemId: TEE, flag: undefined }] }),
      }),
    );
    await user.click(screen.getByRole("button", { name: "Harrier tee" }));
    await user.click(save());
    // Picked from the sheet, whose toggle is the same as the tile's.
    await user.click(
      screen.getByRole("button", { name: "+ Socks / extras 1" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Socks / extras" });
    await user.click(
      within(sheet).getByRole("checkbox", { name: "Trail socks" }),
    );
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(screen.queryByText("Pick at least one piece.")).toBeNull();

    await user.click(save());
    expect(screen.queryByText("Pick at least one piece.")).toBeNull();
    expect(changePieces).toHaveBeenCalledOnce();
  });

  it("waits behind Saving, and sends once however often it is pressed", async () => {
    const user = userEvent.setup();
    const saving = Promise.withResolvers<undefined>();
    const changePieces = vi.fn<Save>(() => saving.promise);
    await renderFeedScreen(changing({ changePieces }));

    expectAvailable(save());
    await user.click(save());
    const pending = screen.getByRole("button", { name: /Saving/u });
    expectBusy(pending);
    await user.click(pending);
    expect(changePieces).toHaveBeenCalledOnce();

    saving.resolve(undefined);
    await waitFor(() => {
      expectAvailable(screen.getByRole("button", { name: "Save pieces" }));
    });
  });

  it("says Not saved under the button, in the status region too, and tries again with the same kit", async () => {
    const user = userEvent.setup();
    const changePieces = vi
      .fn<Save>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(undefined);
    const onSaved = vi.fn<() => Promise<void>>(() => Promise.resolve());
    await renderFeedScreen(changing({ changePieces, onSaved }));

    await user.click(screen.getByRole("button", { name: "Winter tights" }));
    await user.click(save());

    const bar = document.querySelector<HTMLElement>("[data-slot='save-bar']");
    expect(
      await within(bar ?? document.body).findByText("Not saved"),
    ).toBeVisible();
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/Not saved/u);
    });
    expect(onSaved).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledOnce();
    });
    expect(changePieces).toHaveBeenLastCalledWith({
      data: { entryId: "01ENTRY", itemIds: [HALF_ZIP, SOCKS], seenRevision: 4 },
    });
  });

  it("says in the status region what the filter shows when it is turned off", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(changing());

    await user.click(
      screen.getByRole("button", {
        name: "feels like 36 degrees, damp, matches conditions",
      }),
    );

    expect(screen.getByRole("status")).toHaveTextContent(/^Showing 5 of 5$/u);
  });
});

describe("ChangePieces holds the revision it opened with (design 321)", () => {
  it("says why a save refused as stale was not saved, and presses again on the same revision", async () => {
    const user = userEvent.setup();
    const changePieces = vi.fn<Save>(() =>
      Promise.reject(changedSinceLoaded()),
    );
    const onSaved = vi.fn<() => Promise<void>>(() => Promise.resolve());
    await renderFeedScreen(changing({ changePieces, onSaved }));

    await user.click(screen.getByRole("button", { name: "Winter tights" }));
    await user.click(save());

    const bar = document.querySelector<HTMLElement>("[data-slot='save-bar']");
    expect(
      await within(bar ?? document.body).findByText(
        "This changed since the page loaded.",
      ),
    ).toBeVisible();
    expect(onSaved).not.toHaveBeenCalled();

    // A refusal in the server's words takes no Try again (Round 60); the
    // page is not read again, so the next press holds the same revision.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await user.click(save());
    await waitFor(() => {
      expect(changePieces).toHaveBeenCalledTimes(2);
    });
    expect(changePieces).toHaveBeenLastCalledWith({
      data: { entryId: "01ENTRY", itemIds: [HALF_ZIP, SOCKS], seenRevision: 4 },
    });
  });
});
