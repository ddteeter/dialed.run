import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { GarmentDetail } from "../../src/modules/closet/components/GarmentDetail";
import type { LinkDetail } from "../../src/modules/closet/garment-link";
import type { WardrobeItemRow } from "../../src/modules/closet/service";
import { expectTheColumn } from "../ui/the-column";
import { keepAsPicked } from "../photo-steps";
import { drawnText, saidText } from "../modules/spoken-text";

/**
 * Garment detail against a fully populated row — every column carrying a
 * real value, a stored product link and a photo among them.
 */
const item: WardrobeItemRow = {
  id: "item-1",
  userId: "user-1",
  category: "top",
  type: "halfZip",
  layer: "mid",
  weight: "mid",
  fabric: "synthetic",
  windResistant: false,
  waterResistant: false,
  estTempLowC: 5,
  estTempHighC: 15,
  brand: "Janji",
  name: "Rover Half-Zip",
  size: "M",
  color: "Grey",
  colorName: "grey",
  colorHex: "#8b8b93",
  visibilityLevel: "plain",
  photoKey: "items/user-1/item-1/original",
  photoFingerprint: "0f10c00309a0810f",
  productUrl: "https://janji.com/p/rover-half-zip",
  productId: "prod-1",
  gender: "unisex",
  origin: "manual",
  idempotencyKey: "idem-1",
  retired: false,
  retiredAt: 1_700_000_000,
  visibility: "ok",
  createdAt: 1_700_000_000,
};

const detail = {
  item,
  isGeneric: false,
  uiGroup: "tops" as const,
  effective: {
    weight: "mid" as const,
    fabric: "synthetic" as const,
    windResistant: false,
    waterResistant: false,
  },
  tempRange: { lowC: 5, highC: 15 },
  performance: undefined,
  productDefaults: undefined,
  composition: undefined,
  linkDetail: { link: undefined, outcome: undefined, specSource: undefined },
  pairedItems: [],
  homeZone: undefined,
};

async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

function populated(uploadPhoto = vi.fn()): ReactElement {
  return (
    <GarmentDetail
      units={{ temp: "c", distance: "km" }}
      now={1_789_257_000}
      detail={detail}
      retire={vi.fn()}
      unretire={vi.fn()}
      remove={vi.fn()}
      uploadPhoto={uploadPhoto}
      removePhoto={vi.fn()}
      renderPhotoStep={keepAsPicked}
    />
  );
}

function withVisibility(visibility: typeof item.visibility): ReactElement {
  return (
    <GarmentDetail
      units={{ temp: "c", distance: "km" }}
      now={1_789_257_000}
      detail={{ ...detail, item: { ...item, visibility } }}
      retire={vi.fn()}
      unretire={vi.fn()}
      remove={vi.fn()}
      uploadPhoto={vi.fn()}
      removePhoto={vi.fn()}
      renderPhotoStep={keepAsPicked}
      photoChecking={<p>checking notice</p>}
    />
  );
}

describe("GarmentDetail: a photo being checked (R-69, round 27 #21)", () => {
  it.each(["pending", "flagged", "hidden_pending_review"] as const)(
    "shows the route's notice under the photo while it is %s",
    async (visibility) => {
      await renderWithRouter(withVisibility(visibility));
      expect(screen.getByText("checking notice")).toBeInTheDocument();
    },
  );

  it.each(["ok", "pass"] as const)(
    "says nothing once it is %s",
    async (visibility) => {
      await renderWithRouter(withVisibility(visibility));
      expect(screen.queryByText("checking notice")).not.toBeInTheDocument();
    },
  );
});

type Composition = Parameters<typeof GarmentDetail>[0]["detail"]["composition"];

function linked(
  linkDetail: LinkDetail,
  changes: Readonly<{
    item?: Partial<WardrobeItemRow>;
    composition?: Composition;
  }> = {},
): ReactElement {
  return (
    <GarmentDetail
      units={{ temp: "c", distance: "km" }}
      now={1_789_257_000}
      detail={{
        ...detail,
        item: { ...item, ...changes.item },
        composition: changes.composition,
        linkDetail,
      }}
      retire={vi.fn()}
      unretire={vi.fn()}
      remove={vi.fn()}
      uploadPhoto={vi.fn()}
      removePhoto={vi.fn()}
      renderPhotoStep={keepAsPicked}
    />
  );
}

