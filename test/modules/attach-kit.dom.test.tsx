import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JSX, ReactElement } from "react";
import { useState } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { z } from "zod";

import type { RenderAddPiece } from "../../src/modules/feed/attach/components/EmptyCloset";
import type { AttachContext } from "../../src/modules/feed/attach/attach-context";
import { AttachKit } from "../../src/modules/feed/attach/components/AttachKit";
import type { UiGroup } from "../../src/modules/feed/groups";
import type { PickerGroup } from "../../src/modules/feed/attach/picker";
import type { BandRun } from "../../src/modules/feed/entries/band-runs";
import type { PrefillCandidate } from "../../src/modules/feed/attach/prefill";
import { TERMS_NOT_ACCEPTED_CODE } from "../../src/lib/auth-signal";
import { maxPhotosPerEntry } from "../../src/lib/photo-constraints";
import type { PhotoStep } from "../../src/ui";
import {
  ACTION_PRIMARY,
  INK_HOVER_CLASS,
  MONO_CLASS,
  TermsRefusalAnswer,
} from "../../src/ui";
import { expectAvailable, expectBusy } from "../ui/unavailable";
import { queryWeatherCredit, WEATHER_CREDIT } from "../ui/weather-credit";
import { atWidth, expectBellEnding, withBell } from "./feed-fixtures";
import { keepAsPicked } from "../photo-steps";
import { drawnText, saidText } from "./spoken-text";

const FROM_DRAWN = "Most likely · from feels 39° damp, Fri Aug 14";
// Its reading in words, as the header's is (#1634 A45).
const FROM_SAID = "Most likely, from feels like 39 degrees, damp, Fri Aug 14";

/**
 * The suggestion card's "Most likely · from …" line, found by what it
 * draws: its dot is drawn and its comma said (#1639 A9), so its text
 * holds both.
 */
function fromLine(): Promise<HTMLElement> {
  return screen.findByText(
    (_content, element) =>
      element !== null &&
      element.id !== "" &&
      drawnText(element).startsWith("Most likely · from"),
  );
}

/**
 * Any law 8b key (design 321). `expect.any` is typed `any`; `unknown`
 * keeps it out of no-unsafe-assignment.
 */
const A_KEY: unknown = expect.any(String);

/**
 * Attach the kit (screen A2), to round 22's two frames and round 20's
 * rules: the picker from the first frame, only most-likely waiting, a kit
 * required, the photo here rather than on A3, and a failed attach that
 * says "nothing attached" under the button rather than in a pink line.
 */
const NOTHING = z.null().parse(JSON.parse("null"));

async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute();
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => element,
  });
  const verdictRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/feed/verdict/$entryId",
    component: () => <p>Verdict time</p>,
  });
  const runsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/runs",
    component: () => <p>Runs</p>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, verdictRoute, runsRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return { router, ...render(<RouterProvider router={router} />) };
}

/**
A promise that never settles — the "still waiting" state.
*/
function neverSettles<T>(): Promise<T> {
  return new Promise<T>(() => {
    // deliberately never resolved
  });
}

const conditions = {
  tempC: 5,
  feelsLikeC: 3,
  precipMm: 1,
  condition: "Rain",
  windKph: 5,
  source: "visualcrossing" as const,
  timeZone: "America/Chicago",
  span: { minTempC: 5, maxTempC: 5, minFeelsLikeC: 3, maxFeelsLikeC: 3 },
};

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
    photo: undefined,
    typeWord: "Top",
    retired: false,
    ...overrides,
  };
}

const HOUDINI = "01HQA00000000000000000000A";
const HARRIER = "01HQA00000000000000000000B";
const SINGLET = "01HQA00000000000000000000C";
const TIGHTS = "01HQA00000000000000000000D";
const GLOVES = "01HQA00000000000000000000E";

const GROUPS: PickerGroup[] = [
  {
    group: "tops",
    items: [
      piece(HOUDINI, "Houdini", { brand: "Patagonia" }),
      piece(HARRIER, "Harrier", { untested: true }),
      piece(SINGLET, "Singlet", { matches: false }),
    ],
    matchCount: 2,
    hiddenByFilterCount: 1,
  },
  {
    group: "bottoms",
    items: [
      piece(TIGHTS, "Tights", { category: "bottom", typeWord: "Bottom" }),
    ],
    matchCount: 1,
    hiddenByFilterCount: 0,
  },
  {
    group: "hands_head",
    items: [
      piece(GLOVES, "Gloves", { category: "gloves", typeWord: "Gloves" }),
    ],
    matchCount: 1,
    hiddenByFilterCount: 0,
  },
];

function context(overrides: Partial<AttachContext> = {}): AttachContext {
  return {
    distanceM: 9978,
    conditions,
    groups: GROUPS,
    entryId: undefined,
    isWeatherPending: false,
    ...overrides,
  };
}

function candidate(
  overrides: Partial<PrefillCandidate> = {},
): PrefillCandidate {
  return {
    entryId: "01PREV",
    itemIds: [HOUDINI, TIGHTS],
    // Feels 4°C, 39°F: what the card says it is from (#1256), never the
    // 43°F air.
    conditions: { ...conditions, tempC: 6, feelsLikeC: 4 },
    // 2026-08-14T12:00Z — a Friday in Chicago.
    startedAt: Math.floor(Date.UTC(2026, 7, 14, 12) / 1000),
    runnerZone: undefined,
    feelsLikeDeltaC: 1.4,
    ...overrides,
  };
}

interface Overrides {
  runId?: string;
  context?: AttachContext;
  contextFor?: () => Promise<AttachContext | undefined>;
  prefillFor?: () => Promise<PrefillCandidate | undefined>;
  attachKit?: (input: {
    data: { runId: string; itemIds: string[]; idempotencyKey: string };
  }) => Promise<{ entryId: string }>;
  piecesFor?: (input: {
    data: { entryId: string };
  }) => Promise<{ revision: number } | undefined>;
  changePieces?: (input: {
    data: { entryId: string; itemIds: string[]; seenRevision: number };
  }) => Promise<unknown>;
  uploadPhoto?: (input: {
    data: FormData;
  }) => Promise<{ key: string } | { refusal: string }>;
  renderPhotoStep?: PhotoStep;
  renderAddPiece?: RenderAddPiece;
  units?: { temp: "f" | "c"; distance: "mi" | "km" };
  bandRunsFor?: (input: {
    data: { bandFloorC: number };
  }) => Promise<readonly BandRun[]>;
  run?: Partial<RunFacts>;
  pushed?: UiGroup;
  onPush?: (group: UiGroup) => void;
  onPushDone?: () => void;
}

interface RunFacts {
  startedAt: number;
  durationS: number;
  deviceName: string | undefined;
  clockZone: string | undefined;
}

/**
 * 2026-08-29T11:04Z — Sat Aug 29, 6:04 AM in Chicago — and 51:38 long.
 */
const RUN: RunFacts = {
  startedAt: Math.floor(Date.UTC(2026, 7, 29, 11, 4) / 1000),
  durationS: 3098,
  deviceName: undefined,
  clockZone: "America/Chicago",
};

const noPush = () => {
  // A2 is the page in these tests unless one says otherwise.
};

/**
 * F's slot, for the tests whose closet is not empty: it draws nothing.
 */
function noAdd(): ReactElement | undefined {
  return undefined;
}

function attach(overrides: Overrides = {}) {
  return (
    <AttachKit
      units={overrides.units ?? { temp: "f", distance: "mi" }}
      runId={overrides.runId ?? "01RUN"}
      context={overrides.context ?? context()}
      run={{ ...RUN, ...overrides.run }}
      pushed={overrides.pushed}
      onPush={overrides.onPush ?? noPush}
      onPushDone={overrides.onPushDone ?? noPush}
      contextFor={overrides.contextFor ?? neverSettles}
      prefillFor={overrides.prefillFor ?? (() => Promise.resolve(undefined))}
      bandRunsFor={overrides.bandRunsFor ?? (() => Promise.resolve([]))}
      attachKit={
        overrides.attachKit ?? (() => Promise.resolve({ entryId: "01NEW" }))
      }
      piecesFor={
        overrides.piecesFor ?? (() => Promise.resolve({ revision: 0 }))
      }
      changePieces={overrides.changePieces ?? (() => Promise.resolve())}
      uploadPhoto={
        overrides.uploadPhoto ?? (() => Promise.resolve({ key: "k" }))
      }
      renderPhotoStep={overrides.renderPhotoStep ?? keepAsPicked}
      renderAddPiece={overrides.renderAddPiece ?? noAdd}
    />
  );
}

function primary(): HTMLElement {
  return screen.getByRole("button", { name: "Next — did it work?" });
}

function region(slot: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    `[data-slot='${CSS.escape(slot)}'], [data-part='${CSS.escape(slot)}']`,
  );
  if (found === null) throw new Error(`no ${slot} region`);
  return found;
}

function addBox(): HTMLElement {
  return region("add-photo");
}

/**
 * The photo row's drawn message, by its id: a query for a sentence the
 * screen may also say elsewhere names where it is drawn.
 */
const ROW = { selector: "#photo-row-message" };

function photoInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    "[data-part='add-photo'] input[type='file']",
  );
  if (input === null) throw new Error("no photo input");
  return input;
}

/**
 * Each preview named for its file, for a test that holds several: the
 * row keys its thumbnails by their source.
 */
function namedPreviews(): void {
  vi.spyOn(URL, "createObjectURL").mockImplementation((file) =>
    file instanceof File ? `blob:${file.name}` : "blob:other",
  );
}

/**
The held photos' thumbnails, in the row's order.
*/
function thumbnails(): HTMLElement[] {
  return screen.queryAllByRole("button", { name: /^Photo \d+ of \d+$/u });
}

/**
Opens a thumbnail's full photo and presses its Remove.
*/
async function removePhoto(
  user: ReturnType<typeof userEvent.setup>,
  name = "Photo 1 of 1",
): Promise<void> {
  await user.click(await screen.findByRole("button", { name }));
  await user.click(screen.getByRole("button", { name: "Remove photo" }));
}

function jpeg(name = "kit.jpg", bytes = 3): File {
  return new File([new Uint8Array(bytes)], name, { type: "image/jpeg" });
}

/**
 * The preview's object URL, spied rather than stubbed wholesale: the
 * router constructs `URL`s of its own, and a plain object standing in for
 * the class would take the constructor away from it.
 */
const createObjectURL = vi.fn<(file: Blob | MediaSource) => string>(
  () => "blob:preview",
);
const revokeObjectURL = vi.fn<(url: string) => void>();

beforeEach(() => {
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  vi.spyOn(URL, "createObjectURL").mockImplementation(createObjectURL);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(revokeObjectURL);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AttachKit: the header", () => {
  it("says how far, in what, and how many pieces — none yet", async () => {
    // "6.2 MI · 41°F DAMP · 0 PIECES": a kit is required, and the count
    // is how "nothing yet" is said.
    await renderWithRouter(attach());

    const header = screen.getByRole("banner");
    // Ink on the phone, the title line from `wide` (DS0 bend 4).
    expect(header).toHaveAttribute("data-ground", "ink-until-wide");
    expect(within(header).getByRole("heading", { level: 1 })).toHaveClass(
      "wide:text-title",
    );
    expect(
      within(header).getByRole("heading", {
        level: 1,
        name: "What did you wear?",
      }),
    ).toBeVisible();
    const line = within(header).getByText("6.2 mi · 41°F damp · 0 pieces");
    expect(line).toBeVisible();
    // Round 52 #158: drawn for the eye, said in words.
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(line.nextElementSibling).toHaveClass("sr-only");
    expect(line.nextElementSibling).toHaveTextContent(
      "6.2 miles, 41 degrees Fahrenheit, damp, 0 pieces",
    );
    // Nothing to announce until something happens.
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
  });

  it("counts the pieces as they are chosen, one and then many", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    expect(screen.getByText("6.2 mi · 41°F damp · 1 piece")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Tights" }));
    expect(screen.getByText("6.2 mi · 41°F damp · 2 pieces")).toBeVisible();
  });

  it("loses its temperature cell when the run has no conditions", async () => {
    await renderWithRouter(
      attach({
        context: context({ conditions: undefined }),
        units: { temp: "c", distance: "km" },
      }),
    );

    expect(screen.getByText("10.0 km · 0 pieces")).toBeVisible();
  });

  it("writes the temperature in the runner's own unit", async () => {
    await renderWithRouter(attach({ units: { temp: "c", distance: "km" } }));

    expect(screen.getByText("10.0 km · 5°C damp · 0 pieces")).toBeVisible();
    expect(
      screen.getByText("10.0 kilometres, 5 degrees Celsius, damp, 0 pieces"),
    ).toHaveClass("sr-only");
  });

  it("credits Visual Crossing under the sub-line that carries its reading (D-144)", async () => {
    await renderWithRouter(attach());

    expect(queryWeatherCredit(screen.getByRole("banner"))).not.toBeNull();
    // Once for the screen: the filter and MOST LIKELY repeat the reading.
    expect(screen.getAllByRole("link", { name: WEATHER_CREDIT })).toHaveLength(
      1,
    );
  });

  it("credits nobody for conditions that are not the provider's", async () => {
    await renderWithRouter(
      attach({
        context: context({ conditions: { ...conditions, source: "manual" } }),
      }),
    );
    expect(queryWeatherCredit(document.body)).toBeNull();
  });
});

function rail(): HTMLElement {
  const found = document.querySelector<HTMLElement>("[data-part='rail']");
  if (found === null) throw new Error("no rail");
  return found;
}

