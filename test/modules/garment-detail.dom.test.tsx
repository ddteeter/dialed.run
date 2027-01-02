import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { GarmentDetail } from "../../src/modules/closet/components/GarmentDetail";
import { closetSearch } from "../../src/modules/closet/inputs";
import type {
  ItemPerformance,
  WardrobeItemRow,
} from "../../src/modules/closet/service";
import { itemView, wardrobeItem } from "./closet-fixtures";
import { ulidSchema } from "../../src/lib/ids";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { expectAvailable, expectBusy } from "../ui/unavailable";
import { bracketed } from "../ui/bracketed";
import { drawnText, saidText } from "./spoken-text";
import { keepAsPicked } from "../photo-steps";

type Props = ComponentProps<typeof GarmentDetail>;
type Detail = Props["detail"];

/**
 * One garment, in full — round 22's Y.
 *
 * *"Order is fixed; a section with nothing in it is absent."* Most of what
 * is below is that sentence, one section at a time, plus the two sheets
 * and the photo the well now is.
 */
async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute();
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => element,
  });
  const closetRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/closet",
    validateSearch: closetSearch,
    component: () => <p>The closet</p>,
  });
  const editRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/closet/edit/$itemId",
    component: () => <p>Edit</p>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, closetRoute, editRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return { router, ...render(<RouterProvider router={router} />) };
}

function detail(overrides: Partial<Detail> = {}): Detail {
  return {
    ...itemView({
      item: wardrobeItem({
        id: "01ITEM",
        name: "Harrier",
        brand: "Tracksmith",
      }),
      isGeneric: false,
    }),
    productDefaults: undefined,
    composition: undefined,
    linkDetail: { link: undefined, outcome: undefined, specSource: undefined },
    pairedItems: [],
    homeZone: undefined,
    ...overrides,
  };
}

function performance(
  summary: Partial<ItemPerformance["summary"]> = {},
): ItemPerformance {
  return {
    summary: {
      runCount: 0,
      verdictCount: 0,
      dialedCount: 0,
      warmCount: 0,
      coldCount: 0,
      lastWornAt: undefined,
      mileageM: 0,
      ...summary,
    },
    buckets: [],
    pairsWith: [],
  };
}

const nothing = () => Promise.resolve();
const uploads = () => Promise.resolve({ ok: true as const });
const deleted = () => Promise.resolve();

function garment({
  overrides = {},
  props = {},
}: { overrides?: Partial<Detail>; props?: Partial<Props> } = {}): ReactElement {
  return (
    <GarmentDetail
      units={{ temp: "c", distance: "km" }}
      now={1_789_257_000}
      detail={detail(overrides)}
      retire={nothing}
      unretire={nothing}
      remove={deleted}
      uploadPhoto={uploads}
      removePhoto={nothing}
      renderPhotoStep={keepAsPicked}
      {...props}
    />
  );
}

/**
A garment with a stored photo, which is the only kind that has a well here.
*/
function photographed(overrides: Partial<WardrobeItemRow> = {}) {
  return {
    item: wardrobeItem({
      id: "01ITEM",
      name: "Harrier",
      brand: "Tracksmith",
      photoKey: "items/01USER/01ITEM",
      ...overrides,
    }),
  };
}