const LINK = "https://janji.com/p/rover-half-zip";

/**
A field the runner left empty: the columns are nullable and null is the
value here, parsed rather than written.
*/
function unset(): null {
  return z.null().parse(JSON.parse("null"));
}
const FOUND = { kind: "found", source: "janji.com" } as const;

/**
The shop page's one line as drawn: its dot drawn, its comma not (#1639 A10).
*/
function outcomeLine(): string | undefined {
  const line = document.querySelector('[data-part="shop-page"] p');
  return line === null ? undefined : drawnText(line);
}

/**
The shop page's one line as said: no brackets, and a comma for the dot.
*/
function outcomeSaid(): string {
  return saidText(document.querySelector('[data-part="shop-page"] p'));
}

describe("GarmentDetail: the shop page and its one line (round 43 #94-95)", () => {
  it("draws no link and no line when closet's one read shows none", async () => {
    // Denied since it was saved, or never https: the row's link is there,
    // and E shows nothing of it (#95).
    await renderWithRouter(populated());

    expectTheColumn();
    expect(screen.queryByText("janji.com")).not.toBeInTheDocument();
    expect(document.querySelector('a[href^="/out/"]')).toBeNull();
    expect(document.querySelector('[data-part="shop-page"]')).toBeNull();
  });

  it("puts the shop page under the name, as ProductLink with its domain", async () => {
    await renderWithRouter(
      linked({
        link: LINK,
        outcome: { kind: "reading" },
        specSource: undefined,
      }),
    );

    const link = screen.getByRole("link", { name: "Shop page" });
    // Through /out, which opens this garment's stored link (#1680).
    expect(link).toHaveAttribute("href", "/out/g_item-1?d=janji.com");
    expect(link).toHaveAttribute("rel", "ugc nofollow");
    expect(screen.getByText("janji.com")).toHaveClass("text-quiet");
    const heading = screen.getByRole("heading", { level: 1 });
    expect(
      heading.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([
    [
      { kind: "reading" },
      "[Reading the page] · Usually under a minute",
      "Reading the page, Usually under a minute",
    ],
    [
      { kind: "nothing", source: "janji.com" },
      "[No specs on janji.com]",
      "No specs on janji.com",
    ],
    [
      { kind: "unread", source: "janji.com", isRetrying: true },
      "[Couldn't read janji.com] · Trying again today",
      "Couldn't read janji.com, Trying again today",
    ],
    [
      { kind: "unread", source: "janji.com", isRetrying: false },
      "[Couldn't read janji.com]",
      "Couldn't read janji.com",
    ],
    [
      { kind: "noIdentity" },
      "[Not read] · Add a brand and model",
      "Not read, Add a brand and model",
    ],
    [
      { kind: "mismatch" },
      "[Page doesn't match this piece] · Check the link",
      "Page doesn't match this piece, Check the link",
    ],
    [{ kind: "noProduct" }, "[Not read]", "Not read"],
    [
      { kind: "unconfirmed" },
      "[Not read yet] · Confirm your email to read it",
      "Not read yet, Confirm your email to read it",
    ],
  ] as const)("says %o as round 43 words it", async (outcome, words, said) => {
    await renderWithRouter(
      linked({ link: LINK, outcome, specSource: undefined }),
    );

    // Sentence case in the DOM; the uppercase is CSS (Mono xs). The dot
    // is drawn and said as a comma (#1639 A10).
    expect(outcomeLine()).toBe(words);
    expect(outcomeSaid()).toBe(said);
  });

  it("names no site it was denied", async () => {
    await renderWithRouter(
      linked({
        link: LINK,
        outcome: { kind: "nothing", source: undefined },
        specSource: undefined,
      }),
    );
    expect(outcomeLine()).toBe("[No specs on the page]");
  });

  it("keeps the site's own case inside the uppercase line", async () => {
    await renderWithRouter(
      linked({
        link: LINK,
        outcome: { kind: "nothing", source: "Rabbit.run" },
        specSource: undefined,
      }),
    );
    expect(screen.getByText("Rabbit.run")).toHaveClass("normal-case");
  });

  it("adds no clause about grey values when every value is the runner's", async () => {
    // The fixture's weight and fabric are the runner's own.
    await renderWithRouter(
      linked({ link: LINK, outcome: FOUND, specSource: "janji.com" }),
    );
    expect(outcomeLine()).toBe("[Specs from janji.com]");
    expect(screen.getByText("midweight")).toHaveClass("text-ink");
  });

  it("sets the words a step below the credit, so the credit reads as the composition's (N1-10)", async () => {
    await renderWithRouter(
      linked({ link: LINK, outcome: FOUND, specSource: "janji.com" }),
    );
    const words = screen.getByText("midweight").closest("p");
    expect(words).toHaveAttribute("data-part", "words");
    expect(words).toHaveClass("mt-2", "text-body");
  });

  it("draws the link with no line under it before enrichment has an outcome", async () => {
    await renderWithRouter(
      linked({ link: LINK, outcome: undefined, specSource: undefined }),
    );

    expect(screen.getByRole("link", { name: "Shop page" })).toHaveAttribute(
      "href",
      "/out/g_item-1?d=janji.com",
    );
    expect(outcomeLine()).toBeUndefined();
  });

  it("says grey values are the page's when one is, and greys exactly that one", async () => {
    // Weight left empty, so the product lent it.
    await renderWithRouter(
      linked(
        { link: LINK, outcome: FOUND, specSource: "janji.com" },
        { item: { weight: unset() } },
      ),
    );
    // #1118: drawn as before; said without naming a colour (owner,
    // 2026-12-03), until Design draws a mark (Design 400).
    const said = [
      ...document.querySelectorAll('[data-part="shop-page"] p .sr-only'),
    ].at(-1);
    // Said with the site, as each lent word is (#1635 A32).
    expect(said).toHaveTextContent(/^Some details are from janji\.com$/u);
    expect(said?.previousElementSibling).toHaveAttribute("aria-hidden", "true");
    expect(said?.previousElementSibling).toHaveTextContent(
      /^Gray details are from the page$/u,
    );
    expect(screen.getByText("midweight")).toHaveClass("text-quiet");
    expect(screen.getByText("synthetic")).toHaveClass("text-ink");
  });

  it("says lent values are the maker's page's when there is no site to name (#1635 A32)", async () => {
    await renderWithRouter(
      linked(
        {
          link: LINK,
          outcome: { kind: "found", source: undefined },
          specSource: undefined,
        },
        { item: { weight: unset() } },
      ),
    );
    const said = [
      ...document.querySelectorAll('[data-part="shop-page"] p .sr-only'),
    ].at(-1);
    expect(said).toHaveTextContent(/^Some details are from the maker's page$/u);
    expect(said?.previousElementSibling).toHaveTextContent(
      /^Gray details are from the page$/u,
    );
  });
});

/**
A garment whose words are the subject: the stored row and what it reads as.
*/
function words(
  effective: Partial<typeof detail.effective>,
  own: Partial<WardrobeItemRow>,
): ReactElement {
  return (
    <GarmentDetail
      units={{ temp: "c", distance: "km" }}
      now={1_789_257_000}
      detail={{
        ...detail,
        item: { ...item, ...own },
        effective: { ...detail.effective, ...effective },
      }}
      retire={vi.fn()}
      unretire={vi.fn()}
      remove={vi.fn()}
      uploadPhoto={vi.fn()}
      removePhoto={vi.fn()}
      renderPhotoStep={keepAsPicked}
    />
  );
}

describe("GarmentDetail: which words the page lent (round 43 #94)", () => {
  it("greys each word the runner left empty, and inks visibility, which is never lent", async () => {
    // Weight is the runner's; fabric, wind and water came from the page.
    await renderWithRouter(
      words(
        { windResistant: true, waterResistant: true },
        {
          fabric: unset(),
          windResistant: unset(),
          waterResistant: unset(),
          visibilityLevel: "hi_viz",
        },
      ),
    );

    expect(screen.getByText("midweight")).toHaveClass("text-ink");
    expect(screen.getByText("synthetic")).toHaveClass("text-quiet");
    expect(screen.getByText("wind resistant")).toHaveClass("text-quiet");
    expect(screen.getByText("water resistant")).toHaveClass("text-quiet");
    expect(screen.getByText("hi-viz")).toHaveClass("text-ink");
    // #1118: grey is not the only channel. Each lent word is heard with
    // where it came from, and only a lent one (owner, 2026-12-03). With
    // no site to name it is the maker's page (#1635 A32).
    const lent = ["synthetic", "wind resistant", "water resistant"];
    for (const word of lent) {
      expect(saidText(screen.getByText(word))).toBe(
        `${word}, from the maker's page`,
      );
      expect(drawnText(screen.getByText(word))).toBe(word);
    }
    for (const word of ["midweight", "hi-viz"]) {
      expect(screen.getByText(word)).toHaveTextContent(
        new RegExp(`^${word}$`, "u"),
      );
    }
  });

  it("names the site a lent word was read from (#1635 A32)", async () => {
    await renderWithRouter(
      linked(
        { link: undefined, outcome: undefined, specSource: "janji.com" },
        { item: { fabric: unset() } },
      ),
    );

    const lent = screen.getByText("synthetic");
    expect(saidText(lent)).toBe("synthetic, from janji.com");
    expect(drawnText(lent)).toBe("synthetic");
    expect(lent).toHaveClass("text-quiet");
    // The runner's own word is heard as drawn.
    expect(saidText(screen.getByText("midweight"))).toBe("midweight");
  });

  it("inks wind and water the runner answered themselves", async () => {
    await renderWithRouter(
      words(
        { windResistant: true, waterResistant: true },
        { windResistant: true, waterResistant: true },
      ),
    );

    expect(screen.getByText("wind resistant")).toHaveClass("text-ink");
    expect(screen.getByText("water resistant")).toHaveClass("text-ink");
  });

  it("says nothing of wind or water a piece does not resist", async () => {
    await renderWithRouter(words({}, {}));

    expect(screen.getByText("midweight")).toBeInTheDocument();
    expect(screen.queryByText("wind resistant")).toBeNull();
    expect(screen.queryByText("water resistant")).toBeNull();
  });
});

describe("GarmentDetail: composition names its source (round 43 #94)", () => {
  const composition = {
    verbatim: "100% recycled polyester",
    parts: [],
  } as const;

  it("names the site its composition was read from", async () => {
    await renderWithRouter(
      linked(
        { link: undefined, outcome: undefined, specSource: "janji.com" },
        { composition: { ...composition, parts: [] } },
      ),
    );

    const kicker = screen.getByRole("heading", { name: /composition/i });
    // The dot drawn, a comma said (#1639's glyph sweep).
    expect(drawnText(kicker)).toBe("Composition · from janji.com");
    expect(saidText(kicker)).toBe("Composition, from janji.com");
    expect(screen.getByText("janji.com")).toHaveClass("normal-case");
  });

  it("keeps the plain kicker for a composition no page gave", async () => {
    await renderWithRouter(
      linked(
        { link: undefined, outcome: undefined, specSource: undefined },
        { composition: { ...composition, parts: [] } },
      ),
    );

    expect(
      screen.getByRole("heading", { name: "Made of" }),
    ).toBeInTheDocument();
  });
});

describe("GarmentDetail: the photo well at width", () => {
  it("goes to solid ink while a replacement is over the photo", async () => {
    // Bend 1's "one state change", as round 22 draws it — on the filled
    // well too, because Replace is a drop target at desk.
    await renderWithRouter(populated());

    const well = document.querySelector<HTMLElement>(
      "[data-part='photo-well']",
    );
    expect(well).toHaveAttribute("data-state", "filled");

    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([1])], "kit.png"));
    fireEvent.dragOver(well ?? document.body, { dataTransfer: transfer });

    expect(well).toHaveAttribute("data-state", "drag-over");
  });

  it("takes a dropped file down the same path as a chosen one", async () => {
    // "Face-blur runs the same WASM path on the dropped file — do not
    // fork it." The upload callback is the proof: one handler, reached
    // either way.
    const uploadPhoto = vi.fn().mockResolvedValue({ ok: true, photoKey: "k" });
    await renderWithRouter(populated(uploadPhoto));

    const well = document.querySelector<HTMLElement>(
      "[data-part='photo-well']",
    );
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([new Uint8Array([1])], "kit.png", { type: "image/png" }),
    );
    fireEvent.drop(well ?? document.body, { dataTransfer: transfer });

    await waitFor(() => {
      expect(uploadPhoto).toHaveBeenCalledTimes(1);
    });
  });
});