describe("AttachKit: the rail at the desk (round 25)", () => {
  it("sets the run beside the picker, read-only, at the desk only", async () => {
    await renderWithRouter(attach());

    expect(rail()).toHaveClass("hidden", "desk:flex");
    // A3's card (Round 55 · 242): the run's day and time on its own zone,
    // how far and how long, then the reading.
    const heading = within(rail()).getByRole("heading", {
      name: "This run, Sat Aug 29, 6:04 AM",
    });
    // The dots are drawn, the commas said (#1639).
    expect(drawnText(heading)).toBe("This run · Sat Aug 29 · 6:04 AM");
    expect(saidText(heading)).toBe("This run, Sat Aug 29, 6:04 AM");
    const reading = within(rail()).getByText("41°F damp · feels 37°");
    expect(reading.parentElement).toHaveClass("text-dialed-text");
    // Round 52 #158: both of the rail's lines are said in words.
    expect(reading.nextElementSibling).toHaveTextContent(
      "41 degrees Fahrenheit, damp, feels like 37 degrees",
    );
    expect(within(rail()).getByText("6.2 mi · 51:38")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(rail()).toHaveTextContent("6.2 miles, 51 minutes 38 seconds");
    expect(rail().querySelector("input, button, [role='radio']")).toBeNull();
  });

  it("reads the run on its summary's clock, not the reading's zone", async () => {
    // P2a-02: the run's zone, else its runner's home zone, resolved by the
    // run summary. Here the summary says New York while the reading says
    // Chicago: the card follows the summary.
    await renderWithRouter(attach({ run: { clockZone: "America/New_York" } }));

    expect(
      within(rail()).getByRole("heading", {
        name: "This run, Sat Aug 29, 7:04 AM",
      }),
    ).toBeInTheDocument();
  });

  it("marks a run with no clock as UTC rather than print it bare", async () => {
    await renderWithRouter(
      attach({
        run: { clockZone: undefined },
        context: context({ conditions: undefined }),
      }),
    );

    expect(
      within(rail()).getByRole("heading", {
        name: "This run, Sat Aug 29, 11:04 AM UTC",
      }),
    ).toBeInTheDocument();
  });

  it("names no conditions for a run with none", async () => {
    await renderWithRouter(
      attach({ context: context({ conditions: undefined }) }),
    );

    expect(rail()).toHaveTextContent("6.2 mi");
    expect(rail()).not.toHaveTextContent("damp");
  });
});

describe("AttachKit: the rail's band history (round 25)", () => {
  const evidence: BandRun[] = [
    {
      id: "01OLD1",
      runId: "01RUN1",
      day: "Aug 14",
      conditions: { ...conditions, tempC: 6 },
      verdict: 0,
      pieces: [
        { itemId: "01P0", name: "Harrier" },
        { itemId: "01P1", name: "Bandit split" },
      ],
    },
    {
      id: "01OLD2",
      runId: "01RUN2",
      day: "Aug 3",
      conditions: { ...conditions, tempC: 4, precipMm: 4 },
      verdict: -1,
      pieces: [{ itemId: "01P0", name: "Green L/S crew" }],
    },
  ];

  it("asks for the run's own band once the screen is drawn, and lists what came", async () => {
    const bandRunsFor = vi.fn(() => Promise.resolve(evidence));
    await renderWithRouter(attach({ bandRunsFor }));

    const heading = await within(rail()).findByRole("heading", {
      name: "Last 2 in 32 to 41 degrees",
    });
    // Feels 3°C: the 0–5° band.
    expect(bandRunsFor).toHaveBeenCalledWith({ data: { bandFloorC: 0 } });
    // Round 53 #162.3: the band is drawn as a range and said in words.
    expect(within(heading).getByText("Last 2 in 32–41°")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    const card = heading.closest("section");
    const rows = card?.querySelectorAll("[data-part='band-run']") ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Aug 14");
    expect(rows[0]).toHaveTextContent("43° damp");
    expect(rows[1]).toHaveTextContent("39° wet");
    expect(rows[1]).toHaveTextContent("Green L/S crew");
    expect(card?.querySelector("a, button, input")).toBeNull();
  });

  it("names the band without a count when nothing is in it yet", async () => {
    await renderWithRouter(attach({ bandRunsFor: () => Promise.resolve([]) }));

    expect(
      await within(rail()).findByRole("heading", {
        name: "In 32 to 41 degrees",
      }),
    ).toBeInTheDocument();
    expect(rail()).toHaveTextContent("No runs in these temps yet.");
  });

  it("keeps the rail to the run while the history is on its way", async () => {
    await renderWithRouter(
      attach({ bandRunsFor: () => neverSettles<readonly BandRun[]>() }),
    );
    expect(within(rail()).getAllByRole("heading")).toHaveLength(1);
  });

  it("keeps the rail to the run when the history cannot be read (law 5)", async () => {
    const bandRunsFor = vi.fn(() => Promise.reject(new Error("D1 down")));
    await renderWithRouter(attach({ bandRunsFor }));
    await waitFor(() => {
      expect(bandRunsFor).toHaveBeenCalled();
    });
    expect(within(rail()).getAllByRole("heading")).toHaveLength(1);
    expect(rail()).not.toHaveTextContent("No runs in these temps yet.");
  });

  it("asks again, and names the new band, when the run's conditions change", async () => {
    const user = userEvent.setup();
    const bandRunsFor = vi.fn(() => Promise.resolve(evidence));
    function Switching() {
      const [shown, setShown] = useState(context());
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setShown(
                context({
                  conditions: { ...conditions, feelsLikeC: 12, precipMm: 0 },
                }),
              );
            }}
          >
            Warmer run
          </button>
          {attach({ context: shown, bandRunsFor })}
        </>
      );
    }
    await renderWithRouter(<Switching />);
    await within(rail()).findByRole("heading", {
      name: "Last 2 in 32 to 41 degrees",
    });

    await user.click(screen.getByRole("button", { name: "Warmer run" }));

    // Feels 12°C: the 10–15° band.
    expect(
      await within(rail()).findByRole("heading", {
        name: "Last 2 in 50 to 59 degrees",
      }),
    ).toBeInTheDocument();
    expect(bandRunsFor).toHaveBeenLastCalledWith({ data: { bandFloorC: 10 } });
  });

  it("asks nothing for a run with no conditions, which has no band", async () => {
    const bandRunsFor = vi.fn(() => Promise.resolve(evidence));
    await renderWithRouter(
      attach({ context: context({ conditions: undefined }), bandRunsFor }),
    );
    expect(bandRunsFor).not.toHaveBeenCalled();
    expect(within(rail()).getAllByRole("heading")).toHaveLength(1);
  });
});

describe("AttachKit: most likely", () => {
  it("waits on the suggestion alone, with the picker already live", async () => {
    // Round 22, "A2 Waiting": only most-likely changes. The picker, the
    // photo row and the button are there from the first frame.
    await renderWithRouter(attach({ prefillFor: neverSettles }));

    const waiting = region("most-likely");
    expect(waiting).toHaveAttribute("data-state", "waiting");
    expect(waiting).toHaveAttribute("aria-busy", "true");
    expect(within(waiting).getByText("Most likely")).toBeVisible();
    expect(
      within(waiting).getByText("Checking what you wore at feels 37°"),
    ).toBeVisible();
    expect(waiting.querySelectorAll(".breathe")).toHaveLength(2);

    expect(
      screen.getByRole("button", { name: "Patagonia Houdini" }),
    ).toBeVisible();
    expect(primary()).toBeVisible();
    expect(document.querySelector("[data-part='photo-row']")).not.toBeNull();
    // "OR PICK FROM THE CLOSET" while a suggestion may yet come.
    expect(screen.getByText("Or pick from the closet")).toBeVisible();
  });

  it("waits without a temperature to name when the run has none", async () => {
    await renderWithRouter(
      attach({
        context: context({ conditions: undefined }),
        prefillFor: neverSettles,
      }),
    );

    // Nothing to say in words: drawn and said once, as it is.
    const waiting = region("most-likely");
    expect(within(waiting).getByText("Checking what you wore")).toBeVisible();
    expect(waiting.querySelector(".sr-only")).toBeNull();
    expect(saidText(waiting)).toBe("Most likelyChecking what you wore");
  });

  it("asks for the suggestion by the run, once", async () => {
    const prefillFor = vi.fn(() => Promise.resolve(undefined));
    await renderWithRouter(attach({ prefillFor }));

    await waitFor(() => {
      expect(prefillFor).toHaveBeenCalledTimes(1);
    });
    expect(prefillFor).toHaveBeenCalledWith({ data: { runId: "01RUN" } });
  });

  it("asks again when the screen moves on to another run", async () => {
    const user = userEvent.setup();
    const prefillFor = vi.fn(() => Promise.resolve(undefined));
    function TwoRuns(): JSX.Element {
      const [runId, setRunId] = useState("01RUN");
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setRunId("02RUN");
            }}
          >
            Another run
          </button>
          <AttachKit
            units={{ temp: "f", distance: "mi" }}
            runId={runId}
            context={context()}
            run={RUN}
            pushed={undefined}
            onPush={noPush}
            onPushDone={noPush}
            contextFor={neverSettles}
            prefillFor={prefillFor}
            bandRunsFor={() => Promise.resolve([])}
            attachKit={() => Promise.resolve({ entryId: "01NEW" })}
            piecesFor={() => Promise.resolve({ revision: 0 })}
            changePieces={() => Promise.resolve()}
            uploadPhoto={() => Promise.resolve({ key: "k" })}
            renderAddPiece={noAdd}
            renderPhotoStep={keepAsPicked}
          />
        </>
      );
    }
    await renderWithRouter(<TwoRuns />);

    await user.click(screen.getByRole("button", { name: "Another run" }));

    await waitFor(() => {
      expect(prefillFor).toHaveBeenLastCalledWith({ data: { runId: "02RUN" } });
    });
  });

  it("says in one line that there is no usual kit yet — no card", async () => {
    // "One line, no card: an empty card is a promise we're not keeping."
    await renderWithRouter(attach());

    const none = await screen.findByText("No usual kit at feels 37° yet.");
    const block = region("most-likely");
    expect(block).toHaveAttribute("data-state", "none");
    expect(block).toContainElement(none);
    expect(
      screen.getByText(
        "Pick what you wore. We’ll suggest a kit next time the weather is like this.",
      ),
    ).toBeVisible();
    expect(block).not.toHaveClass("rounded-card");
    // "OR PICK" loses its OR.
    expect(screen.getByText("From the closet")).toBeVisible();
    expect(screen.queryByText("Or pick from the closet")).toBeNull();
  });

  it("names the missing weather, and drops the sub-line, when the run has none", async () => {
    await renderWithRouter(
      attach({ context: context({ conditions: undefined }) }),
    );

    await waitFor(() => {
      expect(region("most-likely")).toHaveAttribute("data-state", "none");
    });
    const none = within(region("most-likely")).getByText(
      "No weather on this run, so no suggestion.",
    );
    expect(none).toBeVisible();
    // Said once, by the region; with no measure in it, drawn once too.
    expect(none.textContent).toBe("No weather on this run, so no suggestion.");
    expect(screen.queryByText(/next time the weather is like this/)).toBeNull();
  });

  it("treats a suggestion that failed to load as no suggestion", async () => {
    // Degrade, don't fail: the picker is already the way on.
    await renderWithRouter(
      attach({ prefillFor: () => Promise.reject(new Error("D1 down")) }),
    );

    expect(
      await screen.findByText("No usual kit at feels 37° yet."),
    ).toBeVisible();
  });

  it("offers the suggestion: where it is from, the pieces, and one tap", async () => {
    await renderWithRouter(
      attach({ prefillFor: () => Promise.resolve(candidate()) }),
    );

    const card = await fromLine();
    // The dot is drawn, the comma said (#1639 A9).
    expect(drawnText(card)).toBe(FROM_DRAWN);
    expect(saidText(card)).toBe(FROM_SAID);
    expect(
      [...card.querySelectorAll("[aria-hidden='true']")].map(
        (dot) => dot.textContent,
      ),
    ).toStrictEqual(["Most likely · from", "feels 39° damp,"]);
    const block = region("most-likely");
    expect(block).toHaveAttribute("data-state", "suggestion");
    expect(block).toContainElement(card);
    expect(block).toHaveClass("bg-hi-viz");
    // R58·305: paper in both themes, so That's it is ink on a dark page.
    expect(block).toHaveAttribute("data-ground", "paper");
    const pieces = within(block)
      .getAllByRole("listitem", { hidden: true })
      .map((li) => li.textContent);
    expect(pieces).toEqual(["Houdini", "Tights"]);
    // The screen's region says the suggestion, so the card's line and
    // pieces are drawn only: heard once (#1634 A7). That's it keeps the
    // line as its description.
    expect(screen.getByRole("status")).toHaveTextContent(/^Most likely: /u);
    expect(card.closest("[aria-hidden='true']")).not.toBeNull();
    expect(within(block).getByRole("list", { hidden: true })).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "That’s it" }),
    ).toHaveAccessibleDescription(FROM_SAID);
  });

  it("dates the suggested kit's run where it was run, over the runner's zone", async () => {
    // 03:30 UTC on Sat Aug 15 is still Friday evening in Chicago, where the
    // run was observed, and already Saturday in Tokyo, where the runner
    // lives now.
    const lateEvening = Math.floor(Date.UTC(2026, 7, 15, 3, 30) / 1000);
    await renderWithRouter(
      attach({
        prefillFor: () =>
          Promise.resolve(
            candidate({ startedAt: lateEvening, runnerZone: "Asia/Tokyo" }),
          ),
      }),
    );

    expect(drawnText(await fromLine())).toBe(FROM_DRAWN);
  });

  it("dates a suggested kit's run with no zone of its own in its runner's (#1578)", async () => {
    // The same evening, with no observed zone: the runner is in Chicago,
    // so it is Friday, as the runs list dates it, not UTC's Saturday.
    const lateEvening = Math.floor(Date.UTC(2026, 7, 15, 3, 30) / 1000);
    const zoneless = {
      tempC: 6,
      feelsLikeC: 4,
      precipMm: conditions.precipMm,
      condition: conditions.condition,
      windKph: conditions.windKph,
      source: conditions.source,
      span: conditions.span,
    };
    await renderWithRouter(
      attach({
        prefillFor: () =>
          Promise.resolve(
            candidate({
              conditions: zoneless,
              startedAt: lateEvening,
              runnerZone: "America/Chicago",
            }),
          ),
      }),
    );

    expect(drawnText(await fromLine())).toBe(FROM_DRAWN);
  });

  it("leaves out a suggested piece the closet no longer has", async () => {
    // Retired since: it is not in the picker, so it is not named here.
    await renderWithRouter(
      attach({
        prefillFor: () =>
          Promise.resolve(candidate({ itemIds: [HOUDINI, "01GONE"] })),
      }),
    );

    await fromLine();
    expect(
      within(region("most-likely"))
        .getAllByRole("listitem", { hidden: true })
        .map((li) => li.textContent),
    ).toEqual(["Houdini"]);
    // Nothing stands in for the missing piece, either.
    expect(
      within(region("most-likely")).getByRole("list", { hidden: true }),
    ).toHaveTextContent(/^Houdini$/u);
  });

  it("sends only the pieces it shows, on That's it and on Change", async () => {
    // A suggested piece retired since is hidden from the card, so it is
    // not sent either — "That's it" means the list the runner read.
    const user = userEvent.setup();
    const attachKit = vi.fn(() => Promise.resolve({ entryId: "01NEW" }));
    await renderWithRouter(
      attach({
        prefillFor: () =>
          Promise.resolve(candidate({ itemIds: [HOUDINI, "01GONE"] })),
        attachKit,
      }),
    );

    // Round 52 #159, D-187: named by its one visible word, and described
    // by the card's visible "Most likely · from …" line, which says what
    // it changes.
    const change = await screen.findByRole("button", { name: "Change" });
    expect(change).toHaveTextContent(/^Change$/u);
    expect(change.querySelector(".sr-only")).toBeNull();
    const from = await fromLine();
    expect(change).toHaveAttribute("aria-describedby", from.id);
    expect(change).toHaveAccessibleDescription(FROM_SAID);
    // That's it, the card's primary, is described by the same line
    // (#1125): heard alone it did not say what it takes.
    const accept = screen.getByRole("button", { name: "That’s it" });
    expect(accept).toHaveTextContent(/^That’s it$/u);
    expect(accept).toHaveClass("bg-ink", ...INK_HOVER_CLASS.split(" "));
    expect(accept).toHaveAttribute("aria-describedby", from.id);
    expect(accept).toHaveAccessibleDescription(FROM_SAID);
    await user.click(change);
    expect(screen.getByText("6.2 mi · 41°F damp · 1 piece")).toBeVisible();
  });

  it("sends only the shown pieces when That's it is pressed", async () => {
    const user = userEvent.setup();
    const attachKit = vi.fn(() => Promise.resolve({ entryId: "01NEW" }));
    await renderWithRouter(
      attach({
        prefillFor: () =>
          Promise.resolve(candidate({ itemIds: [HOUDINI, "01GONE"] })),
        attachKit,
      }),
    );

    await user.click(await screen.findByRole("button", { name: "That’s it" }));

    await waitFor(() => {
      expect(attachKit).toHaveBeenCalledWith({
        data: {
          runId: "01RUN",
          itemIds: [HOUDINI],
          idempotencyKey: A_KEY,
        },
      });
    });
  });

  it("sends the suggested kit on That's it, and goes on to the verdict", async () => {
    const user = userEvent.setup();
    const attachKit = vi.fn(() => Promise.resolve({ entryId: "01NEW" }));
    const { router } = await renderWithRouter(
      attach({ prefillFor: () => Promise.resolve(candidate()), attachKit }),
    );

    await user.click(await screen.findByRole("button", { name: "That’s it" }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(attachKit).toHaveBeenCalledWith({
      data: {
        runId: "01RUN",
        itemIds: [HOUDINI, TIGHTS],
        idempotencyKey: A_KEY,
      },
    });
  });

  it("takes the suggestion into the picker on Change, and puts the card away", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      attach({ prefillFor: () => Promise.resolve(candidate()) }),
    );

    await user.click(await screen.findByRole("button", { name: "Change" }));

    expect(document.querySelector("[data-slot='most-likely']")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Patagonia Houdini" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Tights" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("6.2 mi · 41°F damp · 2 pieces")).toBeVisible();
  });
});