function part(name: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-part='${CSS.escape(name)}']`,
  );
  if (element === null) throw new Error(`no ${name} region`);
  return element;
}

function fileInput(): HTMLInputElement {
  const input = document.querySelector("input[type='file']");
  if (!(input instanceof HTMLInputElement))
    throw new TypeError("no file input");
  return input;
}

function jpeg(name = "a.jpg"): File {
  return new File(["x"], name, { type: "image/jpeg" });
}

function isAfter(first: Element, second: Element): boolean {
  return Boolean(
    first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

/**
 * The sheet that is open: a piece with runs has two on the page, round
 * 22's confirm and round 26's delete, and only one is ever showing.
 */
function sheet(): HTMLElement {
  const open = document.querySelector<HTMLElement>(
    "dialog[open] [data-part='sheet']",
  );
  return open ?? part("sheet");
}

/**
 * The open sheet's heading, which is the sheet's own (R55·173), above the
 * confirm's `data-part='sheet'` body.
 */
function sheetHeading(name: string): HTMLElement {
  const dialog = document.querySelector<HTMLElement>("dialog[open]");
  if (dialog === null) throw new Error("no open sheet");
  return within(dialog).getByRole("heading", { level: 2, name });
}

describe("GarmentDetail: the order round 22 fixes", () => {
  it("runs identity, photo, stats, composition, pairs with, actions", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          ...photographed(),
          composition: { verbatim: "100% merino", parts: [] },
          pairedItems: [
            { item: wardrobeItem({ id: "01P", name: "Split" }), count: 4 },
          ],
        },
      }),
    );

    const order = [
      "identity",
      "photo-well",
      "stats",
      "composition",
      "pairs-with",
      "actions",
    ].map((name) => part(name));
    for (const [index, region] of order.slice(1).entries()) {
      const before = order[index];
      if (before === undefined) throw new Error("no region before");
      expect(isAfter(before, region)).toBe(true);
    }
  });

  it("puts the heading inside the identity, and leads it with the way back", async () => {
    await renderWithRouter(garment());

    const identity = part("identity");
    expect(
      within(identity).getByRole("heading", { name: "Tracksmith Harrier" }),
    ).toBeVisible();
    expect(
      within(identity).getByRole("link", { name: "Closet" }),
    ).toHaveAttribute("href", "/closet");
  });
});

describe("GarmentDetail: identity", () => {
  it("names the category and the size in the kicker", async () => {
    await renderWithRouter(
      garment({
        overrides: { item: wardrobeItem({ category: "top", size: "M" }) },
      }),
    );
    // The dot drawn, a comma said (#1639's glyph sweep).
    const kicker = part("identity").querySelector("p");
    expect(drawnText(kicker)).toBe("Top · M");
    expect(saidText(kicker)).toBe("Top, M");
  });

  it("names the type between them once the piece has one (Z2a, D-75)", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ category: "top", type: "halfZip", size: "M" }),
        },
      }),
    );
    const kicker = part("identity").querySelector("p");
    expect(drawnText(kicker)).toBe("Top · Half-zip · M");
    expect(saidText(kicker)).toBe("Top, Half-zip, M");
  });

  it("leaves out a size nobody gave, whether absent or blank", async () => {
    await renderWithRouter(
      garment({ overrides: { item: wardrobeItem({ size: "" }) } }),
    );
    expect(part("identity").querySelector("p")).toHaveTextContent(/^Top$/);
  });

  it("tags a generic piece and a retired one in the kicker", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ name: "Long sleeve top", retired: true }),
          isGeneric: true,
        },
      }),
    );

    // Each dot is drawn, a comma said (#1639 A10).
    const kicker = part("identity").querySelector("p");
    expect(drawnText(kicker)).toBe("Top · [Generic] · [Retired]");
    expect(saidText(kicker)).toBe("Top, Generic, Retired");
  });

  it("has the year in the retired tag once it is another year's (Round 74 #442)", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ retired: true, retiredAt: 1_789_257_000 }),
        },
        props: { now: Date.UTC(2027, 0, 2) / 1000 },
      }),
    );
    const kicker = part("identity").querySelector("p");
    expect(drawnText(kicker)).toBe("Top · [Retired Sep 12, 2026]");
    expect(saidText(kicker)).toBe("Top, Retired Sep 12, 2026");
  });

  it("dates the retired tag, month first, in the runner's home zone, never the device's (#1618)", async () => {
    // 2026-09-12 23:30 UTC is already 13 Sep in Auckland, and still the
    // 12th on a device in Chicago.
    const zone = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({
        ...new Intl.DateTimeFormat().resolvedOptions(),
        timeZone: "America/Chicago",
      });
    try {
      await renderWithRouter(
        garment({
          overrides: {
            item: wardrobeItem({ retired: true, retiredAt: 1_789_257_000 }),
            homeZone: "Pacific/Auckland",
          },
        }),
      );
      const kicker = part("identity").querySelector("p");
      expect(drawnText(kicker)).toBe("Top · [Retired Sep 13]");
      expect(saidText(kicker)).toBe("Top, Retired Sep 13");
    } finally {
      zone.mockRestore();
    }
  });

  it("tags neither on a named, active piece", async () => {
    await renderWithRouter(garment());
    expect(screen.queryByText(bracketed("Generic"))).toBeNull();
    expect(screen.queryByText(bracketed("Retired"))).toBeNull();
  });

  it("carries the name and the colourway as words", async () => {
    // §AH: the structured name, then the runner's own word for it.
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ colorName: "navy", color: "Obsidian" }),
        },
      }),
    );
    expect(screen.getByText("navy · Obsidian")).toBeVisible();
    // The dot drawn, a comma said (#1639's glyph sweep).
    const line = screen.getByText("navy · Obsidian").closest("p");
    expect(drawnText(line)).toBe("navy · Obsidian");
    expect(saidText(line)).toBe("navy, Obsidian");
  });

  it("shows either one alone", async () => {
    await renderWithRouter(
      garment({
        overrides: { item: wardrobeItem({ colorName: "grey", color: "" }) },
      }),
    );
    expect(screen.getByText("grey")).toBeVisible();
  });

  it("shows the colourway alone when nothing was classified", async () => {
    await renderWithRouter(
      garment({ overrides: { item: wardrobeItem({ color: "Obsidian" }) } }),
    );
    expect(screen.getByText("Obsidian")).toBeVisible();
  });

  it("draws round 22's square only when the exact shade is known", async () => {
    // The square is the runner's own shade, so it is absent rather than
    // guessed when there is none.
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ colorName: "navy", colorHex: "#1f2a44" }),
        },
      }),
    );
    const square = part("identity").querySelector("[data-content]");
    expect(square).toHaveAttribute("aria-hidden", "true");
    expect(square).toHaveStyle({ backgroundColor: "#1f2a44" });
    // Round 55 · 191c: --hairline-2, which separates navy from ink.
    expect(square).toHaveClass("border", "border-hairline-2");
  });

  it("draws no square and no line when there is no colour at all", async () => {
    await renderWithRouter(
      garment({ overrides: { item: wardrobeItem({ colorHex: "#1f2a44" }) } }),
    );
    expect(part("identity").querySelector("[data-content]")).toBeNull();
    // Kicker only: the colourway line is absent, not empty.
    expect(part("identity").querySelectorAll("p")).toHaveLength(1);
  });

  it("draws the words without a square when no shade was chosen", async () => {
    await renderWithRouter(
      garment({ overrides: { item: wardrobeItem({ colorName: "navy" }) } }),
    );
    expect(screen.getByText("navy")).toBeVisible();
    expect(part("identity").querySelector("[data-content]")).toBeNull();
  });
});

describe("GarmentDetail: the photo", () => {
  it("has no well at all without a photo — adding one is Edit's job", async () => {
    await renderWithRouter(garment());
    expect(document.querySelector("[data-part='photo-well']")).toBeNull();
    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(screen.queryByText("Add a photo")).toBeNull();
  });

  it("is the well, with the photo in it under the garment's own name", async () => {
    await renderWithRouter(garment({ overrides: photographed() }));

    expect(part("photo-well")).toHaveAttribute("data-state", "filled");
    expect(
      screen.getByRole("img", { name: "Tracksmith Harrier" }),
    ).toHaveAttribute("src", "/closet/photo/01ITEM/card?v=01ITEM");
    expect(screen.getByLabelText("Replace")).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp",
    );
    expect(screen.getByRole("button", { name: "Remove" })).toBeVisible();
  });

  it("sends a replacement with the item id, and reloads the screen", async () => {
    const user = userEvent.setup();
    const uploadPhoto = vi.fn<Props["uploadPhoto"]>(uploads);
    const { router } = await renderWithRouter(
      garment({ overrides: photographed(), props: { uploadPhoto } }),
    );
    const invalidate = vi.spyOn(router, "invalidate");

    await user.upload(fileInput(), jpeg("new.jpg"));

    await waitFor(() => {
      expect(invalidate).toHaveBeenCalled();
    });
    const sent = uploadPhoto.mock.calls[0]?.[0].data;
    expect(sent?.get("itemId")).toBe("01ITEM");
    expect((sent?.get("photo") as File).name).toBe("new.jpg");
    // The press's key (#1407), so a lost answer's retry stores nothing
    // twice.
    expect(ulidSchema.safeParse(sent?.get("idempotencyKey")).success).toBe(
      true,
    );
  });

  it("does nothing when the picker is dismissed", async () => {
    const uploadPhoto = vi.fn<Props["uploadPhoto"]>(uploads);
    await renderWithRouter(
      garment({ overrides: photographed(), props: { uploadPhoto } }),
    );

    fileInput().dispatchEvent(new Event("change", { bubbles: true }));

    expect(uploadPhoto).not.toHaveBeenCalled();
  });

  it("opens no step when the picker is dismissed", async () => {
    const step = vi.fn<Props["renderPhotoStep"]>();
    await renderWithRouter(
      garment({
        overrides: photographed(),
        props: { renderPhotoStep: step },
      }),
    );

    fileInput().dispatchEvent(new Event("change", { bubbles: true }));

    expect(step).not.toHaveBeenCalled();
  });

  it("shows why a photo was refused, and does not reload", async () => {
    const user = userEvent.setup();
    const { router } = await renderWithRouter(
      garment({
        overrides: photographed(),
        props: {
          uploadPhoto: () =>
            Promise.resolve({
              ok: false as const,
              error: "Photo file is empty.",
            }),
        },
      }),
    );
    const invalidate = vi.spyOn(router, "invalidate");

    await user.upload(fileInput(), jpeg());

    expect(await screen.findByText("Photo file is empty.")).toBeVisible();
    expect(invalidate).not.toHaveBeenCalled();
    expectAvailable(fileInput());
  });

  it("says the day's photos are used up on the photo, with no Try again (R60·60d)", async () => {
    const user = userEvent.setup();
    const sentence = "That's 50 photos today. You can add more tomorrow.";
    await renderWithRouter(
      garment({
        overrides: photographed(),
        props: {
          uploadPhoto: () =>
            Promise.resolve({ ok: false as const, error: sentence }),
        },
      }),
    );

    await user.upload(fileInput(), jpeg());

    expect(await screen.findByText(sentence)).toBeVisible();
    // Pressing again today is refused again; the line is the photo's.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("clears the last refusal on the next attempt", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<{ ok: true }>();
    const uploadPhoto = vi
      .fn<Props["uploadPhoto"]>()
      .mockResolvedValueOnce({ ok: false, error: "Photo file is empty." })
      .mockReturnValueOnce(pending.promise);
    await renderWithRouter(
      garment({ overrides: photographed(), props: { uploadPhoto } }),
    );

    await user.upload(fileInput(), jpeg());
    expect(await screen.findByText("Photo file is empty.")).toBeVisible();
    await user.upload(fileInput(), jpeg());

    await waitFor(() => {
      expect(screen.queryByText("Photo file is empty.")).toBeNull();
    });
    pending.resolve({ ok: true });
  });

  it("is busy while a replacement uploads, and ignores a second", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<{ ok: true }>();
    const uploadPhoto = vi.fn<Props["uploadPhoto"]>(() => pending.promise);
    await renderWithRouter(
      garment({ overrides: photographed(), props: { uploadPhoto } }),
    );

    await user.upload(fileInput(), jpeg());
    await waitFor(() => {
      expectBusy(fileInput());
    });
    await user.upload(fileInput(), jpeg());
    expect(uploadPhoto).toHaveBeenCalledTimes(1);

    pending.resolve({ ok: true });
    await waitFor(() => {
      expectAvailable(fileInput());
    });
  });

  it("says nothing was saved when the connection drops", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      garment({
        overrides: photographed(),
        props: {
          uploadPhoto: () => Promise.reject(new TypeError("Failed to fetch")),
        },
      }),
    );

    await user.upload(fileInput(), jpeg());

    expect(await screen.findByText("Nothing saved")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing saved. Your connection dropped.",
    );
    expectAvailable(fileInput());
  });

  it("holds a replacement until W3's step hands back the bytes to send", async () => {
    // R-102: a face in a garment photo is somebody's face whatever screen
    // it was taken on.
    const user = userEvent.setup();
    const uploadPhoto = vi.fn<Props["uploadPhoto"]>(uploads);
    let hand: ((ready: File) => void) | undefined;
    await renderWithRouter(
      garment({
        overrides: photographed(),
        props: {
          uploadPhoto,
          renderPhotoStep: (file, onReady, announce) => {
            hand = onReady;
            return (
              <button
                type="button"
                onClick={() => {
                  announce("Blurred 1 face.");
                }}
              >
                Step for {file.name}
              </button>
            );
          },
        },
      }),
    );

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await user.upload(fileInput(), jpeg("face.jpg"));
    expectBusy(fileInput());
    await user.click(screen.getByRole("button", { name: "Step for face.jpg" }));

    expect(uploadPhoto).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Blurred 1 face.");

    const blurred = new File(["blurred"], "face.jpg", { type: "image/jpeg" });
    act(() => {
      hand?.(blurred);
    });

    await waitFor(() => {
      expect(uploadPhoto).toHaveBeenCalledTimes(1);
    });
    expect(uploadPhoto.mock.calls[0]?.[0].data.get("photo")).toBe(blurred);
    expect(screen.queryByRole("button", { name: /Step for/ })).toBeNull();
    // The step had focus; closing it hands focus back to the well it was
    // opened from, rather than dropping it on the page.
    expect(fileInput()).toHaveFocus();
  });
});

describe("GarmentDetail: Remove photo", () => {
  it("removes this garment's photo and reloads the screen", async () => {
    const user = userEvent.setup();
    const removePhoto = vi.fn<Props["removePhoto"]>(nothing);
    const { router } = await renderWithRouter(
      garment({ overrides: photographed(), props: { removePhoto } }),
    );
    const invalidate = vi.spyOn(router, "invalidate");

    await user.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(invalidate).toHaveBeenCalled();
    });
    // The photo shown, so a late copy after a Replace takes nothing off
    // (#1407).
    expect(removePhoto).toHaveBeenCalledWith({
      data: { itemId: "01ITEM", photoKey: "items/01USER/01ITEM" },
    });
  });

  it("reads the page again when the photo changed since it loaded (#1407)", async () => {
    const user = userEvent.setup();
    const removePhoto = vi.fn<Props["removePhoto"]>(() =>
      Promise.reject(changedSinceLoaded()),
    );
    const { router } = await renderWithRouter(
      garment({ overrides: photographed(), props: { removePhoto } }),
    );
    const invalidate = vi.spyOn(router, "invalidate");

    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(
      await screen.findByText("This changed since the page loaded."),
    ).toBeVisible();
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("keeps the photo and says so when the remove fails", async () => {
    const user = userEvent.setup();
    const { router } = await renderWithRouter(
      garment({
        overrides: photographed(),
        props: {
          removePhoto: () => Promise.reject(new Error("D1 down")),
        },
      }),
    );
    const invalidate = vi.spyOn(router, "invalidate");

    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(await screen.findByText("Photo not removed")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Photo not removed. We had a problem on our end.",
    );
    expect(invalidate).not.toHaveBeenCalled();
    expect(part("photo-well")).toHaveAttribute("data-state", "filled");
  });
});

describe("GarmentDetail: stats", () => {
  it("rounds the mileage to whole kilometres and says nothing of a ratio without verdicts", async () => {
    await renderWithRouter(
      garment({
        overrides: { performance: performance({ mileageM: 12_600 }) },
      }),
    );
    expect(part("stats")).toHaveTextContent(/^13 km logged/);
    expect(screen.queryByText(/dialed/)).toBeNull();
  });

  it("says No runs yet, not 0 km, for a piece never worn (C-17)", async () => {
    await renderWithRouter(garment());
    expect(part("stats").firstElementChild).toHaveTextContent(/^No runs yet$/);
    expect(part("stats")).not.toHaveTextContent("logged");
  });

  it("says No verdict yet for a piece run indoors and never judged", async () => {
    await renderWithRouter(
      garment({ overrides: { performance: performance({ runCount: 2 }) } }),
    );
    expect(part("stats").firstElementChild).toHaveTextContent(
      /^No verdict yet$/,
    );
  });

  it("leaves off a mileage that would print as 0, as the tile does (#2245)", async () => {
    await renderWithRouter(
      garment({
        overrides: { performance: performance({ runCount: 1, mileageM: 499 }) },
      }),
    );
    expect(part("stats")).not.toHaveTextContent("logged");
  });

  it("prints the mileage in the runner's unit, as the tile does (N1-06)", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          performance: performance({ runCount: 9, mileageM: 82_000 }),
        },
        props: { units: { temp: "c", distance: "mi" } },
      }),
    );
    const record = part("stats").firstElementChild;
    expect(drawnText(record)).toBe("51 mi logged");
    // "mi" is read "m i" (#1581).
    expect(saidText(record)).toBe("51 miles logged");
  });

  it("leads with the ratio when there are verdicts and no mileage", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          performance: performance({
            runCount: 2,
            verdictCount: 2,
            dialedCount: 1,
          }),
        },
      }),
    );
    expect(part("stats").firstElementChild).toHaveTextContent(
      /^1\/2 dialed1 of 2 runs dialed$/,
    );
  });

  it("shows the dialed ratio once there are verdicts", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          performance: performance({
            verdictCount: 5,
            dialedCount: 3,
            mileageM: 1000,
          }),
        },
      }),
    );
    // The eye gets the ratio; a screen reader, which says "3/5" as
    // "three slash five", gets the sentence.
    const record = part("stats").firstElementChild;
    expect(drawnText(record)).toBe("1 km logged · 3/5 dialed");
    // One kilometre, said in the singular (#1581).
    expect(saidText(record)).toBe("1 kilometre logged, 3 of 5 runs dialed");
    expect(screen.getByText("3/5 dialed")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByText("3 of 5 runs dialed")).toHaveClass("sr-only");
  });

  it("says one run, not one runs, of a single verdict", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          performance: performance({ verdictCount: 1, dialedCount: 1 }),
        },
      }),
    );
    expect(screen.getByText("1 of 1 run dialed")).toHaveClass("sr-only");
  });

  it("says where it works, in the dialed hue", async () => {
    await renderWithRouter(
      garment({ overrides: { tempRange: { lowC: 4, highC: 12 } } }),
    );
    const line = within(part("stats"))
      .getByText(/Works at/)
      .closest("p");
    expect(drawnText(line)).toBe("Works at [4–12°]");
    // Round 53 · 162.3: a range always takes the spoken form.
    expect(saidText(line)).toBe("Works at 4 to 12 degrees");
    expect(line).toHaveClass("text-dialed-text");
  });

  it("says where it works in the runner's unit", async () => {
    await renderWithRouter(
      garment({
        overrides: { tempRange: { lowC: 4, highC: 12 } },
        props: { units: { temp: "f", distance: "km" } },
      }),
    );
    expect(drawnText(part("stats"))).toContain("Works at [39–54°]");
  });

  it("says where it worked, once retired", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ retired: true }),
          tempRange: { lowC: 4, highC: 12 },
        },
      }),
    );
    expect(drawnText(part("stats"))).toContain("Worked at [4–12°]");
    expect(part("stats")).not.toHaveTextContent("Works at");
  });

  it("says untested when there is no range and no verdict", async () => {
    await renderWithRouter(garment());
    expect(
      within(part("stats")).getByText(bracketed("Untested")),
    ).toBeVisible();
  });

  it("never calls a judged piece untested for want of a range (N1-04)", async () => {
    // R55·189: Untested keeps only the rail's meaning, no verdicts.
    await renderWithRouter(
      garment({
        overrides: {
          performance: performance({
            runCount: 17,
            verdictCount: 17,
            dialedCount: 9,
          }),
        },
      }),
    );
    expect(part("stats")).toHaveTextContent("9/17 dialed");
    expect(part("stats")).not.toHaveTextContent(/Untested/iu);
  });

  it("calls a piece with one verdict judged, not untested", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          performance: performance({ runCount: 1, verdictCount: 1 }),
        },
      }),
    );
    expect(part("stats")).not.toHaveTextContent(/Untested/iu);
  });
});

describe("GarmentDetail: composition", () => {
  it("quotes the brand's label, credited to the garment's own brand", async () => {
    await renderWithRouter(
      garment({
        overrides: { composition: { verbatim: "100% merino wool", parts: [] } },
      }),
    );
    expect(within(part("composition")).getByText("Made of")).toBeVisible();
    expect(screen.getByText("100% merino wool")).toBeVisible();
    expect(screen.getByText("As labeled by Tracksmith")).toBeVisible();
  });

  it("omits the attribution for a piece with no brand rather than inventing one", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ name: "Green L/S Crew" }),
          composition: { verbatim: "100% cotton", parts: [] },
        },
      }),
    );
    expect(screen.getByText("100% cotton")).toBeVisible();
    expect(screen.queryByText(/as labeled/i)).toBeNull();
  });

  it("names every attribute it knows, and visibility after them", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ visibilityLevel: "hi_viz" }),
          effective: {
            weight: "heavy",
            fabric: "merino",
            windResistant: true,
            waterResistant: true,
          },
        },
      }),
    );
    // One line, each word its own span so a lent one can be grey (round
    // 43 #94): read as the line a runner sees, without the words only a
    // reader hears (#1118).
    const line = within(part("composition")).getByText(
      (_, element) =>
        element instanceof HTMLParagraphElement &&
        element.dataset.part === "words",
    );
    const drawn = line.cloneNode(true);
    if (!(drawn instanceof HTMLElement)) throw new TypeError("no copy");
    for (const said of drawn.querySelectorAll(".sr-only")) said.remove();
    expect(drawn.textContent).toBe(
      "heavyweight · merino · wind resistant · water resistant · hi-viz",
    );
    // Each dot is drawn, a comma said (#1639 A10).
    expect(saidText(line)).toBe(
      "heavyweight, from the maker's page, merino, from the maker's page, wind resistant, from the maker's page, water resistant, from the maker's page, hi-viz",
    );
    expect(line).toBeVisible();
  });

  it.each([
    // Round 22's §AG says "midweight": "mid" alone says nothing.
    ["a light weight", { weight: "light" as const }, "lightweight"],
    ["a mid weight", { weight: "mid" as const }, "midweight"],
    ["a heavy weight", { weight: "heavy" as const }, "heavyweight"],
    ["fabric", { fabric: "merino" as const }, "merino"],
    ["wind resistance", { windResistant: true }, "wind resistant"],
    ["water resistance", { waterResistant: true }, "water resistant"],
  ])("names %s on its own", async (_label, attribute, words) => {
    await renderWithRouter(
      garment({
        overrides: {
          effective: {
            weight: undefined,
            fabric: undefined,
            windResistant: undefined,
            waterResistant: undefined,
            ...attribute,
          },
        },
      }),
    );
    expect(within(part("composition")).getByText(words)).toBeVisible();
  });

  it("names reflective trim", async () => {
    await renderWithRouter(
      garment({
        overrides: { item: wardrobeItem({ visibilityLevel: "reflective" }) },
      }),
    );
    expect(screen.getByText("reflective trim")).toBeVisible();
  });

  it("says nothing for an attribute that is explicitly false, or a plain garment", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ visibilityLevel: "plain" }),
          effective: {
            weight: undefined,
            fabric: undefined,
            windResistant: false,
            waterResistant: false,
          },
        },
      }),
    );
    // Absent, not empty: there is no region when it has nothing to say,
    // so the actions can tell they follow the stats (C-06).
    expect(document.querySelector("[data-part='composition']")).toBeNull();
    expect(part("stats").nextElementSibling).toBe(part("actions"));
    expect(part("actions")).toHaveClass(
      "border-t",
      "[[data-part=stats]+&]:border-t-0",
      "[[data-part=stats]+&]:pt-0",
    );
  });
});

describe("GarmentDetail: composition with nothing beside it", () => {
  const noWords = {
    weight: undefined,
    fabric: undefined,
    windResistant: false,
    waterResistant: false,
  } as const;

  it("draws the block alone when there are no words to put under it", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ visibilityLevel: "plain" }),
          effective: noWords,
          composition: { verbatim: "100% merino wool", parts: [] },
        },
      }),
    );
    // The block, and no empty words line after it.
    expect(part("composition").children).toHaveLength(1);
    expect(part("composition").firstElementChild?.tagName).toBe("SECTION");
  });

  it("keeps WRONG? for a shared product that states nothing and has no words (R-74)", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({
            productId: "01PRODUCT",
            visibilityLevel: "plain",
          }),
          effective: noWords,
        },
        props: {
          correction: {
            loadContext: vi.fn(),
            fileCorrection: vi.fn(),
          },
        },
      }),
    );
    const wrong = screen.getByRole("button", {
      name: "Wrong? Suggest a correction",
    });
    expect(wrong.closest("[data-part='wrong-alone']")).not.toBeNull();
    expect(part("composition").children).toHaveLength(1);
  });
});

describe("GarmentDetail: pairs with", () => {
  it("draws each pair as a chip with its co-dialed count", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          pairedItems: [
            {
              item: wardrobeItem({ id: "01A", name: 'Bandit 5" split' }),
              count: 6,
            },
            {
              item: wardrobeItem({ id: "01B", name: "Thin gloves" }),
              count: 4,
            },
          ],
        },
      }),
    );

    const pairs = part("pairs-with");
    // Each dot drawn, a comma said, and a name's marks said as words
    // (#1639's glyph sweep).
    const heading = within(pairs).getByRole("heading", {
      name: "Pairs with, when dialed",
    });
    expect(drawnText(heading)).toBe("Pairs with · when dialed");
    const chips = within(pairs).getAllByRole("listitem");
    expect(chips.map((chip) => drawnText(chip))).toStrictEqual([
      'Bandit 5" split · 6',
      "Thin gloves · 4",
    ]);
    expect(chips.map((chip) => saidText(chip))).toStrictEqual([
      "Bandit 5-inch split, 6",
      "Thin gloves, 4",
    ]);
  });

  it("is absent when it pairs with nothing", async () => {
    await renderWithRouter(garment());
    expect(document.querySelector("[data-part='pairs-with']")).toBeNull();
  });

  it("is absent once retired — a pairing is a suggestion", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ retired: true }),
          pairedItems: [
            {
              item: wardrobeItem({ id: "01A", name: 'Bandit 5" split' }),
              count: 6,
            },
          ],
        },
      }),
    );
    expect(document.querySelector("[data-part='pairs-with']")).toBeNull();
  });
});

describe("GarmentDetail: actions", () => {
  it("offers Edit and Retire, and Delete apart as a text link", async () => {
    await renderWithRouter(garment());

    // D-187: each is named by its visible verb, and described by the h1,
    // the piece it acts on, for a screen reader that lands on it alone.
    const actions = part("actions");
    expect(actions.querySelector(".sr-only")).toBeNull();
    const heading = screen.getByRole("heading", {
      level: 1,
      name: "Tracksmith Harrier",
    });
    const edit = within(actions).getByRole("link", { name: "Edit" });
    expect(edit).toHaveAttribute("href", "/closet/edit/01ITEM");
    const retire = within(actions).getByRole("button", { name: "Retire" });
    expect(retire).toBeVisible();
    const remove = within(actions).getByRole("button", { name: "Delete" });
    // CLOSET-03 (#1136): `target`'s 44 floor would let flex squeeze the
    // word past the column on a phone; it keeps its own width.
    expect(remove).toHaveClass("ml-auto", "underline", "shrink-0");
    for (const pill of [edit, retire]) {
      expect(pill).toHaveClass(
        "target",
        "rounded-pill",
        "border-hairline",
        "no-underline",
      );
    }
    for (const action of [edit, retire, remove]) {
      expect(action).toHaveAttribute("aria-describedby", heading.id);
      expect(action).toHaveAccessibleDescription("Tracksmith Harrier");
    }
  });

  it("offers Unretire and no Edit once retired", async () => {
    await renderWithRouter(
      garment({ overrides: { item: wardrobeItem({ retired: true }) } }),
    );

    const actions = part("actions");
    expect(within(actions).queryByRole("link", { name: "Edit" })).toBeNull();
    expect(
      within(actions).queryByRole("button", { name: "Retire" }),
    ).toBeNull();
    // Described by the piece, as Edit, Retire and Delete are; the name is
    // the bare verb the eye gets.
    const unretire = within(actions).getByRole("button", { name: "Unretire" });
    expect(unretire).toBeVisible();
    expect(unretire).toHaveClass(
      "target",
      "rounded-pill",
      "border-hairline",
      "no-underline",
    );
    expect(unretire).toHaveAccessibleDescription("Long sleeve top");
    expect(actions.querySelector(".sr-only")).toBeNull();
    // No runs, so a real delete is still on offer.
    expect(
      within(actions).getByRole("button", { name: "Delete" }),
    ).toHaveAccessibleDescription("Long sleeve top");
  });

  it("keeps Delete on a retired piece with runs — it is always offered", async () => {
    await renderWithRouter(
      garment({
        overrides: {
          item: wardrobeItem({ retired: true }),
          performance: performance({ runCount: 3 }),
        },
      }),
    );
    expect(
      within(part("actions")).getByRole("button", {
        name: "Delete",
      }),
    ).toBeVisible();
  });

  it("un-retires without a confirm and stays put", async () => {
    const user = userEvent.setup();
    const unretire = vi.fn<Props["unretire"]>(nothing);
    const { router } = await renderWithRouter(
      garment({
        overrides: { item: wardrobeItem({ retired: true }) },
        props: { unretire },
      }),
    );
    const invalidate = vi.spyOn(router, "invalidate");

    await user.click(screen.getByRole("button", { name: "Unretire" }));

    await waitFor(() => {
      expect(invalidate).toHaveBeenCalled();
    });
    expect(unretire).toHaveBeenCalledWith({ data: { itemId: "01ITEM" } });
    expect(router.state.location.pathname).toBe("/");
    expect(sheet().closest("dialog")).not.toHaveAttribute("open");
  });

  it("waits behind its label while un-retiring, and says so when it fails", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<undefined>();
    await renderWithRouter(
      garment({
        overrides: { item: wardrobeItem({ retired: true }) },
        props: { unretire: () => pending.promise },
      }),
    );

    await user.click(screen.getByRole("button", { name: "Unretire" }));
    expectBusy(
      within(part("actions")).getAllByRole("button")[0] ?? part("actions"),
    );
    await act(async () => {
      pending.reject(new Error("D1 down"));
      await expect(pending.promise).rejects.toThrow("D1 down");
    });

    expect(await screen.findByText("Still retired")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Still retired. We had a problem on our end.",
    );
  });
});

describe("GarmentDetail: the retire confirm (round 22)", () => {
  it("asks first, naming the piece and what its runs keep", async () => {
    const user = userEvent.setup();
    const retire = vi.fn<Props["retire"]>(nothing);
    await renderWithRouter(
      garment({
        overrides: { performance: performance({ runCount: 14 }) },
        props: { retire },
      }),
    );

    await user.click(screen.getByRole("button", { name: "Retire" }));

    expect(retire).not.toHaveBeenCalled();
    expect(sheet().closest("dialog")).toHaveAttribute("open");
    expect(sheet()).toHaveAttribute("data-state", "confirm-retire");
    expect(sheetHeading("Retire the Harrier?")).toBeVisible();
    expect(
      within(sheet()).getByText(
        "It leaves your closet and won't show when you pick a kit. Its 14 runs and verdicts stay, and still count. You can bring it back.",
      ),
    ).toBeVisible();
    expect(sheet().closest("dialog")).toHaveAttribute(
      "aria-label",
      "Retire the Harrier?",
    );
  });

  it("says one run, and leaves the runs out when there are none", async () => {
    const user = userEvent.setup();
    const { unmount } = await renderWithRouter(
      garment({ overrides: { performance: performance({ runCount: 1 }) } }),
    );
    await user.click(screen.getByRole("button", { name: "Retire" }));
    expect(
      within(sheet()).getByText(
        "It leaves your closet and won't show when you pick a kit. Its 1 run and verdict stay, and still count. You can bring it back.",
      ),
    ).toBeVisible();
    unmount();

    await renderWithRouter(garment());
    await user.click(screen.getByRole("button", { name: "Retire" }));
    expect(
      within(sheet()).getByText(
        "It leaves your closet and won't show when you pick a kit. You can bring it back.",
      ),
    ).toBeVisible();
  });

  it("lands focus on Keep it", async () => {
    const user = userEvent.setup();
    await renderWithRouter(garment());

    await user.click(screen.getByRole("button", { name: "Retire" }));

    await waitFor(() => {
      expect(
        within(sheet()).getByRole("button", { name: "Keep it" }),
      ).toHaveFocus();
    });
  });

  it("keeps it, and closes, on Keep it", async () => {
    const user = userEvent.setup();
    const retire = vi.fn<Props["retire"]>(nothing);
    await renderWithRouter(garment({ overrides: {}, props: { retire } }));

    await user.click(screen.getByRole("button", { name: "Retire" }));
    await user.click(within(sheet()).getByRole("button", { name: "Keep it" }));

    expect(sheet().closest("dialog")).not.toHaveAttribute("open");
    expect(retire).not.toHaveBeenCalled();
  });

  it("retires, then lands on the closet with retired pieces shown", async () => {
    const user = userEvent.setup();
    const retire = vi.fn<Props["retire"]>(nothing);
    const { router } = await renderWithRouter(
      garment({ overrides: {}, props: { retire } }),
    );
    const dropKept = vi.spyOn(router, "clearCache");

    await user.click(screen.getByRole("button", { name: "Retire" }));
    await user.click(within(sheet()).getByRole("button", { name: "Retire" }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/closet");
    });
    expect(retire).toHaveBeenCalledWith({ data: { itemId: "01ITEM" } });
    // Before it goes and after (#2546), or the closet draws the piece as
    // it was.
    await waitFor(() => {
      expect(dropKept).toHaveBeenCalledTimes(2);
    });
    expect(router.state.location.search).toMatchObject({ retired: true });
  });

  it("says [ Retiring ] while it waits, and leaves the sheet open with a band on failure", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<undefined>();
    const { router } = await renderWithRouter(
      garment({ overrides: {}, props: { retire: () => pending.promise } }),
    );

    await user.click(screen.getByRole("button", { name: "Retire" }));
    const primary = sheet().querySelector("[data-part='primary-action']");
    if (!(primary instanceof HTMLElement)) throw new TypeError("no primary");
    await user.click(primary);

    expectBusy(primary);
    expect(within(primary).getByText("Retiring")).toBeVisible();

    await act(async () => {
      pending.reject(new Error("D1 down"));
      await expect(pending.promise).rejects.toThrow("D1 down");
    });

    expect(await within(sheet()).findByText("Not retired")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Not retired. We had a problem on our end.",
    );
    expect(sheet().closest("dialog")).toHaveAttribute("open");
    expect(router.state.location.pathname).toBe("/");
  });

  it("tries again from the band", async () => {
    const user = userEvent.setup();
    const retire = vi
      .fn<Props["retire"]>()
      .mockRejectedValueOnce(new Error("D1 down"))
      .mockResolvedValueOnce(undefined);
    const { router } = await renderWithRouter(
      garment({ overrides: {}, props: { retire } }),
    );

    await user.click(screen.getByRole("button", { name: "Retire" }));
    await user.click(within(sheet()).getByRole("button", { name: "Retire" }));
    await user.click(
      await within(sheet()).findByRole("button", { name: "Try again" }),
    );

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/closet");
    });
    expect(retire).toHaveBeenCalledTimes(2);
  });
});

describe("GarmentDetail: the delete confirm (round 22)", () => {
  it("deletes a piece with no runs, after asking, and goes back to the closet", async () => {
    const user = userEvent.setup();
    const remove = vi.fn<Props["remove"]>(deleted);
    const retire = vi.fn<Props["retire"]>(nothing);
    const { router } = await renderWithRouter(
      garment({ overrides: {}, props: { remove, retire } }),
    );
    const dropKept = vi.spyOn(router, "clearCache");

    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(remove).not.toHaveBeenCalled();
    expect(sheet()).toHaveAttribute("data-state", "confirm-delete");
    // No runs, so round 26's sheet is not on the page at all.
    expect(document.querySelectorAll("[data-part='sheet']")).toHaveLength(1);
    expect(sheetHeading("Delete the Harrier?")).toBeVisible();
    expect(within(sheet()).getByText("This can't be undone.")).toBeVisible();

    await user.click(within(sheet()).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/closet");
    });
    expect(remove).toHaveBeenCalledWith({ data: { itemId: "01ITEM" } });
    expect(retire).not.toHaveBeenCalled();
    // The closet kept from before still has the piece (#2546).
    await waitFor(() => {
      expect(dropKept).toHaveBeenCalledTimes(2);
    });
    // Round 26 #3: C says which piece went — in history state, which a
    // crafted link cannot carry, and never in the URL.
    expect(router.state.location.state).toMatchObject({
      deletedGarment: "Harrier",
    });
    expect(router.state.location.href).toBe("/closet");
  });

  it("says [ Deleting ] while it waits, and Not deleted when it fails", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<undefined>();
    await renderWithRouter(
      garment({ overrides: {}, props: { remove: () => pending.promise } }),
    );

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(within(sheet()).getByRole("button", { name: "Delete" }));
    expect(within(sheet()).getByText("Deleting")).toBeVisible();

    await act(async () => {
      pending.reject(new Error("D1 down"));
      await expect(pending.promise).rejects.toThrow("D1 down");
    });

    expect(await within(sheet()).findByText("Not deleted")).toBeVisible();
  });
});

describe("GarmentDetail: deleting a piece with runs (round 26 #3)", () => {
  it("asks whether to retire it instead, with the runs and bands it costs", async () => {
    const user = userEvent.setup();
    const remove = vi.fn<Props["remove"]>(deleted);
    const bandCount = vi.fn<NonNullable<Props["bandCount"]>>(() =>
      Promise.resolve(4),
    );
    await renderWithRouter(
      garment({
        overrides: { performance: performance({ runCount: 14 }) },
        props: { remove, bandCount },
      }),
    );

    // Not asked with the page: only the sheet wants it.
    expect(bandCount).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(remove).not.toHaveBeenCalled();
    expect(sheet()).toHaveAttribute("data-state", "delete-with-runs");
    expect(
      sheetHeading("Delete the Harrier? Retire it instead."),
    ).toBeVisible();
    expect(within(sheet()).getByText(/^It's on 14 runs\./)).toBeVisible();
    expect(
      within(sheet()).getByText("It comes off the kit of all 14 runs"),
    ).toBeVisible();
    expect(
      await within(sheet()).findByText("Its record in 4 temperature ranges"),
    ).toBeVisible();
    expect(bandCount).toHaveBeenCalledExactlyOnceWith({
      data: { itemId: "01ITEM" },
    });
  });

  it("renders the page, and the sheet, when the count fails", async () => {
    // Law 5: the count is one line of what a delete costs. A weather
    // lookup that fails (the server's `undefined`) or a request that never
    // arrives leaves that line out and takes nothing else with it.
    for (const bandCount of [
      () => Promise.resolve(undefined),
      () => Promise.reject(new TypeError("Failed to fetch")),
    ]) {
      const user = userEvent.setup();
      const { unmount } = await renderWithRouter(
        garment({
          overrides: { performance: performance({ runCount: 2 }) },
          props: { bandCount },
        }),
      );

      expect(
        screen.getByRole("heading", { level: 1, name: "Tracksmith Harrier" }),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Delete" }));

      expect(sheet()).toHaveAttribute("data-state", "delete-with-runs");
      expect(
        within(sheet()).getByText("It comes off the kit of all 2 runs"),
      ).toBeVisible();
      await act(async () => {
        await Promise.resolve();
      });
      expect(within(sheet()).queryByText(/^Its record in/)).toBeNull();
      expect(
        within(sheet()).getByRole("button", {
          name: "Delete it and its record",
        }),
      ).toBeVisible();
      unmount();
    }
  });

  it("deletes straight from the sheet, and lands on the closet saying so", async () => {
    const user = userEvent.setup();
    const remove = vi.fn<Props["remove"]>(deleted);
    const retire = vi.fn<Props["retire"]>(nothing);
    const { router } = await renderWithRouter(
      garment({
        overrides: { performance: performance({ runCount: 14 }) },
        props: { remove, retire },
      }),
    );

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(
      within(sheet()).getByRole("button", { name: "Delete it and its record" }),
    );

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/closet");
    });
    expect(remove).toHaveBeenCalledExactlyOnceWith({
      data: { itemId: "01ITEM" },
    });
    expect(retire).not.toHaveBeenCalled();
    expect(router.state.location.state).toMatchObject({
      deletedGarment: "Harrier",
    });
    expect(router.state.location.href).toBe("/closet");
  });

  it("retires from the same sheet, landing where a retire lands", async () => {
    const user = userEvent.setup();
    const remove = vi.fn<Props["remove"]>(deleted);
    const retire = vi.fn<Props["retire"]>(nothing);
    const { router } = await renderWithRouter(
      garment({
        overrides: { performance: performance({ runCount: 14 }) },
        props: { remove, retire },
      }),
    );

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(
      within(sheet()).getByRole("button", { name: "Retire it" }),
    );

    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ retired: true });
    });
    expect(retire).toHaveBeenCalledExactlyOnceWith({
      data: { itemId: "01ITEM" },
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it("keeps the sheet open under Not deleted when the delete fails", async () => {
    const user = userEvent.setup();
    const remove = vi
      .fn<Props["remove"]>()
      .mockRejectedValue(new Error("D1 down"));
    await renderWithRouter(
      garment({
        overrides: { performance: performance({ runCount: 3 }) },
        props: { remove },
      }),
    );

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(
      within(sheet()).getByRole("button", { name: "Delete it and its record" }),
    );

    expect(await within(sheet()).findByText("Not deleted")).toBeVisible();
    expect(sheet()).toHaveAttribute("data-state", "delete-with-runs");
  });

  it("closes on Cancel, deleting nothing", async () => {
    const user = userEvent.setup();
    const remove = vi.fn<Props["remove"]>(deleted);
    await renderWithRouter(
      garment({
        overrides: { performance: performance({ runCount: 3 }) },
        props: { remove },
      }),
    );

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(within(sheet()).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("heading", {
          name: "Delete the Harrier? Retire it instead.",
        }),
      ).toBeNull();
    });
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("GarmentDetail: each sheet owns its own failure", () => {
  it("does not carry a failed retire into the delete sheet", async () => {
    // One action shared by both sheets showed "Not retired" on the delete
    // sheet, and its Try again replayed the retire under "Delete the …?".
    const user = userEvent.setup();
    const retire = vi
      .fn<Props["retire"]>()
      .mockRejectedValue(new Error("D1 down"));
    const remove = vi.fn<Props["remove"]>(deleted);
    await renderWithRouter(
      garment({ overrides: {}, props: { retire, remove } }),
    );

    await user.click(
      within(part("actions")).getByRole("button", {
        name: "Retire",
      }),
    );
    await user.click(within(sheet()).getByRole("button", { name: "Retire" }));
    expect(await within(sheet()).findByText("Not retired")).toBeVisible();
    await user.click(within(sheet()).getByRole("button", { name: "Keep it" }));

    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(sheet()).toHaveAttribute("data-state", "confirm-delete");
    expect(within(sheet()).queryByText("Not retired")).toBeNull();
    expect(
      within(sheet()).queryByRole("button", { name: "Try again" }),
    ).toBeNull();
    await user.click(within(sheet()).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(remove).toHaveBeenCalledTimes(1);
    });
    expect(retire).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed retire's band when the retire sheet is reopened", async () => {
    // It is still true that the piece was not retired.
    const user = userEvent.setup();
    const retire = vi
      .fn<Props["retire"]>()
      .mockRejectedValue(new Error("D1 down"));
    await renderWithRouter(garment({ overrides: {}, props: { retire } }));

    await user.click(
      within(part("actions")).getByRole("button", {
        name: "Retire",
      }),
    );
    await user.click(within(sheet()).getByRole("button", { name: "Retire" }));
    await within(sheet()).findByText("Not retired");
    await user.click(within(sheet()).getByRole("button", { name: "Keep it" }));
    await user.click(
      within(part("actions")).getByRole("button", {
        name: "Retire",
      }),
    );

    expect(within(sheet()).getByText("Not retired")).toBeVisible();
  });
});

describe("GarmentDetail: the photo's address", () => {
  it("serves the stored version, so a replaced photo is never the cached one", async () => {
    await renderWithRouter(
      garment({
        overrides: photographed({ photoKey: "items/01USER/01ITEM/01V2" }),
      }),
    );
    expect(
      screen.getByRole("img", { name: "Tracksmith Harrier" }),
    ).toHaveAttribute("src", "/closet/photo/01ITEM/card?v=01V2");
  });
});