function withCorrection(
  changes: Readonly<{ productId?: string | null; composition?: Composition }>,
) {
  const actions = {
    loadContext: vi.fn().mockResolvedValue({
      brandName: "Janji",
      productName: "Rover",
      current: {},
      waiting: [],
      homeZone: undefined,
    }),
    fileCorrection: vi.fn().mockResolvedValue(undefined),
  };
  const element = (
    <GarmentDetail
      units={{ temp: "c", distance: "km" }}
      now={1_789_257_000}
      detail={{
        ...detail,
        item: {
          ...item,
          productId:
            changes.productId === undefined
              ? item.productId
              : changes.productId,
        },
        composition: changes.composition,
      }}
      retire={vi.fn()}
      unretire={vi.fn()}
      remove={vi.fn()}
      uploadPhoto={vi.fn()}
      removePhoto={vi.fn()}
      renderPhotoStep={keepAsPicked}
      correction={actions}
    />
  );
  return { element, actions };
}

/**
WRONG?'s name: the drawn word first, then what it does (#1635 A14).
*/
const WRONG = "Wrong? Suggest a correction";

describe("GarmentDetail: WRONG? › (R-74, R48·129)", () => {
  const COMPOSITION = { verbatim: "100% merino", parts: [] };

  it("is drawn as the word, heard as what it does, and says it opens a sheet (#1635 A14)", async () => {
    const { element } = withCorrection({ composition: COMPOSITION });
    await renderWithRouter(element);
    const wrong = screen.getByRole("button", { name: WRONG });
    expect(wrong).toHaveAttribute("aria-haspopup", "dialog");
    // Nothing drawn changes: the word and its chevron.
    expect(drawnText(wrong)).toBe("Wrong? ›");
  });

  it("sits on the composition's labelled line and opens the sheet for this piece's product", async () => {
    const { element, actions } = withCorrection({ composition: COMPOSITION });
    await renderWithRouter(element);
    const wrong = screen.getByRole("button", { name: WRONG });
    expect(wrong.closest("section")).toHaveTextContent("Made of");
    // #1125: described by the piece, as Edit, Retire and Delete are, so
    // it is heard as about this piece, not as a challenge to the line
    // before it.
    const heading = screen.getByRole("heading", { level: 1 });
    expect(wrong).toHaveAttribute("aria-describedby", heading.id);
    expect(wrong).toHaveAccessibleDescription(heading.textContent);
    expect(actions.loadContext).not.toHaveBeenCalled();
    fireEvent.click(wrong);
    expect(
      await screen.findByRole("heading", { name: "Suggest a correction" }),
    ).toBeVisible();
    expect(actions.loadContext).toHaveBeenCalledWith({
      data: { productId: "prod-1" },
    });
  });

  it("stands alone when there is no composition to hang it on", async () => {
    const { element } = withCorrection({});
    await renderWithRouter(element);
    const wrong = screen.getByRole("button", { name: WRONG });
    expect(wrong.closest("section")).toBeNull();
    expect(wrong.closest("[data-part='composition']")).not.toBeNull();
    // C-05: at the left in a row of its own, not stretched and centred.
    expect(wrong.parentElement).toHaveAttribute("data-part", "wrong-alone");
    expect(wrong.parentElement).toHaveClass("flex");
    // A full target whose box is pulled back to its line (191e).
    expect(wrong).toHaveClass("target", "-my-3.5");
  });

  it("is not offered for a piece with no shared product", async () => {
    const { element } = withCorrection({
      productId: unset(),
      composition: COMPOSITION,
    });
    await renderWithRouter(element);
    expect(screen.queryByRole("button", { name: WRONG })).toBeNull();
  });

  it("is not offered without the route's actions", async () => {
    await renderWithRouter(
      linked(detail.linkDetail, { composition: COMPOSITION }),
    );
    expect(screen.queryByRole("button", { name: WRONG })).toBeNull();
  });

  it("opens a fresh sheet after the last one closed", async () => {
    const { element, actions } = withCorrection({ composition: COMPOSITION });
    await renderWithRouter(element);
    // The page's own confirm sheets, there before WRONG? opens one.
    const shut = document.querySelectorAll("dialog").length;
    fireEvent.click(screen.getByRole("button", { name: WRONG }));
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: "Suggest a correction" }),
      ).toBeNull();
    });
    // Closed is gone, not a shut dialog left behind.
    expect(document.querySelectorAll("dialog")).toHaveLength(shut);
    fireEvent.click(screen.getByRole("button", { name: WRONG }));
    expect(
      await screen.findByRole("heading", { name: "Suggest a correction" }),
    ).toBeVisible();
    expect(actions.loadContext).toHaveBeenCalledTimes(2);
  });
});