describe("AttachKit: the closet picker", () => {
  it("draws a row of tiles for the pieces a kit is built around, and chips for the rest", async () => {
    await renderWithRouter(attach());

    const list = region("kit-list");
    expect(within(list).getByText("Tops · 2 of 3 match")).toBeVisible();
    expect(within(list).getByText("Bottoms · 1 of 1 match")).toBeVisible();
    // Each category's count line is an h3 under "From the closet" (#1127,
    // the owner's call: no visual change), so a reader moves by heading
    // from one category to the next instead of walking every tile.
    // Drawn with its dot, said with a comma (#1639 A9).
    const headings = within(list).getAllByRole("heading", { level: 3 });
    expect(headings.map((heading) => drawnText(heading))).toStrictEqual([
      "Tops · 2 of 3 match",
      "Bottoms · 1 of 1 match",
    ]);
    expect(headings.map((heading) => saidText(heading))).toStrictEqual([
      "Tops, 2 of 3 match",
      "Bottoms, 1 of 1 match",
    ]);
    const tops = within(list).getByRole("heading", {
      level: 3,
      name: "Tops, 2 of 3 match",
    });
    expect(tops).toHaveClass("m-0", "font-normal");
    expect(tops.firstElementChild).toHaveClass(...MONO_CLASS.xs.split(" "));
    // The conditions filter is on: the singlet has no history at feels 37°.
    expect(within(list).queryByRole("button", { name: "Singlet" })).toBeNull();
    // Hands and head are a chip, not a row.
    expect(within(list).queryByRole("button", { name: "Gloves" })).toBeNull();
    expect(
      within(list).getByRole("button", { name: "+ Hands / head 1" }),
    ).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.getByText("Showing 4 of 5")).toBeVisible();
  });

  it("gives every piece an outer layer a row of its own", async () => {
    const outerOnly = context({
      groups: [
        {
          group: "outer",
          items: [piece(HOUDINI, "Shell")],
          matchCount: 1,
          hiddenByFilterCount: 0,
        },
      ],
    });
    await renderWithRouter(attach({ context: outerOnly }));

    expect(screen.getByRole("button", { name: "Shell" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^\+ / })).toBeNull();
  });

  it("turns the conditions filter off and shows the whole closet", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    // The drawn conditions first, then the sheet's own words for it.
    const filter = screen.getByRole("button", {
      name: "feels like 37 degrees, damp, matches conditions",
    });
    expect(filter).toHaveAttribute("aria-pressed", "true");
    await user.click(filter);

    expect(filter).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Singlet" })).toBeVisible();
    expect(screen.getByText("Tops · 3")).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: "Tops, 3" }),
    ).toBeVisible();
    expect(
      screen.getByText("Showing 5 of 5", { selector: ".text-muted" }),
    ).toBeVisible();
    // Said in the screen's one region, not changed in silence.
    expect(screen.getByRole("status")).toHaveTextContent(/^Showing 5 of 5$/u);
    await user.click(filter);
    expect(screen.queryByRole("button", { name: "Singlet" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/^Showing 4 of 5$/u);
  });

  it("offers no filter at all without conditions to filter by", async () => {
    await renderWithRouter(
      attach({ context: context({ conditions: undefined }) }),
    );

    expect(screen.getByText("Tops · 3")).toBeVisible();
    expect(screen.getByRole("button", { name: "Singlet" })).toBeVisible();
    expect(screen.queryByText(/^Showing/)).toBeNull();
  });

  it("rings a chosen tile in pink, never inks it, and unrings it on a second tap", async () => {
    // Round 55 · 239: a 2px pink ring outside a 2px ground gap.
    const user = userEvent.setup();
    await renderWithRouter(attach());

    const tile = screen.getByRole("button", { name: "Patagonia Houdini" });
    const well = tile.querySelector("[data-part='tile-well']");
    const ring = [
      "ring-2",
      "ring-action",
      "ring-offset-2",
      "ring-offset-ground",
    ];
    expect(tile).toHaveAttribute("aria-pressed", "false");
    expect(well).not.toHaveClass(...ring);
    await user.click(tile);
    expect(tile).toHaveAttribute("aria-pressed", "true");
    expect(well).toHaveClass(...ring);
    expect(well).not.toHaveClass("bg-ink");
    await user.click(tile);
    expect(tile).toHaveAttribute("aria-pressed", "false");
    expect(well).not.toHaveClass(...ring);
  });

  it("draws a 72 hatch with the type word, and the full name under it in two lines", async () => {
    // Round 55 · 239: the photo-less tile, and a name never cut in the tile.
    await renderWithRouter(attach());

    const tile = screen.getByRole("button", { name: "Patagonia Houdini" });
    expect(tile).toHaveClass("w-18", "flex-col");
    const well = tile.querySelector("[data-part='tile-well']");
    expect(well).toHaveClass("photo-hatch", "size-18", "rounded-field");
    // The word centred in the 72, inset from its edges (Round 55 · 239;
    // #1135 RUNS-06): "L/S CREW" ran edge to edge, "SPORTS / BRA" flush left.
    expect(well).toHaveClass("px-2", "text-center");
    expect(well).toHaveAttribute("aria-hidden", "true");
    expect(well).toHaveTextContent(/^Top$/u);
    expect(well).not.toHaveClass("bg-photo");
    expect(well?.querySelector("img")).toBeNull();
    const name = screen.getByText("Patagonia Houdini");
    expect(name).toHaveClass("line-clamp-2", "text-small");
    expect(well?.nextElementSibling).toBe(name);
    // A piece with no brand is named by its name alone, its word its own.
    const tights = screen.getByRole("button", { name: "Tights" });
    expect(tights).toHaveTextContent(/^BottomTights$/u);
  });

  it("puts the piece's type word in the hatch, never its category's (R2-RUNS-03)", async () => {
    // A shell filed under OUTER: its category is top, its type a jacket.
    const shell = context({
      groups: [
        {
          group: "outer",
          items: [
            piece(HOUDINI, "Norvan Shell", {
              layer: "outer",
              typeWord: "Jacket",
            }),
          ],
          matchCount: 1,
          hiddenByFilterCount: 0,
        },
      ],
    });
    await renderWithRouter(attach({ context: shell }));

    const well = screen
      .getByRole("button", { name: "Norvan Shell" })
      .querySelector("[data-part='tile-well']");
    expect(well).toHaveTextContent(/^Jacket$/u);
  });

  it("breaks a word wider than the tile inside it, rather than cutting it", async () => {
    await renderWithRouter(attach());

    expect(screen.getByText("Patagonia Houdini")).toHaveClass(
      "line-clamp-2",
      "wrap-break-word",
    );
  });

  it("fills the 72 square with the piece's photo, ringed when pressed", async () => {
    // Round 55 · 239: a piece with a photo shows it, cropped to fill the
    // square; the hatch and the type word are for a piece without one.
    const user = userEvent.setup();
    const photoUrl = "/closet/photo/houdini/card?v=v1";
    const pictured = context({
      groups: [
        {
          group: "tops",
          items: [piece(HOUDINI, "Houdini", { photo: photoUrl })],
          matchCount: 1,
          hiddenByFilterCount: 0,
        },
      ],
    });
    await renderWithRouter(attach({ context: pictured }));

    const tile = screen.getByRole("button", { name: "Houdini" });
    const well = tile.querySelector("[data-part='tile-well']");
    expect(well).toHaveClass(
      "size-18",
      "rounded-field",
      "bg-photo",
      "overflow-hidden",
      "relative",
    );
    expect(well).not.toHaveClass("photo-hatch");
    expect(well).toHaveAttribute("aria-hidden", "true");
    expect(well).not.toHaveTextContent("Top");
    const img = well?.querySelector("img");
    expect(img).toHaveAttribute("src", photoUrl);
    expect(img).toHaveAttribute("alt", "");
    expect(img).toHaveClass("absolute", "inset-0", "size-full", "object-cover");
    const ring = [
      "ring-2",
      "ring-action",
      "ring-offset-2",
      "ring-offset-ground",
    ];
    expect(well).not.toHaveClass(...ring);
    await user.click(tile);
    expect(well).toHaveClass("bg-photo", ...ring);
  });

  it("draws no chip row when every group is a row", async () => {
    const rowsOnly = context({ groups: GROUPS.slice(0, 2) });
    await renderWithRouter(attach({ context: rowsOnly }));

    expect(
      within(region("kit-list")).queryAllByRole("button", {
        name: /^\+/,
      }),
    ).toHaveLength(0);
    expect(region("kit-list").children).toHaveLength(2);
  });
});

describe("AttachKit: A2b, one category as a sheet", () => {
  it("is named for picking while no category is open", async () => {
    await renderWithRouter(attach());

    const sheet = document.querySelector("dialog");
    expect(sheet).toHaveAttribute("aria-label", "Pick");
    expect(sheet).not.toHaveAttribute("open");
  });

  it("draws All's › and says only All, the button named for its category", async () => {
    await renderWithRouter(attach());

    const all = screen.getByRole("button", { name: "All Tops" });
    expect(drawnText(all)).toBe("All ›");
    expect(saidText(all)).toBe("All ");
  });

  it("never filters a category when the run has no conditions", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      attach({ context: context({ conditions: undefined }) }),
    );

    await user.click(screen.getByRole("button", { name: "All Tops" }));
    const sheet = await screen.findByRole("dialog", { name: "Tops" });
    expect(
      within(sheet).getByRole("checkbox", { name: "Singlet" }),
    ).toBeVisible();
    expect(within(sheet).queryByText(/Hidden by the filter/)).toBeNull();
  });

  it("says nothing is hidden when the filter hides nothing", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(screen.getByRole("button", { name: "All Bottoms" }));
    const sheet = await screen.findByRole("dialog", { name: "Bottoms" });
    expect(
      within(sheet).getByRole("button", { name: "Matches conditions" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(within(sheet).queryByText(/Hidden by the filter/)).toBeNull();
  });

  it("opens from ALL ›, filtered, and says how much the filter hides", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(screen.getByRole("button", { name: "All Tops" }));
    const sheet = await screen.findByRole("dialog", { name: "Tops" });

    // A sheet's own title, list and Done — the push's are the page's
    // (Round 54 · 164.3), so these are the sheet's alone.
    const title = within(sheet).getByRole("heading", { name: "Tops" });
    expect(title.tagName).toBe("H2");
    // The sheet's own label is its title (#643): one heading, the sheet's.
    expect(title).toHaveClass("text-title");
    expect(
      within(sheet).getAllByRole("heading", { name: "Tops" }),
    ).toHaveLength(1);
    expect(within(sheet).getByRole("list")).toHaveClass("p-0");
    expect(within(sheet).getByRole("list")).not.toHaveClass("rounded-card");
    const done = within(sheet).getByRole("button", { name: "Done" });
    expect(done).toHaveClass("rounded-pill", "border-hairline");
    expect(done).not.toHaveClass("bg-action");
    // The hairline pill, control-height, as the pushed page's Done is
    // (R58·302): one Done for both.
    expect(done).toHaveClass("min-h-control");
    const count = within(sheet).getByText("2 of 3 match feels 37° damp");
    expect(count).toBeVisible();
    // Its reading said in words, as the header's is (#1634 A45).
    expect(saidText(count.parentElement)).toBe(
      "2 of 3 match feels like 37 degrees, damp",
    );
    expect(within(sheet).getByText("0 selected")).toBeVisible();
    const hidden = within(sheet).getByText("Hidden by the filter · 1");
    expect(hidden).toBeVisible();
    // The dot drawn, the comma said (#1639 A9).
    expect(saidText(hidden.parentElement)).toBe("Hidden by the filter, 1");
    expect(
      within(sheet).getByRole("checkbox", { name: "Patagonia Houdini" }),
    ).not.toBeChecked();
    expect(
      within(sheet).queryByRole("checkbox", { name: "Singlet" }),
    ).toBeNull();
    // An untested piece is drawn [UNTESTED], and heard named alone and
    // described by what the mark means (#1634 A46, the owner, 2026-12-08).
    const harrier = within(sheet).getByRole("checkbox", { name: "Harrier" });
    expect(harrier).toHaveAccessibleDescription("no runs yet");
    const label = within(sheet).getByText("Harrier").closest("label");
    const mark = within(label ?? document.body).getByText("untested");
    expect(mark).toBeVisible();
    expect(mark.closest("[aria-hidden='true']")).not.toBeNull();
    expect(
      within(label ?? document.body).getByText("no runs yet"),
    ).not.toBeVisible();
    // A tested piece has no mark to describe.
    expect(
      within(sheet).getByRole("checkbox", { name: "Patagonia Houdini" }),
    ).not.toHaveAttribute("aria-describedby");
  });

  it("edits the same kit the screen does", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(screen.getByRole("button", { name: "All Tops" }));
    const sheet = await screen.findByRole("dialog", { name: "Tops" });
    await user.click(
      within(sheet).getByRole("checkbox", { name: "Patagonia Houdini" }),
    );
    expect(within(sheet).getByText("1 selected")).toBeVisible();
    await user.click(within(sheet).getByRole("button", { name: "Done" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(
      screen.getByRole("button", { name: "Patagonia Houdini" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the whole category with the filter off, and hides nothing", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(screen.getByRole("button", { name: "All Tops" }));
    const sheet = await screen.findByRole("dialog", { name: "Tops" });
    const filter = within(sheet).getByRole("button", {
      name: "Matches conditions",
    });
    expect(filter).toHaveAttribute("aria-pressed", "true");
    await user.click(filter);

    expect(filter).toHaveAttribute("aria-pressed", "false");
    expect(
      within(sheet).getByRole("checkbox", { name: "Singlet" }),
    ).toBeVisible();
    expect(within(sheet).queryByText(/Hidden by the filter/)).toBeNull();
  });

  it("searches by brand and name, in any case", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(screen.getByRole("button", { name: "All Tops" }));
    const sheet = await screen.findByRole("dialog", { name: "Tops" });
    const search = within(sheet).getByRole("searchbox", { name: "Search" });
    expect(search).toHaveAttribute("placeholder", "Search tops…");

    // R54·166.3: the shared set's checkboxes; each label is a choice, 400.
    for (const box of within(sheet).getAllByRole("checkbox")) {
      expect(box).toHaveClass("control-check");
      expect(box.closest("label")).toHaveClass("font-normal");
    }
    // The brand is searched as well as the name.
    await user.type(search, "PATAG");
    expect(
      within(sheet)
        .getAllByRole("checkbox")
        .map((box) => box.closest("label")?.textContent),
    ).toEqual(["Patagonia Houdini"]);
    await user.clear(search);
    // Brand and name read as the row writes them, a space between.
    await user.type(search, "patagonia houdini");
    expect(within(sheet).getAllByRole("checkbox")).toHaveLength(1);
    await user.clear(search);
    // A piece with no brand is still found by its name alone.
    await user.type(search, "harr");
    const [only, ...rest] = within(sheet).getAllByRole("checkbox");
    expect(rest).toHaveLength(0);
    expect(only?.closest("label")).toHaveTextContent(/^Harrier/u);
  });

  it("opens a category with nothing matching with the filter off", async () => {
    // Round 20: "a category with zero matches opens with the filter off".
    const user = userEvent.setup();
    const nothingMatches = context({
      groups: [
        {
          group: "shoes",
          items: [piece(GLOVES, "Spikes", { matches: false })],
          matchCount: 0,
          hiddenByFilterCount: 1,
        },
      ],
    });
    await renderWithRouter(attach({ context: nothingMatches }));

    await user.click(screen.getByRole("button", { name: "+ Shoes 0" }));
    const sheet = await screen.findByRole("dialog", { name: "Shoes" });
    expect(
      within(sheet).getByRole("checkbox", { name: "Spikes" }),
    ).toBeVisible();
    expect(
      within(sheet).getByRole("button", { name: "Matches conditions" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("counts two pieces in the plural when the run has no conditions (#1348)", async () => {
    const asGloves = { category: "gloves", typeWord: "Gloves" } as const;
    const gloves = piece(GLOVES, "Gloves", asGloves);
    const mittens = piece("01HQA00000000000000000000F", "Mittens", asGloves);
    const user = userEvent.setup();
    await renderWithRouter(
      attach({
        context: context({
          conditions: undefined,
          groups: [
            {
              group: "hands_head",
              items: [gloves, mittens],
              matchCount: 2,
              hiddenByFilterCount: 0,
            },
          ],
        }),
      }),
    );

    await user.click(
      screen.getByRole("button", { name: /^\+ Hands \/ head/u }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Hands / head" });
    expect(within(sheet).getByText("2 pieces")).toBeVisible();
  });

  it("counts pieces rather than matches, with no filter, when the run has no conditions", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      attach({ context: context({ conditions: undefined }) }),
    );

    await user.click(screen.getByRole("button", { name: "+ Hands / head 1" }));
    const sheet = await screen.findByRole("dialog", { name: "Hands / head" });
    expect(within(sheet).getByText("1 piece")).toBeVisible();
    expect(
      within(sheet).queryByRole("button", { name: "Matches conditions" }),
    ).toBeNull();
    expect(within(sheet).queryByText(/Hidden by the filter/)).toBeNull();
  });

  it("starts each category's search afresh", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(screen.getByRole("button", { name: "All Tops" }));
    let sheet = await screen.findByRole("dialog", { name: "Tops" });
    await user.type(within(sheet).getByRole("searchbox"), "zzz");
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    await user.click(screen.getByRole("button", { name: "All Bottoms" }));
    sheet = await screen.findByRole("dialog", { name: "Bottoms" });
    expect(within(sheet).getByRole("searchbox")).toHaveValue("");
    expect(
      within(sheet).getByRole("checkbox", { name: "Tights" }),
    ).toBeVisible();
  });
});

/**
 * Pick the singlet, which the filter hides, from A2b's Tops with the
 * sheet's filter off, and come back to A2.
 */
async function pickTheSingletUnderAll(
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  await user.click(screen.getByRole("button", { name: "All Tops" }));
  const sheet = await screen.findByRole("dialog", { name: "Tops" });
  await user.click(
    within(sheet).getByRole("button", { name: "Matches conditions" }),
  );
  await user.click(within(sheet).getByRole("checkbox", { name: "Singlet" }));
  await user.click(within(sheet).getByRole("button", { name: "Done" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
}

describe("AttachKit: a piece in the kit always shows on A2 (#1257)", () => {
  it("draws a piece picked under ALL › in its own labelled row after the matches, with the filter still on", async () => {
    // Round 65 · 376 (#1305): its own row, one label, no mark on the tile.
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await pickTheSingletUnderAll(user);

    const list = region("kit-list");
    const singlet = within(list).getByRole("button", { name: "Singlet" });
    expect(singlet).toHaveAttribute("aria-pressed", "true");
    // The matches keep their row; the picked piece is alone in its own.
    const houdini = within(list).getByRole("button", {
      name: "Patagonia Houdini",
    });
    expect(
      [...(houdini.parentElement?.children ?? [])].map(
        (tile) => tile.textContent,
      ),
    ).toStrictEqual(["TopPatagonia Houdini", "TopHarrier"]);
    const outside = region("outside-row");
    expect(drawnText(outside)).toBe("Picked · outside feels 37°TopSinglet");
    // The dot said as a comma, the reading in words (#1634 A45).
    expect(saidText(outside)).toBe(
      "Picked, outside feels like 37 degreesSinglet",
    );
    expect(
      within(outside).getByText("Picked · outside feels 37°").parentElement,
    ).toHaveClass("text-quiet");
    // The tile carries nothing the matches' tiles do not.
    expect(singlet.textContent).toBe("TopSinglet");
    // After the matches' row, in the same group.
    expect(houdini.parentElement?.nextElementSibling).toBe(outside);
    expect(
      screen.getByRole("button", {
        name: "feels like 37 degrees, damp, matches conditions",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    // The row still says what matches; the count of what shows grows.
    expect(within(list).getByText("Tops · 2 of 3 match")).toBeVisible();
    expect(screen.getByText("Showing 5 of 5")).toBeVisible();
  });

  it("names the feels-like in the runner's own unit on the outside row", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach({ units: { temp: "c", distance: "km" } }));

    await pickTheSingletUnderAll(user);

    expect(region("outside-row")).toHaveTextContent(
      /^Picked · outside feels 3°/u,
    );
  });

  it("puts the picked piece back among the rest, and drops the label, with the filter off", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());
    await pickTheSingletUnderAll(user);

    await user.click(
      screen.getByRole("button", {
        name: "feels like 37 degrees, damp, matches conditions",
      }),
    );

    expect(document.querySelector("[data-part='outside-row']")).toBeNull();
    expect(screen.queryByText(/Picked · outside/u)).toBeNull();
    const houdini = screen.getByRole("button", { name: "Patagonia Houdini" });
    expect(
      [...(houdini.parentElement?.children ?? [])].map(
        (tile) => tile.textContent,
      ),
    ).toStrictEqual(["TopPatagonia Houdini", "TopHarrier", "TopSinglet"]);
  });

  it("draws no outside row while every piece shown matches", async () => {
    await renderWithRouter(attach());

    expect(document.querySelector("[data-part='outside-row']")).toBeNull();
    expect(screen.queryByText(/Picked · outside/u)).toBeNull();
  });

  it("keeps a piece unpicked on A2 in its row, so it never vanishes under the finger", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());
    await pickTheSingletUnderAll(user);

    const singlet = screen.getByRole("button", { name: "Singlet" });
    await user.click(singlet);

    expect(singlet).toBeVisible();
    expect(singlet).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Showing 5 of 5")).toBeVisible();
  });

  it("hides a piece the filter hides once it has left the kit in A2b", async () => {
    // Only a press on A2 keeps a piece there: unpicked in the sheet, it
    // goes back behind the filter.
    const user = userEvent.setup();
    await renderWithRouter(attach());
    await pickTheSingletUnderAll(user);

    await user.click(screen.getByRole("button", { name: "All Tops" }));
    const sheet = await screen.findByRole("dialog", { name: "Tops" });
    await user.click(
      within(sheet).getByRole("button", { name: "Matches conditions" }),
    );
    await user.click(within(sheet).getByRole("checkbox", { name: "Singlet" }));
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    expect(screen.queryByRole("button", { name: "Singlet" })).toBeNull();
    expect(screen.getByText("Showing 4 of 5")).toBeVisible();
  });

  it("counts a picked piece in what the filter shows, as it turns off and on", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());
    await pickTheSingletUnderAll(user);

    const filter = screen.getByRole("button", {
      name: "feels like 37 degrees, damp, matches conditions",
    });
    await user.click(filter);
    expect(screen.getByRole("status")).toHaveTextContent(/^Showing 5 of 5$/u);
    await user.click(filter);
    expect(screen.getByRole("status")).toHaveTextContent(/^Showing 5 of 5$/u);
    expect(screen.getByRole("button", { name: "Singlet" })).toBeVisible();
  });

  it("presses a + CATEGORY chip that holds picks, and counts the picks on it", async () => {
    // Round 65 · 377 (#1306): "+ GLOVES · 1 PICKED", named "Gloves, 3
    // pieces, 1 picked", no picked names, and opening it unchanged.
    const mittens = "01HQA00000000000000000000F";
    const withMittens = context({
      groups: [
        {
          group: "hands_head",
          items: [
            piece(GLOVES, "Gloves", { category: "gloves", typeWord: "Gloves" }),
            piece(mittens, "Mittens", {
              category: "gloves",
              typeWord: "Gloves",
              matches: false,
            }),
          ],
          matchCount: 1,
          hiddenByFilterCount: 1,
        },
      ],
    });
    const user = userEvent.setup();
    await renderWithRouter(attach({ context: withMittens }));
    const resting = screen.getByRole("button", { name: "+ Hands / head 1" });
    expect(resting).toHaveClass("border-hairline", "text-quiet");
    expect(resting).not.toHaveClass("bg-ink");
    expect(resting).not.toHaveAttribute("aria-label");

    await user.click(resting);
    const sheet = await screen.findByRole("dialog", { name: "Hands / head" });
    await user.click(
      within(sheet).getByRole("button", { name: "Matches conditions" }),
    );
    await user.click(within(sheet).getByRole("checkbox", { name: "Mittens" }));
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    const holding = screen.getByRole("button", {
      name: "Hands / head, 2 pieces, 1 picked",
    });
    expect(holding).toHaveTextContent(/^\+ Hands \/ head · 1 picked$/u);
    expect(holding).toHaveClass("border-ink", "bg-ink", "text-ground");
    expect(holding).not.toHaveClass("text-quiet");
    expect(holding).not.toHaveAttribute("aria-pressed");
    expect(screen.getByText("Showing 2 of 2")).toBeVisible();

    // Opening it is unchanged.
    await user.click(holding);
    expect(
      await screen.findByRole("dialog", { name: "Hands / head" }),
    ).toBeVisible();
  });

  it("counts one piece in the singular in a holding chip's name", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(screen.getByRole("button", { name: "+ Hands / head 1" }));
    const sheet = await screen.findByRole("dialog", { name: "Hands / head" });
    await user.click(within(sheet).getByRole("checkbox", { name: "Gloves" }));
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    expect(
      screen.getByRole("button", { name: "Hands / head, 1 piece, 1 picked" }),
    ).toBeVisible();
  });
});

describe("AttachKit: a kit is required", () => {
  it("never relabels the button, and marks the picker when nothing is chosen", async () => {
    // Round 20: "the button label never changes, and tapping it with none
    // chosen marks the closet-picker group with the message band 'Pick at
    // least one piece.'" The round-13 "Attach 0 items" is superseded.
    const user = userEvent.setup();
    const attachKit = vi.fn(() => Promise.resolve({ entryId: "01NEW" }));
    await renderWithRouter(attach({ attachKit }));

    expectAvailable(primary());
    await user.click(primary());

    const message = screen.getByText("Pick at least one piece.");
    expect(region("closet-picker")).toContainElement(message);
    expect(message).toHaveAttribute("id", "kit-message");
    expect(attachKit).not.toHaveBeenCalled();
    expect(primary()).toBeVisible();
  });

  it("clears the mark when the suggested kit is sent instead", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      attach({
        prefillFor: () => Promise.resolve(candidate()),
        attachKit: neverSettles,
      }),
    );

    await user.click(primary());
    expect(screen.getByText("Pick at least one piece.")).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "That’s it" }));
    expect(screen.queryByText("Pick at least one piece.")).toBeNull();
  });

  it("clears the mark as soon as a piece is chosen", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(primary());
    expect(screen.getByText("Pick at least one piece.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    expect(screen.queryByText("Pick at least one piece.")).toBeNull();
  });

  it("sends what was chosen, and goes on to the verdict", async () => {
    const user = userEvent.setup();
    const attachKit = vi.fn(() => Promise.resolve({ entryId: "01NEW" }));
    const { router } = await renderWithRouter(attach({ attachKit }));

    await user.click(primary());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(screen.getByRole("button", { name: "Tights" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(attachKit).toHaveBeenCalledWith({
      data: {
        runId: "01RUN",
        itemIds: [HOUDINI, TIGHTS],
        idempotencyKey: A_KEY,
      },
    });
  });

  it("offers the way out: the run stays in the queue", async () => {
    await renderWithRouter(attach());

    const out = screen.getByRole("link", { name: "leave it for later" });
    expect(out).toHaveAttribute("href", "/runs");
    expect(out.closest("p")).toHaveTextContent("Not now — leave it for later.");
    // Centred under the phone's full-width NEXT; from 720 NEXT hugs the
    // column's left and the line sits under it (R58·293).
    expect(out.closest("p")).toHaveClass("text-center", "wide:text-left");
    // NEXT is the shared pink caps, so 167.2's width reaches it (#621).
    expect(primary()).toHaveClass("target", ...ACTION_PRIMARY.split(" "));
    // From 720 the column is 620 of content, with no gutter of its own
    // (R57·263): x=168 at 1280, as R58·307 draws the group.
    expect(primary().closest(".max-w-panel")).toHaveClass(
      "px-5",
      "wide:max-w-column",
      "wide:px-0",
    );
  });
});

describe("AttachKit: a failed attach (round 23, item 9)", () => {
  it("waits behind its in-flight label, and sends once", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<{ entryId: string }>();
    const attachKit = vi.fn(() => pending.promise);
    await renderWithRouter(attach({ attachKit }));

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    // Found by its region: while it works, the name it answers to is the
    // in-flight verb, because the rest label is hidden rather than removed.
    const button = region("primary-action");
    await waitFor(() => {
      expectBusy(button);
    });
    expect(button).toHaveAccessibleName("Attaching");
    await user.click(button);
    expect(attachKit).toHaveBeenCalledTimes(1);
    pending.resolve({ entryId: "01NEW" });
  });

  it("is a save a terms refusal loses, so the prompt names the page (D-102)", async () => {
    const user = userEvent.setup();
    const rootRoute = createRootRoute();
    const attachRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      staticData: { savedPage: "Attach the kit" },
      component: () => (
        <TermsRefusalAnswer>
          {attach({
            attachKit: () =>
              Promise.reject(
                Object.assign(new Error("Accept the current terms first."), {
                  code: TERMS_NOT_ACCEPTED_CODE,
                }),
              ),
          })}
        </TermsRefusalAnswer>
      ),
    });
    const promptRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/account/terms",
      component: () => <p>The prompt</p>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([attachRoute, promptRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);

    await user.click(
      await screen.findByRole("button", { name: "Patagonia Houdini" }),
    );
    await user.click(primary());

    await screen.findByText("The prompt");
    expect(router.state.location.search).toEqual({ from: "/" });
    expect(router.state.location.state.savedPage).toBe("Attach the kit");
  });

  it("says nothing attached under the button, and tries again with the same kit", async () => {
    const user = userEvent.setup();
    const attachKit = vi
      .fn<
        (input: {
          data: { runId: string; itemIds: string[]; idempotencyKey: string };
        }) => Promise<{ entryId: string }>
      >()
      .mockRejectedValueOnce(new Error("D1 unavailable"))
      .mockResolvedValueOnce({ entryId: "01NEW" });
    const { router } = await renderWithRouter(attach({ attachKit }));

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    const band = await screen.findByText("Nothing attached");
    expect(band.closest("[data-part='failure-band']")).not.toBeNull();
    expect(screen.getByText("We had a problem on our end.")).toBeVisible();
    // One status region on the screen, and it says the same.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing attached. We had a problem on our end.",
    );
    // Not the pink line it used to be, and still where it was.
    expect(screen.queryByText("Couldn't save that. Try again.")).toBeNull();
    expect(
      band.closest("[data-part='failure-band']")?.previousElementSibling,
    ).toBe(region("primary-action"));
    expect(router.state.location.pathname).toBe("/");

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(attachKit).toHaveBeenLastCalledWith({
      data: {
        runId: "01RUN",
        itemIds: [HOUDINI],
        idempotencyKey: A_KEY,
      },
    });
    // Law 8b (design 321, #1404): the retry is the same press, so it
    // resends the key minted as the screen mounted, never a new one.
    const [first, again] = attachKit.mock.calls.map(
      ([input]) => input.data.idempotencyKey,
    );
    expect(first).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
    expect(again).toBe(first);
  });
});

/**
The pieces each Change pieces save was sent, in the order they were sent.
*/
function savedKits(
  changePieces: Mock<NonNullable<Overrides["changePieces"]>>,
): (readonly string[])[] {
  return changePieces.mock.calls.map(([input]) => input.data.itemIds);
}

describe("AttachKit: pieces picked after the attach (#2274)", () => {
  const ALPHA = "01HQA0000000000000000000A1";
  const BETA = "01HQA0000000000000000000A2";
  const GAMMA = "01HQA0000000000000000000A3";
  const DELTA = "01HQA0000000000000000000A4";
  const FOUR: PickerGroup[] = [
    {
      group: "tops",
      items: [
        piece(ALPHA, "Alpha"),
        piece(BETA, "Beta"),
        piece(GAMMA, "Gamma"),
        piece(DELTA, "Delta"),
      ],
      matchCount: 4,
      hiddenByFilterCount: 0,
    },
  ];

  it("changes the entry's pieces when a kit sharing a piece with one that may have landed is picked, and again on the next change", async () => {
    const user = userEvent.setup();
    const attachKit = vi
      .fn<NonNullable<Overrides["attachKit"]>>()
      .mockRejectedValueOnce(new Error("answer lost"))
      .mockResolvedValue({ entryId: "01NEW" });
    const changePieces = vi
      .fn<NonNullable<Overrides["changePieces"]>>()
      .mockResolvedValue(undefined);
    // The photo never goes up, so A2 stays and a change can follow a change.
    const uploadPhoto = vi
      .fn<NonNullable<Overrides["uploadPhoto"]>>()
      .mockRejectedValue(new Error("R2 down"));
    await renderWithRouter(
      attach({
        context: context({ groups: FOUR }),
        attachKit,
        changePieces,
        uploadPhoto,
      }),
    );
    await user.upload(photoInput(), jpeg());

    // The first attach may have landed with Alpha and Beta.
    await user.click(screen.getByRole("button", { name: "Alpha" }));
    await user.click(screen.getByRole("button", { name: "Beta" }));
    await user.click(primary());
    await screen.findByText("Nothing attached");

    // Alpha and Gamma: the same size, one piece shared with the first.
    await user.click(screen.getByRole("button", { name: "Beta" }));
    await user.click(screen.getByRole("button", { name: "Gamma" }));
    await user.click(primary());
    await waitFor(() => {
      expect(changePieces).toHaveBeenCalledTimes(1);
    });
    expect(savedKits(changePieces)).toStrictEqual([[ALPHA, GAMMA]]);
    expect(changePieces.mock.calls[0]?.[0].data).toMatchObject({
      entryId: "01NEW",
      seenRevision: 0,
    });
    await screen.findByText(/The photo didn't upload/u, ROW);

    // The entry now holds Alpha and Gamma, and no other; Alpha and Delta
    // is another change.
    await user.click(screen.getByRole("button", { name: "Gamma" }));
    await user.click(screen.getByRole("button", { name: "Delta" }));
    await user.click(primary());
    await waitFor(() => {
      expect(changePieces).toHaveBeenCalledTimes(2);
    });
    expect(savedKits(changePieces)).toStrictEqual([
      [ALPHA, GAMMA],
      [ALPHA, DELTA],
    ]);
    expect(attachKit).toHaveBeenCalledTimes(2);
  });

  it("does not send the photos again while a second send is under way", async () => {
    const user = userEvent.setup();
    const secondSend = Promise.withResolvers<{ key: string }>();
    const uploadPhoto = vi
      .fn<NonNullable<Overrides["uploadPhoto"]>>()
      .mockRejectedValueOnce(new Error("R2 hiccup"))
      .mockReturnValueOnce(secondSend.promise);
    const { router } = await renderWithRouter(attach({ uploadPhoto }));

    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());
    await screen.findByText(/The photo didn't upload/u, ROW);
    // The second send is not the attach's: the attach has finished, so only
    // the photo's own send says the press is answered.
    await user.click(primary());
    await waitFor(() => {
      expect(photoInput()).toHaveAttribute("aria-busy", "true");
    });
    await user.click(primary());

    expect(uploadPhoto).toHaveBeenCalledTimes(2);
    secondSend.resolve({ key: "k" });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(uploadPhoto).toHaveBeenCalledTimes(2);
  });
});

/**
 * A step that records what it was handed and lets the test decide when the
 * blurred bytes come back — W3's contract: the picked file waits, and
 * something else says what is kept.
 */
function recordingStep() {
  const seen: File[] = [];
  let release: ((ready: File) => void) | undefined;
  let say: ((sentence: string) => void) | undefined;
  let back: (() => void) | undefined;
  const step: PhotoStep = (file, onReady, announce, cancel) => {
    seen.push(file);
    release = onReady;
    say = announce;
    back = cancel;
    return <p>step for {file.name}</p>;
  };
  return {
    seen,
    step,
    hand: (ready: File) => release?.(ready),
    cancel: () => back?.(),
    announce: (sentence: string) => {
      say?.(sentence);
    },
  };
}

describe("AttachKit: the outfit photo (moved here from A3 by round 20)", () => {
  it("is the photo row, only its add box, from the first frame", async () => {
    await renderWithRouter(attach({ prefillFor: neverSettles }));

    // Round 57 · 253 (#669): no dashed well, so no drop title, and the
    // well's hint is the row's line until a photo is held. 252 (#668):
    // the kicker counts against the cap.
    const row = screen.getByRole("group", { name: "Photos, 0 of 4" });
    expect(row).toContainElement(addBox());
    expect(photoInput()).toHaveAccessibleName("Add photo");
    expect(photoInput()).toHaveAccessibleDescription(
      "Flat on the floor works best.",
    );
    expect(thumbnails()).toHaveLength(0);
    expect(row).toHaveTextContent("Flat on the floor works best.");
    expect(row).not.toHaveTextContent("Drop a photo, or browse");
  });

  it("marks the add box while a photo is dragged over it", async () => {
    await renderWithRouter(attach());

    const transfer = new DataTransfer();
    transfer.items.add(jpeg());
    fireEvent.dragOver(addBox(), { dataTransfer: transfer });

    expect(addBox()).toHaveAttribute("data-state", "drag-over");
    expect(photoInput()).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp",
    );
  });

  it("holds the picked file for W3's step, and keeps the bytes it hands back", async () => {
    const user = userEvent.setup();
    const recording = recordingStep();
    await renderWithRouter(attach({ renderPhotoStep: recording.step }));

    await user.upload(photoInput(), jpeg("raw.jpg"));

    expect(screen.getByText("step for raw.jpg")).toBeVisible();
    expect(recording.seen.map((file) => file.name)).toEqual(["raw.jpg"]);
    // While the step is open the well says it is adding.
    expect(photoInput()).toHaveAttribute("aria-busy", "true");
    expect(addBox()).toHaveTextContent("Adding");

    // W3 takes focus to its heading when it opens.
    act(() => {
      photoInput().blur();
    });
    recording.hand(jpeg("blurred.jpg"));
    await waitFor(() => {
      expect(screen.queryByText("step for raw.jpg")).toBeNull();
    });
    // The preview arrives one effect after the photo is kept.
    await waitFor(() => {
      expect(thumbnails()).toHaveLength(1);
    });
    expect(thumbnails()[0]?.querySelector("img")).toHaveAttribute(
      "src",
      "blob:preview",
    );
    // Use this photo closes W3 back onto the add box, which stays.
    expect(photoInput()).toHaveFocus();
    expect(createObjectURL).toHaveBeenCalledWith(
      expect.objectContaining({ name: "blurred.jpg" }),
    );
  });

  it("closes W3 on its Cancel, keeping nothing and losing nothing (round 28 #5)", async () => {
    const user = userEvent.setup();
    const recording = recordingStep();
    await renderWithRouter(attach({ renderPhotoStep: recording.step }));

    await user.upload(photoInput(), jpeg("first.jpg"));
    // W3 takes focus to its heading when it opens.
    act(() => {
      photoInput().blur();
    });
    act(() => {
      recording.cancel();
    });
    // The step leaves with the sheet, as the closet's does, then goes.
    expect(screen.getByText("step for first.jpg")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText("step for first.jpg")).toBeNull();
    });
    // Cancel (and Esc, which is Cancel) closes back onto the well.
    expect(photoInput()).toHaveFocus();
    expect(thumbnails()).toHaveLength(0);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("shows W3 as a sheet named for its head, and Esc on it is Cancel (round 28 #5)", async () => {
    const user = userEvent.setup();
    const recording = recordingStep();
    await renderWithRouter(attach({ renderPhotoStep: recording.step }));
    expect(screen.queryByRole("dialog", { name: "Check the blur" })).toBeNull();

    await user.upload(photoInput(), jpeg("face.jpg"));
    const sheet = screen.getByRole("dialog", { name: "Check the blur" });
    expect(sheet).toHaveAttribute("open");
    expect(within(sheet).getByText("step for face.jpg")).toBeVisible();
    act(() => {
      photoInput().blur();
    });
    // Esc shuts a modal dialog natively, and the dialog reports `close`.
    fireEvent(sheet, new Event("close"));

    expect(sheet).not.toHaveAttribute("open");
    expect(within(sheet).getByText("step for face.jpg")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText("step for face.jpg")).toBeNull();
    });
    expect(photoInput()).toHaveFocus();
    expect(thumbnails()).toHaveLength(0);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("closes the sheet on Use this photo, with the bytes the step handed back", async () => {
    const user = userEvent.setup();
    const recording = recordingStep();
    await renderWithRouter(attach({ renderPhotoStep: recording.step }));

    await user.upload(photoInput(), jpeg("raw.jpg"));
    const sheet = screen.getByRole("dialog", { name: "Check the blur" });
    act(() => {
      recording.hand(jpeg("blurred.jpg"));
    });

    expect(sheet).not.toHaveAttribute("open");
    // Use this photo closes back onto the well, as Cancel does.
    expect(photoInput()).toHaveFocus();
    await waitFor(() => {
      expect(within(sheet).queryByText("step for raw.jpg")).toBeNull();
    });
    expect(createObjectURL).toHaveBeenCalledWith(
      expect.objectContaining({ name: "blurred.jpg" }),
    );
  });

  it("lends the step the screen's one status region", async () => {
    // Rule 08: one `role="status"` per screen.
    const user = userEvent.setup();
    const recording = recordingStep();
    await renderWithRouter(attach({ renderPhotoStep: recording.step }));
    await user.upload(photoInput(), jpeg());

    recording.announce("Blurring 1 face.");
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Blurring 1 face.");
    });
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("refuses a type the server would, on the well's field message", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const recording = recordingStep();
    await renderWithRouter(attach({ renderPhotoStep: recording.step }));

    await user.upload(
      photoInput(),
      new File(["x"], "kit.heic", { type: "image/heic" }),
    );

    expect(screen.getByText("Photos must be JPG, PNG or WebP.")).toBeVisible();
    expect(photoInput()).toHaveAttribute("aria-invalid", "true");
    expect(recording.seen).toHaveLength(0);
  });

  it("refuses a photo over the cap, and clears the mark for the next one", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.upload(photoInput(), jpeg("huge.jpg", 10 * 1024 * 1024 + 1));
    expect(
      screen.getByText("That photo is over 10 MB. Pick a smaller one."),
    ).toBeVisible();

    await user.upload(photoInput(), jpeg("fine.jpg"));
    expect(screen.queryByText(/over 10 MB/)).toBeNull();
  });

  it("does nothing when a change carries no file list, or an empty one", async () => {
    await renderWithRouter(attach());
    // A handler that throws is reported, not raised: React hands it to the
    // window, so that is where a crash on a missing file would show.
    const thrown: unknown[] = [];
    const record = (event: ErrorEvent): void => {
      thrown.push(event.error);
    };
    globalThis.addEventListener("error", record);

    fireEvent.change(photoInput(), { target: { files: NOTHING } });
    fireEvent.change(photoInput(), { target: { files: [] } });

    globalThis.removeEventListener("error", record);
    expect(thrown).toEqual([]);
    expect(thumbnails()).toHaveLength(0);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("does nothing when the picker is dismissed", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.upload(photoInput(), []);

    expect(thumbnails()).toHaveLength(0);
  });

  it("removes the held photo and lets its preview go", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());
    await user.upload(photoInput(), jpeg());

    await removePhoto(user);

    expect(thumbnails()).toHaveLength(0);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview");
  });

  it("uploads the held photo to the entry the attach made, then goes on", async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    const attachKit = vi.fn(() => {
      order.push("attach");
      return Promise.resolve({ entryId: "01NEW" });
    });
    const uploadPhoto = vi.fn<
      (input: {
        data: FormData;
      }) => Promise<{ key: string } | { refusal: string }>
    >(() => {
      order.push("photo");
      return Promise.resolve({ key: "k" });
    });
    const { router } = await renderWithRouter(
      attach({ attachKit, uploadPhoto }),
    );

    await user.upload(photoInput(), jpeg("kit.jpg"));
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(order).toEqual(["attach", "photo"]);
    const sent = uploadPhoto.mock.calls[0]?.[0].data;
    expect(sent?.get("entryId")).toBe("01NEW");
    expect(sent?.get("photo")).toEqual(
      expect.objectContaining({ name: "kit.jpg" }),
    );
    expect(sent?.get("idempotencyKey")).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
  });

  it("says a failed photo on the well, never that nothing attached", async () => {
    // The entry exists once the attach lands; the photo is secondary
    // (law 5), so its failure is the well's and the kit stays attached.
    const user = userEvent.setup();
    const attachKit = vi.fn(() => Promise.resolve({ entryId: "01NEW" }));
    const uploadPhoto = vi
      .fn<
        (input: {
          data: FormData;
        }) => Promise<{ key: string } | { refusal: string }>
      >()
      .mockRejectedValueOnce(new Error("R2 hiccup"));
    const { router } = await renderWithRouter(
      attach({ attachKit, uploadPhoto }),
    );

    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    expect(
      await screen.findByText(
        "The photo didn't upload. Your kit is attached — press Next to try again, or remove the photo to go on.",
        ROW,
      ),
    ).toBeVisible();
    expect(screen.queryByText("Nothing attached")).toBeNull();
    expect(document.querySelector("[data-part='failure-band']")).toBeNull();
    // The photo is still held, so it can be sent again or removed.
    expect(thumbnails()).toHaveLength(1);
    expect(router.state.location.pathname).toBe("/");
    expect(attachKit).toHaveBeenCalledTimes(1);
  });

  it("sends the photo again under the same key on Next, without attaching twice", async () => {
    const user = userEvent.setup();
    const secondSend = Promise.withResolvers<{ key: string }>();
    const attachKit = vi.fn(() => Promise.resolve({ entryId: "01NEW" }));
    const uploadPhoto = vi
      .fn<
        (input: {
          data: FormData;
        }) => Promise<{ key: string } | { refusal: string }>
      >()
      .mockRejectedValueOnce(new Error("R2 hiccup"))
      .mockReturnValueOnce(secondSend.promise);
    const { router } = await renderWithRouter(
      attach({ attachKit, uploadPhoto }),
    );

    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());
    await screen.findByText(/The photo didn't upload/u, ROW);
    await user.click(primary());

    // Sending again: last attempt's message is not left standing over it.
    await waitFor(() => {
      expect(photoInput()).toHaveAttribute("aria-busy", "true");
    });
    expect(screen.queryByText(/The photo didn't upload/u, ROW)).toBeNull();
    secondSend.resolve({ key: "k" });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(attachKit).toHaveBeenCalledTimes(1);
    expect(uploadPhoto).toHaveBeenCalledTimes(2);
    const [first, second] = uploadPhoto.mock.calls.map((call) =>
      call[0].data.get("idempotencyKey"),
    );
    expect(second).toBe(first);
    expect(uploadPhoto.mock.calls[1]?.[0].data.get("entryId")).toBe("01NEW");
  });

  it("goes on without the photo once it is removed after a failed upload", async () => {
    const user = userEvent.setup();
    const attachKit = vi.fn(() => Promise.resolve({ entryId: "01NEW" }));
    const uploadPhoto = vi
      .fn<
        (input: {
          data: FormData;
        }) => Promise<{ key: string } | { refusal: string }>
      >()
      .mockRejectedValue(new Error("R2 down"));
    const { router } = await renderWithRouter(
      attach({ attachKit, uploadPhoto }),
    );

    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());
    await screen.findByText(/The photo didn't upload/u, ROW);
    await removePhoto(user);
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(uploadPhoto).toHaveBeenCalledTimes(1);
    expect(attachKit).toHaveBeenCalledTimes(1);
  });

  it("shows the well sending while the photo goes up, and sends it once", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<{ key: string }>();
    const uploadPhoto = vi.fn(() => pending.promise);
    await renderWithRouter(attach({ uploadPhoto }));

    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    await waitFor(() => {
      expect(photoInput()).toHaveAttribute("aria-busy", "true");
    });
    await user.click(region("primary-action"));
    expect(uploadPhoto).toHaveBeenCalledTimes(1);
    pending.resolve({ key: "k" });
  });

  it("holds several photos, and the add box leaves at the cap", async () => {
    // Design 252 (#668): up to maxPhotosPerEntry, in the order picked.
    const user = userEvent.setup();
    namedPreviews();
    await renderWithRouter(attach());

    for (const name of ["a.jpg", "b.jpg", "c.jpg"]) {
      await user.upload(photoInput(), jpeg(name));
    }
    expect(thumbnails()).toHaveLength(3);
    expect(thumbnails().map((each) => each.querySelector("img")?.src)).toEqual([
      "blob:a.jpg",
      "blob:b.jpg",
      "blob:c.jpg",
    ]);
    await user.upload(photoInput(), jpeg("d.jpg"));

    expect(thumbnails()).toHaveLength(maxPhotosPerEntry);
    expect(document.querySelector("[data-part='add-photo']")).toBeNull();
  });

  it("sends every held photo in order, each under its own key", async () => {
    const user = userEvent.setup();
    namedPreviews();
    const uploadPhoto = vi.fn<
      (input: {
        data: FormData;
      }) => Promise<{ key: string } | { refusal: string }>
    >(() => Promise.resolve({ key: "k" }));
    const { router } = await renderWithRouter(attach({ uploadPhoto }));

    await user.upload(photoInput(), jpeg("a.jpg"));
    await user.upload(photoInput(), jpeg("b.jpg"));
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    const sent = uploadPhoto.mock.calls.map((call) => call[0].data);
    expect(sent.map((data) => (data.get("photo") as File).name)).toEqual([
      "a.jpg",
      "b.jpg",
    ]);
    expect(sent.map((data) => data.get("entryId"))).toEqual(["01NEW", "01NEW"]);
    expect(sent[0]?.get("idempotencyKey")).not.toBe(
      sent[1]?.get("idempotencyKey"),
    );
  });

  it("holds only the unsent photo after a failure, and sends it alone on Next", async () => {
    const user = userEvent.setup();
    namedPreviews();
    const attachKit = vi.fn(() => Promise.resolve({ entryId: "01NEW" }));
    const uploadPhoto = vi
      .fn<
        (input: {
          data: FormData;
        }) => Promise<{ key: string } | { refusal: string }>
      >()
      .mockResolvedValueOnce({ key: "k1" })
      .mockRejectedValueOnce(new Error("R2 hiccup"))
      .mockResolvedValueOnce({ key: "k2" });
    const { router } = await renderWithRouter(
      attach({ attachKit, uploadPhoto }),
    );

    await user.upload(photoInput(), jpeg("a.jpg"));
    await user.upload(photoInput(), jpeg("b.jpg"));
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());
    await screen.findByText(/The photo didn't upload/u, ROW);

    // The sent one has left the row; the failed one is still held.
    expect(thumbnails()).toHaveLength(1);
    expect(thumbnails()[0]?.querySelector("img")).toHaveAttribute(
      "src",
      "blob:b.jpg",
    );
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:a.jpg");
    expect(revokeObjectURL).not.toHaveBeenCalledWith("blob:b.jpg");

    await user.click(primary());
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    const keys = uploadPhoto.mock.calls.map((call) =>
      call[0].data.get("idempotencyKey"),
    );
    expect(uploadPhoto).toHaveBeenCalledTimes(3);
    expect(
      (uploadPhoto.mock.calls[2]?.[0].data.get("photo") as File).name,
    ).toBe("b.jpg");
    expect(keys[2]).toBe(keys[1]);
    expect(attachKit).toHaveBeenCalledTimes(1);
  });

  it("says the day's photos are used up in the row, and keeps the photo held (SA-M14)", async () => {
    const user = userEvent.setup();
    namedPreviews();
    const sentence = "That's 50 photos today. You can add more tomorrow.";
    const uploadPhoto = vi
      .fn<
        (input: {
          data: FormData;
        }) => Promise<{ key: string } | { refusal: string }>
      >()
      .mockResolvedValue({ refusal: sentence });
    const { router } = await renderWithRouter(attach({ uploadPhoto }));

    await user.upload(photoInput(), jpeg("a.jpg"));
    await user.upload(photoInput(), jpeg("b.jpg"));
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    // With what the refusal leaves out: the kit did attach (#1787).
    expect(
      await screen.findByText(
        `${sentence} Your kit is attached. To go on, remove any photo still here and press Next.`,
        ROW,
      ),
    ).toBeVisible();
    expect(screen.queryByText(/didn't upload/u, ROW)).toBeNull();
    expect(thumbnails()).toHaveLength(2);
    // The first refusal stops the row: the second photo is not sent.
    expect(uploadPhoto).toHaveBeenCalledTimes(1);
    // No Try again (R60·60d): today's uploads are used up, so a retry is
    // refused again. The line is the row's.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(router.state.location.pathname).not.toBe("/feed/verdict/01NEW");
  });

  it("counts the photos still held in the failure, and follows a Remove", async () => {
    // The owner, 2026-11-14 (#659): the count is the row's, not typed.
    const user = userEvent.setup();
    namedPreviews();
    const uploadPhoto = vi
      .fn<
        (input: {
          data: FormData;
        }) => Promise<{ key: string } | { refusal: string }>
      >()
      .mockRejectedValue(new Error("R2 down"));
    await renderWithRouter(attach({ uploadPhoto }));

    await user.upload(photoInput(), jpeg("a.jpg"));
    await user.upload(photoInput(), jpeg("b.jpg"));
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    expect(
      await screen.findByText(
        "2 photos didn't upload. Your kit is attached — press Next to try again, or remove them to go on.",
        ROW,
      ),
    ).toBeVisible();
    expect(photoInput()).toHaveAccessibleDescription(/^2 photos didn't/u);

    await removePhoto(user, "Photo 1 of 2");
    expect(
      screen.getByText(
        "The photo didn't upload. Your kit is attached — press Next to try again, or remove the photo to go on.",
        ROW,
      ),
    ).toBeVisible();

    await removePhoto(user, "Photo 1 of 1");
    expect(screen.queryByText(/didn't upload/u, ROW)).toBeNull();
    expect(photoInput()).not.toHaveAttribute("aria-invalid");
  });

  it("names the full photo as the runner's outfit", async () => {
    // The thumbnail's image is decorative (its button carries the name);
    // the viewer's photo is the one a screen reader hears.
    const user = userEvent.setup();
    await renderWithRouter(attach());
    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Photo 1 of 1" }));
    expect(screen.getByRole("img", { name: "Your kit" })).toBeVisible();
  });

  it("lets a removed photo's preview go and keeps the others'", async () => {
    const user = userEvent.setup();
    namedPreviews();
    await renderWithRouter(attach());

    await user.upload(photoInput(), jpeg("a.jpg"));
    await user.upload(photoInput(), jpeg("b.jpg"));
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await removePhoto(user, "Photo 1 of 2");

    expect(thumbnails()).toHaveLength(1);
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:a.jpg");
  });

  it("lets every preview go when the screen does", async () => {
    const user = userEvent.setup();
    namedPreviews();
    const { unmount } = await renderWithRouter(attach());

    await user.upload(photoInput(), jpeg("a.jpg"));
    await user.upload(photoInput(), jpeg("b.jpg"));
    unmount();

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:a.jpg");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:b.jpg");
  });

  it("sends no photo when none was kept", async () => {
    const user = userEvent.setup();
    const uploadPhoto = vi.fn(() => Promise.resolve({ key: "k" }));
    const { router } = await renderWithRouter(attach({ uploadPhoto }));

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(uploadPhoto).not.toHaveBeenCalled();
  });
});

describe("AttachKit: the phone's bell (Design 169.1)", () => {
  it("ends the row of the way back, above the title", async () => {
    await renderWithRouter(withBell(attach()));
    const back = screen.getByRole("link", { name: "Back to run" });
    expectBellEnding(back);
    expect(back.parentElement?.nextElementSibling).toBe(
      screen.getByRole("heading", { name: "What did you wear?" }),
    );
  });
});

describe("AttachKit: the conditions filter chip (D2-04, N1-17, D2-05)", () => {
  const ON = ["bg-teal", "border-teal", "text-accent-ink"];
  const OFF = ["border-hairline", "text-quiet"];

  it("is filled with a × when on, and an outline when off", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    const chip = screen.getByRole("button", {
      name: "feels like 37 degrees, damp, matches conditions",
    });
    // Named by what it draws, said in words, so the name starts as the
    // chip reads (WCAG 2.5.3): no label over it.
    expect(chip).not.toHaveAttribute("aria-label");
    expect(drawnText(chip)).toBe("feels 37° damp");
    // A pill sized to its words, hit at 44 by the seam.
    expect(chip).toHaveClass("target-seam", "h-8", "rounded-pill");
    expect(chip).not.toHaveClass("target");
    expect(chip).toHaveClass(...ON);
    expect(chip.querySelector("svg")).not.toBeNull();
    await user.click(chip);
    expect(chip).toHaveClass(...OFF);
    expect(chip).not.toHaveClass("bg-teal");
    expect(chip.querySelector("svg")).toBeNull();
  });

  it("sits on the row under the heading, whether or not the heading says OR", async () => {
    await renderWithRouter(attach({ prefillFor: neverSettles }));

    const heading = screen.getByRole("heading", {
      name: "Or pick from the closet",
    });
    const chip = screen.getByRole("button", {
      name: "feels like 37 degrees, damp, matches conditions",
    });
    expect(heading.nextElementSibling).toBe(chip.parentElement);
    expect(chip.parentElement?.firstElementChild).toBe(chip);
    // The chip stays while the suggestion is waited on (Round 55 · 240).
    expect(region("most-likely")).toHaveAttribute("data-state", "waiting");
  });

  it("is the same chip in A2b, on and off", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await user.click(screen.getByRole("button", { name: "All Tops" }));
    const sheet = await screen.findByRole("dialog", { name: "Tops" });
    const chip = within(sheet).getByRole("button", {
      name: "Matches conditions",
    });
    expect(chip).toHaveClass("target-seam", "h-8", ...ON);
    expect(chip.querySelector("svg")).not.toBeNull();
    await user.click(chip);
    expect(chip).toHaveClass(...OFF);
    expect(chip.querySelector("svg")).toBeNull();
  });
});

describe("AttachKit: the way back and the Garmin credit (Round 55 · 242, D2-12)", () => {
  it("goes back to the run the kit is for", async () => {
    await renderWithRouter(attach());
    // Drawn "Back", heard "Back to run" (#1634 A17).
    const back = screen.getByRole("link", { name: "Back to run" });
    expect(drawnText(back)).toBe("Back");
    expect(back).toHaveAttribute("href", "/runs/01RUN");
    expect(screen.getByRole("banner")).toContainElement(back);
  });

  it("credits Garmin under the title for a run that came through it, once", async () => {
    await renderWithRouter(attach({ run: { deviceName: "Garmin" } }));
    const credits = screen.getAllByText("Garmin");
    expect(credits).toHaveLength(1);
    expect(credits[0]?.previousElementSibling).toBe(
      screen.getByRole("heading", { name: "What did you wear?" }),
    );
  });

  it("credits no one for a run the runner brought themselves", async () => {
    await renderWithRouter(attach());
    expect(screen.queryByText("Garmin")).toBeNull();
  });
});

describe("AttachKit: the suggestion and waiting cards (Round 55 · 240)", () => {
  it("sets the pieces as outlined mono pills, and Change as a pill beside That's it", async () => {
    await renderWithRouter(
      attach({ prefillFor: () => Promise.resolve(candidate()) }),
    );

    const change = await screen.findByRole("button", { name: "Change" });
    const pills = within(region("most-likely")).getAllByRole("listitem", {
      hidden: true,
    });
    for (const pill of pills) {
      expect(pill).toHaveClass("rounded-pill", "border", "border-accent-ink");
      expect(pill.firstElementChild).toHaveClass("font-mono");
    }
    expect(change).toHaveClass("rounded-pill", "border", "border-accent-ink");
    expect(change).not.toHaveClass("underline");
    const accept = screen.getByRole("button", { name: "That’s it" });
    expect(accept).toHaveClass("flex-1", "rounded-pill");
    expect(accept.nextElementSibling).toBe(change);
  });

  it("sets the waiting line at the left, with pink brackets", async () => {
    await renderWithRouter(attach({ prefillFor: neverSettles }));

    const words = within(region("most-likely")).getByText(
      "Checking what you wore at feels 37°",
    );
    const label = words.parentElement;
    expect(label).toHaveClass("justify-items-start");
    // Drawn only: the reading is said in words beside it (#1634 A45).
    const drawn = label?.parentElement;
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    expect(drawn?.nextElementSibling).toHaveClass("sr-only");
    expect(drawn?.nextElementSibling).toHaveTextContent(
      /^Checking what you wore at feels like 37 degrees$/u,
    );
    expect(drawn?.parentElement).toHaveClass("[&_.breathe]:text-action");
  });
});

/**
A window at the desk, or below it, as `matchMedia` answers.
*/
describe("AttachKit: A2b at the desk is a push (Round 54 · 164.3)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pushes to the category at the desk instead of opening the sheet", async () => {
    const user = userEvent.setup();
    atWidth(true);
    const onPush = vi.fn();
    await renderWithRouter(attach({ onPush }));

    await user.click(screen.getByRole("button", { name: "All Tops" }));
    expect(onPush).toHaveBeenCalledWith("tops");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the sheet below the desk, and pushes nowhere", async () => {
    const user = userEvent.setup();
    atWidth(false);
    const onPush = vi.fn();
    await renderWithRouter(attach({ onPush }));

    await user.click(screen.getByRole("button", { name: "+ Hands / head 1" }));
    expect(await screen.findByRole("dialog", { name: "Hands / head" })).toBe(
      document.querySelector("dialog[open]"),
    );
    expect(onPush).not.toHaveBeenCalled();
  });

  it("draws the pushed page in A2's place: back, title, one card of checkboxes, Done", async () => {
    await renderWithRouter(attach({ pushed: "tops" }));

    const page = region("kit-page");
    const back = within(page).getByRole("link", { name: "What did you wear?" });
    // The same page with nothing pushed: the harness renders A2 at "/".
    expect(back).toHaveAttribute("href", "/");
    expect(page.firstElementChild).toBe(back);
    const title = within(page).getByRole("heading", { level: 1 });
    expect(title).toHaveTextContent("Tops");
    expect(title).toHaveClass("font-display", "text-title");
    // Rule 04: the page's h1 is the only one exposed; A2's is hidden under it.
    expect(screen.getAllByRole("heading", { level: 1 })).toStrictEqual([title]);
    expect(within(page).getByText("2 of 3 match feels 37° damp")).toBeVisible();
    const card = within(page).getByRole("list");
    expect(card).toHaveClass("rounded-card", "border", "bg-panel");
    expect(within(card).getAllByRole("checkbox")).toHaveLength(2);
    const done = within(page).getByRole("button", { name: "Done" });
    // R58·302: a button that only closes is the hairline pill, at the
    // desk as on the phone.
    expect(done).toHaveClass("target", "rounded-pill", "border-hairline");
    expect(done).not.toHaveClass("bg-action", "uppercase", "font-display");
    // It is the shared secondary (48 high, the dark hairline), not the
    // sheet's own pill, whose height comes from its padding.
    expect(done).toHaveClass("min-h-control", "dark:border-hairline-2");
    expect(done).not.toHaveClass("py-3");
    // A2 is not drawn, but it is still there, holding the picks.
    const a2 = screen.getByRole("button", {
      name: "Next — did it work?",
      hidden: true,
    });
    expect(a2.closest("[hidden]")).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the picks made on the page when it comes back to A2", async () => {
    const user = userEvent.setup();
    const onPushDone = vi.fn();
    function Pushed(): JSX.Element {
      const [pushed, setPushed] = useState<UiGroup | undefined>("tops");
      return (
        <AttachKit
          units={{ temp: "f", distance: "mi" }}
          runId="01RUN"
          context={context()}
          run={RUN}
          pushed={pushed}
          onPush={noPush}
          onPushDone={() => {
            onPushDone();
            setPushed(undefined);
          }}
          contextFor={neverSettles}
          prefillFor={() => Promise.resolve(undefined)}
          bandRunsFor={() => Promise.resolve([])}
          attachKit={() => Promise.resolve({ entryId: "01NEW" })}
          piecesFor={() => Promise.resolve({ revision: 0 })}
          changePieces={() => Promise.resolve()}
          uploadPhoto={() => Promise.resolve({ key: "k" })}
          renderAddPiece={noAdd}
          renderPhotoStep={keepAsPicked}
        />
      );
    }
    await renderWithRouter(<Pushed />);

    await user.click(
      screen.getByRole("checkbox", { name: "Patagonia Houdini" }),
    );
    expect(screen.getByText("1 selected")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(onPushDone).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-slot='kit-page']")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Patagonia Houdini" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("6.2 mi · 41°F damp · 1 piece")).toBeVisible();
  });

  it("says a sheet opens below the desk, and nothing of the kind at it", async () => {
    // What the press does at this width, said before it is pressed: a
    // push opens no dialog. The window is read again as it is resized.
    const width = atWidth(false);
    await renderWithRouter(attach());
    const all = screen.getByRole("button", { name: "All Tops" });
    const chip = screen.getByRole("button", { name: "+ Hands / head 1" });
    expect(all).toHaveAttribute("aria-haspopup", "dialog");
    expect(chip).toHaveAttribute("aria-haspopup", "dialog");

    act(() => {
      width.resize(true);
    });
    expect(all).not.toHaveAttribute("aria-haspopup");
    expect(chip).not.toHaveAttribute("aria-haspopup");

    act(() => {
      width.resize(false);
    });
    expect(all).toHaveAttribute("aria-haspopup", "dialog");
  });

  it("draws A2 when the pushed category is not one the closet has", async () => {
    await renderWithRouter(attach({ pushed: "shoes" }));

    expect(document.querySelector("[data-slot='kit-page']")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Next — did it work?" })
        .closest("[hidden]"),
    ).toBeNull();
  });
});

describe("AttachKit: weather on its way (Round 62 · 351, #1107)", () => {
  const PENDING = { conditions: undefined, isWeatherPending: true };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("says the suggestion comes with the weather, in the waiting card's frame", async () => {
    const prefillFor = vi.fn(() => Promise.resolve(undefined));
    await renderWithRouter(attach({ context: context(PENDING), prefillFor }));

    const pending = region("most-likely");
    expect(pending).toHaveAttribute("data-state", "weather-pending");
    expect(pending).toHaveAttribute("aria-busy", "true");
    expect(pending).toHaveClass(
      "flex",
      "flex-col",
      "gap-2",
      "rounded-card",
      "border",
      "border-hairline",
      "p-4",
    );
    expect(within(pending).getByText("Most likely")).toHaveClass("text-muted");
    const waiting = within(pending).getByText(
      /^The suggestion comes with the weather/u,
    );
    expect(waiting).toHaveClass("text-body", "font-semibold");
    // The dot drawn, said as a comma (#1634, A10's pattern).
    expect(drawnText(waiting)).toBe(
      "The suggestion comes with the weather. That can take a couple of hours after a run ends. Pick from the closet for now.",
    );
    expect(saidText(waiting)).toBe(
      "The suggestion comes with the weather. That can take a couple of hours after a run ends. Pick from the closet for now.",
    );
    // Not asked: with no conditions it could only say none.
    expect(prefillFor).not.toHaveBeenCalled();
    expect(screen.queryByText(/No weather on this run/u)).toBeNull();
    expect(primary()).toBeVisible();
  });

  it("asks again every ten seconds, and swaps the weather in where it lands", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const contextFor = vi
      .fn<() => Promise<AttachContext | undefined>>()
      .mockResolvedValueOnce(context(PENDING))
      .mockResolvedValue(context());
    const prefillFor = vi.fn(() => Promise.resolve(candidate()));
    await renderWithRouter(
      attach({ context: context(PENDING), contextFor, prefillFor }),
    );
    expect(contextFor).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(contextFor).toHaveBeenCalledTimes(1);
    expect(region("most-likely")).toHaveAttribute(
      "data-state",
      "weather-pending",
    );
    expect(prefillFor).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(contextFor).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(prefillFor).toHaveBeenCalledWith({ data: { runId: "01RUN" } });
    });
    expect(drawnText(await fromLine())).toBe(FROM_DRAWN);
    // And it stops asking: the weather is in.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(contextFor).toHaveBeenCalledTimes(2);
  });

  it("asks for the context by the run", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const contextFor = vi.fn(() => Promise.resolve(context()));
    await renderWithRouter(attach({ context: context(PENDING), contextFor }));

    await vi.advanceTimersByTimeAsync(10_000);
    expect(contextFor).toHaveBeenCalledWith({ data: { runId: "01RUN" } });
  });

  it("says no weather only once the fetch has given up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const contextFor = vi.fn(() =>
      Promise.resolve(context({ conditions: undefined })),
    );
    await renderWithRouter(attach({ context: context(PENDING), contextFor }));
    expect(screen.queryByText(/No weather on this run/u)).toBeNull();

    await vi.advanceTimersByTimeAsync(10_000);

    await waitFor(() => {
      expect(region("most-likely")).toHaveAttribute("data-state", "none");
    });
    expect(
      within(region("most-likely")).getByText(
        "No weather on this run, so no suggestion.",
      ),
    ).toBeVisible();
  });

  it("stops asking after three minutes, and keeps its line", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const contextFor = vi.fn(() => Promise.resolve(context(PENDING)));
    await renderWithRouter(attach({ context: context(PENDING), contextFor }));

    await vi.advanceTimersByTimeAsync(170_000);
    expect(contextFor).toHaveBeenCalledTimes(17);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(contextFor).toHaveBeenCalledTimes(18);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(contextFor).toHaveBeenCalledTimes(18);
    expect(region("most-likely")).toHaveAttribute(
      "data-state",
      "weather-pending",
    );
  });

  it("keeps the context it has when the run has gone since", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const contextFor = vi.fn(() => Promise.resolve(undefined));
    await renderWithRouter(attach({ context: context(PENDING), contextFor }));

    await vi.advanceTimersByTimeAsync(30_000);

    expect(contextFor).toHaveBeenCalledTimes(1);
    expect(region("most-likely")).toHaveAttribute(
      "data-state",
      "weather-pending",
    );
    expect(
      screen.getByRole("button", { name: "Patagonia Houdini" }),
    ).toBeVisible();
  });

  it("asks no sooner after a failed ask: the next ask is the retry (law 3)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const contextFor = vi
      .fn<() => Promise<AttachContext | undefined>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(context());
    await renderWithRouter(attach({ context: context(PENDING), contextFor }));

    await vi.advanceTimersByTimeAsync(10_000);
    expect(contextFor).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(contextFor).toHaveBeenCalledTimes(1);
    expect(region("most-likely")).toHaveAttribute(
      "data-state",
      "weather-pending",
    );

    await vi.advanceTimersByTimeAsync(5000);
    expect(contextFor).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(region("most-likely")).not.toHaveAttribute(
        "data-state",
        "weather-pending",
      );
    });
  });

  it("asks afresh for another run: one run's weather is not the next's", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const contextFor = vi.fn(() => Promise.resolve(context()));
    await renderWithRouter(<SwitchingRuns contextFor={contextFor} />);

    await vi.advanceTimersByTimeAsync(10_000);
    await waitFor(() => {
      expect(region("most-likely")).not.toHaveAttribute(
        "data-state",
        "weather-pending",
      );
    });

    await user.click(screen.getByRole("button", { name: "Next run" }));
    expect(region("most-likely")).toHaveAttribute(
      "data-state",
      "weather-pending",
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(contextFor).toHaveBeenLastCalledWith({ data: { runId: "02RUN" } });
  });

  it("does not ask while the weather is in already", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const contextFor = vi.fn(() => Promise.resolve(context()));
    await renderWithRouter(attach({ contextFor }));

    await vi.advanceTimersByTimeAsync(30_000);

    expect(contextFor).not.toHaveBeenCalled();
  });
});

/**
 * A2 for one run whose weather is on its way, then for the next (#1107):
 * the route keeps the screen mounted across runs.
 */
function SwitchingRuns({
  contextFor,
}: Readonly<{
  contextFor: () => Promise<AttachContext | undefined>;
}>): JSX.Element {
  const [runId, setRunId] = useState("01RUN");
  return (
    <>
      {attach({
        runId,
        context: context({ conditions: undefined, isWeatherPending: true }),
        contextFor,
      })}
      <button
        type="button"
        onClick={() => {
          setRunId("02RUN");
        }}
      >
        Next run
      </button>
    </>
  );
}

/**
 * A2 over an empty closet whose sheet's save adds Houdini (#1106).
 */
function GrowingCloset(): JSX.Element {
  const [grown, setGrown] = useState(context({ groups: [] }));
  return attach({
    context: grown,
    renderAddPiece: (sheet) =>
      sheet.open ? (
        <button
          type="button"
          onClick={() => {
            setGrown(context());
            sheet.onAdded(HOUDINI);
          }}
        >
          Add to closet
        </button>
      ) : undefined,
  });
}

describe("AttachKit: an empty closet (Round 22 Coverage, #1106)", () => {
  const EMPTY = { groups: [] };

  it("offers + Add a piece only, drawn as the category chips are", async () => {
    await renderWithRouter(attach({ context: context(EMPTY) }));

    const picker = region("closet-picker");
    expect(picker).toHaveAttribute("data-state", "empty");
    expect(
      within(picker).getByRole("heading", { name: "From the closet" }),
    ).toBeVisible();
    const add = within(picker).getByRole("button");
    // The "+" is drawn only, as the closet's tile draws its glyph (#1634
    // A37).
    expect(add).toHaveAccessibleName("Add a piece");
    expect(drawnText(add)).toBe("+ Add a piece");
    expect(add).toHaveAttribute("aria-haspopup", "dialog");
    expect(add).toHaveClass(
      "target",
      "rounded-pill",
      "border",
      "border-hairline",
      "px-3",
      "text-quiet",
    );
    expect(add.firstElementChild).toHaveClass("font-mono");
    expect(add.firstElementChild?.firstElementChild).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    // Nothing to filter and nothing else to open.
    expect(
      within(picker).queryByRole("button", { name: /matches/u }),
    ).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the route's sheet on the chip, and closes it when asked", async () => {
    const user = userEvent.setup();
    const renderAddPiece = vi.fn<RenderAddPiece>((sheet) =>
      sheet.open ? (
        <button type="button" onClick={sheet.onClose}>
          Close F
        </button>
      ) : undefined,
    );
    await renderWithRouter(attach({ context: context(EMPTY), renderAddPiece }));
    expect(renderAddPiece).toHaveBeenLastCalledWith(
      expect.objectContaining({ open: false }),
    );

    await user.click(screen.getByRole("button", { name: "Add a piece" }));
    expect(renderAddPiece).toHaveBeenLastCalledWith(
      expect.objectContaining({ open: true }),
    );

    await user.click(screen.getByRole("button", { name: "Close F" }));
    expect(renderAddPiece).toHaveBeenLastCalledWith(
      expect.objectContaining({ open: false }),
    );
    expect(screen.queryByRole("button", { name: "Close F" })).toBeNull();
  });

  it("closes on a save, reads the closet again, and picks the new piece", async () => {
    const user = userEvent.setup();
    const { router } = await renderWithRouter(<GrowingCloset />);
    const invalidate = vi.spyOn(router, "invalidate");

    await user.click(screen.getByRole("button", { name: "Add a piece" }));
    await user.click(screen.getByRole("button", { name: "Add to closet" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Add to closet" }),
      ).toBeNull();
    });
    expect(invalidate).toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Patagonia Houdini" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Tights" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("closes its sheet on a save, before the closet is read again", async () => {
    const user = userEvent.setup();
    const renderAddPiece = vi.fn<RenderAddPiece>((sheet) =>
      sheet.open ? (
        <button
          type="button"
          onClick={() => {
            sheet.onAdded(HOUDINI);
          }}
        >
          Add to closet
        </button>
      ) : undefined,
    );
    await renderWithRouter(attach({ context: context(EMPTY), renderAddPiece }));

    await user.click(screen.getByRole("button", { name: "Add a piece" }));
    await user.click(screen.getByRole("button", { name: "Add to closet" }));

    expect(renderAddPiece).toHaveBeenLastCalledWith(
      expect.objectContaining({ open: false }),
    );
    expect(screen.queryByRole("button", { name: "Add to closet" })).toBeNull();
  });

  it("draws the picker, not the chip, once the closet has a piece", async () => {
    await renderWithRouter(attach());

    expect(region("closet-picker")).not.toHaveAttribute("data-state");
    expect(screen.queryByRole("button", { name: "Add a piece" })).toBeNull();
  });
});

describe("AttachKit: the suggestion is said when it comes (#1634 A7)", () => {
  it("says nothing while it waits", async () => {
    await renderWithRouter(attach({ prefillFor: neverSettles }));

    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
  });

  it("says the suggestion: its pieces, where it is from and its day", async () => {
    await renderWithRouter(
      attach({ prefillFor: () => Promise.resolve(candidate()) }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        /^Most likely: Houdini, Tights, from feels like 39 degrees, damp, Fri Aug 14\.$/u,
      );
    });
    // The card stays as drawn, and is still read: it holds the buttons.
    expect(region("most-likely")).not.toHaveAttribute("aria-hidden");
  });

  it("names only the pieces the card shows", async () => {
    await renderWithRouter(
      attach({
        prefillFor: () =>
          Promise.resolve(candidate({ itemIds: [HOUDINI, "01GONE"] })),
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        /^Most likely: Houdini, from /u,
      );
    });
  });

  it("says the none line, drawn only while the region says it", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach());

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        /^No usual kit at feels like 37 degrees yet\.$/u,
      );
    });
    const line = within(region("most-likely")).getByText(
      "No usual kit at feels 37° yet.",
    ).parentElement;
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(line).toHaveClass("text-body", "font-semibold");
    expect(saidText(region("most-likely"))).toBe(
      "Pick what you wore. We’ll suggest a kit next time the weather is like this.",
    );

    // Said once: the filter's count takes the region, and the line is
    // read again where it is drawn.
    await user.click(
      screen.getByRole("button", {
        name: "feels like 37 degrees, damp, matches conditions",
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(/^Showing 5 of 5$/u);
    expect(line).not.toHaveAttribute("aria-hidden");
    expect(saidText(line)).toBe("No usual kit at feels like 37 degrees yet.");
  });

  it("says why there is none when the run has no weather", async () => {
    await renderWithRouter(
      attach({ context: context({ conditions: undefined }) }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        /^No weather on this run, so no suggestion\.$/u,
      );
    });
  });

  it("leaves a failed attach's words to the region", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      attach({
        prefillFor: () => Promise.resolve(candidate()),
        attachKit: () => Promise.reject(new Error("D1 down")),
      }),
    );
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/^Most likely:/u);
    });

    await user.click(screen.getByRole("button", { name: "That’s it" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).not.toHaveTextContent(
        /^Most likely:/u,
      );
    });
    // The region has moved on, so the card is heard again in its place.
    expect(
      within(region("most-likely"))
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Houdini", "Tights"]);
    expect(
      screen.getByRole("button", { name: "That’s it" }),
    ).toHaveAccessibleDescription(FROM_SAID);
    const line = await fromLine();
    expect(line.closest("[aria-hidden='true']")).toBeNull();
  });
});

/**
A2b's Tops sheet, opened from ALL ›.
*/
async function openTops(): Promise<HTMLElement> {
  const user = userEvent.setup();
  await renderWithRouter(attach());
  await user.click(screen.getByRole("button", { name: "All Tops" }));
  return screen.findByRole("dialog", { name: "Tops" });
}

/**
The sheet's own status region.
*/
function sheetStatus(sheet: HTMLElement): HTMLElement {
  return within(sheet).getByRole("status");
}

/**
Types a whole search at once.
*/
function search(sheet: HTMLElement, query: string): void {
  fireEvent.change(within(sheet).getByRole("searchbox"), {
    target: { value: query },
  });
}

describe("AttachKit: A2b says what it shows (#1634 A44)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("has a region of its own, since A2's is behind the sheet, and says nothing yet", async () => {
    const sheet = await openTops();

    const status = sheetStatus(sheet);
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveClass("sr-only");
    expect(status).toHaveTextContent(/^$/u);
  });

  it("says the count when the filter toggles, in A2's chip's words", async () => {
    const user = userEvent.setup();
    const sheet = await openTops();
    const chip = within(sheet).getByRole("button", {
      name: "Matches conditions",
    });

    await user.click(chip);
    expect(sheetStatus(sheet)).toHaveTextContent(/^Showing 3 of 3$/u);
    await user.click(chip);
    expect(sheetStatus(sheet)).toHaveTextContent(/^Showing 2 of 3$/u);
  });

  it("counts what the search leaves when the filter toggles", async () => {
    const user = userEvent.setup();
    const sheet = await openTops();
    search(sheet, "singlet");

    await user.click(
      within(sheet).getByRole("button", { name: "Matches conditions" }),
    );

    expect(sheetStatus(sheet)).toHaveTextContent(/^Showing 1 of 3$/u);
  });

  it("says the search's count once the typing stops, not on every letter", async () => {
    const sheet = await openTops();
    vi.useFakeTimers();

    search(sheet, "h");
    act(() => {
      vi.advanceTimersByTime(400);
    });
    search(sheet, "ha");
    act(() => {
      vi.advanceTimersByTime(400);
    });
    // The first letter's count was dropped for the second's.
    expect(sheetStatus(sheet)).toHaveTextContent(/^$/u);

    act(() => {
      vi.advanceTimersByTime(200);
    });
    // "ha" finds Harrier, under the filter that is on.
    expect(sheetStatus(sheet)).toHaveTextContent(/^Showing 1 of 3$/u);
  });

  it("drops a search's pending count when the filter toggles", async () => {
    const sheet = await openTops();
    vi.useFakeTimers();

    // Filtered, "singlet" finds nothing; unfiltered, the Singlet.
    search(sheet, "singlet");
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Matches conditions" }),
    );
    expect(sheetStatus(sheet)).toHaveTextContent(/^Showing 1 of 3$/u);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(sheetStatus(sheet)).toHaveTextContent(/^Showing 1 of 3$/u);
  });

  it("says its count on the pushed page too, where A2's region is hidden", async () => {
    const user = userEvent.setup();
    await renderWithRouter(attach({ pushed: "tops" }));

    const page = region("kit-page");
    await user.click(
      within(page).getByRole("button", { name: "Matches conditions" }),
    );

    // One region heard: A2's is hidden with A2 under the push.
    expect(screen.getAllByRole("status")).toStrictEqual([
      within(page).getByRole("status"),
    ]);
    expect(within(page).getByRole("status")).toHaveTextContent(
      /^Showing 3 of 3$/u,
    );
  });
});

/**
 * An upload that fails `times` times and then lands: each failure keeps
 * the runner on A2, over a kit that is already attached.
 */
function failingUpload(times: number) {
  const uploadPhoto = vi.fn<
    (input: { data: FormData }) => Promise<{ key: string }>
  >(() => Promise.resolve({ key: "k" }));
  for (let failed = 0; failed < times; failed += 1) {
    uploadPhoto.mockRejectedValueOnce(new Error("R2 hiccup"));
  }
  return uploadPhoto;
}

function kitSaves() {
  return {
    attachKit: vi.fn<
      (input: {
        data: { runId: string; itemIds: string[]; idempotencyKey: string };
      }) => Promise<{ entryId: string }>
    >(() => Promise.resolve({ entryId: "01NEW" })),
    piecesFor: vi.fn<
      (input: {
        data: { entryId: string };
      }) => Promise<{ revision: number } | undefined>
    >(() => Promise.resolve({ revision: 4 })),
    changePieces: vi.fn<
      (input: {
        data: { entryId: string; itemIds: string[]; seenRevision: number };
      }) => Promise<unknown>
    >(() => Promise.resolve()),
  };
}

/**
 * A photo held, the Houdini picked and Next pressed, with the upload
 * failing: the kit is attached, and the runner is still on A2.
 */
async function attachedWithAnUnsentPhoto(
  user: ReturnType<typeof userEvent.setup>,
  saves: ReturnType<typeof kitSaves>,
  failures = 1,
) {
  const uploadPhoto = failingUpload(failures);
  const rendered = await renderWithRouter(attach({ ...saves, uploadPhoto }));
  await user.upload(photoInput(), jpeg());
  await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
  await user.click(primary());
  await screen.findByText(/The photo didn't upload/u, ROW);
  return { ...rendered, uploadPhoto };
}

/**
The photo row's drawn message, which must be saying `words`.
*/
function drawn(words: string): HTMLElement {
  const message = document.querySelector<HTMLElement>("#photo-row-message");
  if (message?.textContent !== words) {
    throw new Error(`the photo row does not draw "${words}"`);
  }
  return message;
}

describe("AttachKit: a photo that did not go up is said (#1787)", () => {
  type PhotoAnswer = { key: string } | { refusal: string };
  const ONE_UNSENT =
    "The photo didn't upload. Your kit is attached — press Next to try again, or remove the photo to go on.";

  it("says the unsent photo's sentence in the status region, and draws it once for a reader", async () => {
    const user = userEvent.setup();
    await attachedWithAnUnsentPhoto(user, kitSaves());

    expect(screen.getByRole("status")).toHaveTextContent(ONE_UNSENT);
    expect(drawn(ONE_UNSENT)).toHaveAttribute("aria-hidden", "true");
    // Still what the add box is described by.
    expect(photoInput()).toHaveAccessibleDescription(/^The photo didn't/u);
  });

  it("says a refusal with the kit that did attach", async () => {
    const user = userEvent.setup();
    const refused =
      "That's 50 photos today. You can add more tomorrow. Your kit is attached. To go on, remove any photo still here and press Next.";
    const uploadPhoto = vi
      .fn<(input: { data: FormData }) => Promise<PhotoAnswer>>()
      .mockResolvedValue({
        refusal: "That's 50 photos today. You can add more tomorrow.",
      });
    await renderWithRouter(attach({ ...kitSaves(), uploadPhoto }));
    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(refused);
    });
    expect(drawn(refused)).toHaveAttribute("aria-hidden", "true");
  });

  it("counts only the photos that did not go up", async () => {
    const user = userEvent.setup();
    namedPreviews();
    const uploadPhoto = vi
      .fn<(input: { data: FormData }) => Promise<PhotoAnswer>>()
      .mockResolvedValueOnce({ key: "k" })
      .mockRejectedValueOnce(new Error("R2 hiccup"));
    await renderWithRouter(attach({ ...kitSaves(), uploadPhoto }));
    await user.upload(photoInput(), jpeg("a.jpg"));
    await user.upload(photoInput(), jpeg("b.jpg"));
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(ONE_UNSENT);
    });
    expect(screen.getByRole("status")).not.toHaveTextContent(/photos didn't/u);
  });

  it("shows the message to a reader again once the region says something else", async () => {
    const user = userEvent.setup();
    namedPreviews();
    const uploadPhoto = vi
      .fn<(input: { data: FormData }) => Promise<PhotoAnswer>>()
      .mockRejectedValue(new Error("R2 hiccup"));
    await renderWithRouter(attach({ ...kitSaves(), uploadPhoto }));
    await user.upload(photoInput(), jpeg("a.jpg"));
    await user.upload(photoInput(), jpeg("b.jpg"));
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());
    await screen.findByText(/^2 photos didn't upload/u, ROW);

    // The row's count follows the Remove; the region still says two.
    await removePhoto(user, "Photo 1 of 2");

    expect(drawn(ONE_UNSENT)).not.toHaveAttribute("aria-hidden");
  });

  it("empties the region while the photo is sent again, so a second failure is said again", async () => {
    const user = userEvent.setup();
    const again: { fail: () => void } = { fail: noPush };
    const uploadPhoto = vi
      .fn<(input: { data: FormData }) => Promise<PhotoAnswer>>()
      .mockRejectedValueOnce(new Error("R2 hiccup"))
      .mockImplementationOnce(
        () =>
          new Promise<PhotoAnswer>((_resolve, reject) => {
            again.fail = () => {
              reject(new Error("R2 hiccup"));
            };
          }),
      );
    await renderWithRouter(attach({ ...kitSaves(), uploadPhoto }));
    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(ONE_UNSENT);
    });

    await user.click(primary());
    await waitFor(() => {
      expect(uploadPhoto).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);

    again.fail();
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(ONE_UNSENT);
    });
  });
});

describe("AttachKit: pieces changed once the kit is attached (#2274)", () => {
  it("saves a piece added after the attach as a change to the kit, then goes on", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    const { router } = await attachedWithAnUnsentPhoto(user, saves);

    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    // The entry's revision as it stands, read as the press is made.
    expect(saves.piecesFor).toHaveBeenCalledExactlyOnceWith({
      data: { entryId: "01NEW" },
    });
    expect(saves.changePieces).toHaveBeenCalledExactlyOnceWith({
      data: {
        entryId: "01NEW",
        itemIds: [HOUDINI, HARRIER],
        seenRevision: 4,
      },
    });
    expect(saves.attachKit).toHaveBeenCalledTimes(1);
  });

  it("saves a piece taken off after the attach", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    const rendered = await renderWithRouter(
      attach({ ...saves, uploadPhoto: failingUpload(1) }),
    );
    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());
    await screen.findByText(/The photo didn't upload/u, ROW);

    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());

    await waitFor(() => {
      expect(rendered.router.state.location.pathname).toBe(
        "/feed/verdict/01NEW",
      );
    });
    expect(saves.changePieces).toHaveBeenCalledExactlyOnceWith({
      data: { entryId: "01NEW", itemIds: [HOUDINI], seenRevision: 4 },
    });
  });

  it("saves one piece swapped for another, the count unchanged", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    const { router } = await attachedWithAnUnsentPhoto(user, saves);

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.changePieces).toHaveBeenCalledExactlyOnceWith({
      data: { entryId: "01NEW", itemIds: [HARRIER], seenRevision: 4 },
    });
  });

  it("changes nothing for the kit as attached, picked in another order", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    const rendered = await renderWithRouter(
      attach({ ...saves, uploadPhoto: failingUpload(1) }),
    );
    await user.upload(photoInput(), jpeg());
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());
    await screen.findByText(/The photo didn't upload/u, ROW);

    // Off and on again: the same two pieces, the other way round.
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    await waitFor(() => {
      expect(rendered.router.state.location.pathname).toBe(
        "/feed/verdict/01NEW",
      );
    });
    expect(saves.piecesFor).not.toHaveBeenCalled();
    expect(saves.changePieces).not.toHaveBeenCalled();
  });

  it("saves a change once: the next Next over the same picks only sends the photo", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    const { router } = await attachedWithAnUnsentPhoto(user, saves, 2);

    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());
    await waitFor(() => {
      expect(saves.changePieces).toHaveBeenCalledTimes(1);
    });
    await screen.findByText(/The photo didn't upload/u, ROW);
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.piecesFor).toHaveBeenCalledTimes(1);
    expect(saves.changePieces).toHaveBeenCalledTimes(1);
  });

  it("holds the changed kit to the rule a new one is: at least one piece", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    const { router } = await attachedWithAnUnsentPhoto(user, saves);

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    expect(await screen.findByText("Pick at least one piece.")).toBeVisible();
    expect(saves.piecesFor).not.toHaveBeenCalled();
    expect(saves.changePieces).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/");
  });

  it("says Saving, not Attaching, while the change is on its way", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    const landing = Promise.withResolvers<undefined>();
    saves.changePieces.mockReturnValueOnce(landing.promise);
    const { router, uploadPhoto } = await attachedWithAnUnsentPhoto(
      user,
      saves,
    );

    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());

    const button = await screen.findByRole("button", { name: "Saving" });
    expectBusy(button);
    expect(screen.queryByRole("button", { name: "Attaching" })).toBeNull();
    // A press while it waits does nothing, even over the kit as attached:
    // going on now would leave the change to land behind the runner.
    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(button);
    expect(uploadPhoto).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe("/");
    landing.resolve(undefined);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.changePieces).toHaveBeenCalledTimes(1);
  });

  it("shows the suggested kit as picked once That’s it sends it, so Next only sends the photo again", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    const { router } = await renderWithRouter(
      attach({
        ...saves,
        uploadPhoto: failingUpload(1),
        prefillFor: () => Promise.resolve(candidate()),
      }),
    );
    await user.upload(photoInput(), jpeg());
    await user.click(await screen.findByRole("button", { name: "That’s it" }));
    await screen.findByText(/The photo didn't upload/u, ROW);
    for (const name of ["Patagonia Houdini", "Tights"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    }

    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(screen.queryByText("Pick at least one piece.")).toBeNull();
    expect(saves.changePieces).not.toHaveBeenCalled();
  });

  it("says the change was not saved, never that nothing attached, and tries it again", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    saves.changePieces.mockRejectedValueOnce(new Error("D1 unavailable"));
    const { router } = await attachedWithAnUnsentPhoto(user, saves);

    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());

    const band = await screen.findByText("Not saved");
    expect(band.closest("[data-part='failure-band']")).not.toBeNull();
    expect(screen.queryByText("Nothing attached")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Not saved. We had a problem on our end.",
    );
    expect(router.state.location.pathname).toBe("/");
    expectAvailable(primary());

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.changePieces).toHaveBeenLastCalledWith({
      data: {
        entryId: "01NEW",
        itemIds: [HOUDINI, HARRIER],
        seenRevision: 4,
      },
    });
    expect(saves.attachKit).toHaveBeenCalledTimes(1);
  });

  it("goes on with nothing to change when the entry is gone since", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    saves.piecesFor.mockResolvedValueOnce(undefined);
    const { router } = await attachedWithAnUnsentPhoto(user, saves);

    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.changePieces).not.toHaveBeenCalled();
  });

  it("saves the picks as they stand when an attach whose answer was lost had other pieces", async () => {
    // The first press may have landed before the connection dropped. The
    // second, under the same key, is answered with the entry that one
    // made and writes nothing, so the pieces picked since are a change.
    const user = userEvent.setup();
    const saves = kitSaves();
    saves.attachKit.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { router } = await renderWithRouter(attach(saves));

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());
    await screen.findByText("Nothing attached");
    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.attachKit).toHaveBeenCalledTimes(2);
    expect(saves.changePieces).toHaveBeenCalledExactlyOnceWith({
      data: {
        entryId: "01NEW",
        itemIds: [HOUDINI, HARRIER],
        seenRevision: 4,
      },
    });
    expect(screen.queryByText("Nothing attached")).toBeNull();
  });

  it("saves the first press's picks again when a second press with others may have landed", async () => {
    // Neither press was answered, so the entry may hold either kit.
    const user = userEvent.setup();
    const saves = kitSaves();
    saves.attachKit
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { router } = await renderWithRouter(attach(saves));

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());
    await screen.findByText("Nothing attached");
    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());
    await waitFor(() => {
      expect(saves.attachKit).toHaveBeenCalledTimes(2);
    });
    await screen.findByText("Nothing attached");
    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.changePieces).toHaveBeenCalledExactlyOnceWith({
      data: { entryId: "01NEW", itemIds: [HOUDINI], seenRevision: 4 },
    });
  });

  it("saves the attached picks again after a change to others that may have landed", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    saves.changePieces.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { router } = await attachedWithAnUnsentPhoto(user, saves);

    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());
    await screen.findByText("Not saved");
    await user.click(screen.getByRole("button", { name: "Harrier" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.changePieces).toHaveBeenCalledTimes(2);
    expect(saves.changePieces).toHaveBeenLastCalledWith({
      data: { entryId: "01NEW", itemIds: [HOUDINI], seenRevision: 4 },
    });
    // The failed change's band went with the save that answered it.
    expect(screen.queryByText("Not saved")).toBeNull();
  });

  it("sends the same picks on after an attach whose answer was lost, changing nothing", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    saves.attachKit.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { router } = await renderWithRouter(attach(saves));

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());
    await screen.findByText("Nothing attached");
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.changePieces).not.toHaveBeenCalled();
  });

  it("changes nothing after a first attach that lands", async () => {
    const user = userEvent.setup();
    const saves = kitSaves();
    const { router } = await renderWithRouter(attach(saves));

    await user.click(screen.getByRole("button", { name: "Patagonia Houdini" }));
    await user.click(primary());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/verdict/01NEW");
    });
    expect(saves.piecesFor).not.toHaveBeenCalled();
    expect(saves.changePieces).not.toHaveBeenCalled();
  });
});
