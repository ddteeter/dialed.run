import {
  act,
  cleanup,
  configure,
  getConfig,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { z } from "zod";

import {
  importPollIntervalMs,
  STALL_AFTER_MS,
} from "../../src/modules/runs/imports/import-polling";
import type {
  FileUpload,
  ImportOutcome,
} from "../../src/modules/runs/imports/imports";
import { UploadForm } from "../../src/modules/runs/imports/components/UploadForm";
import type { GarminImportActions } from "../../src/modules/runs/garmin/components/GarminImport";
import { ParsedCard } from "../../src/modules/runs/imports/components/ParsedCard";
import type { Retime } from "../../src/modules/runs/imports/components/ParsedCard";
import {
  NO_TRACK_MESSAGE,
  PARSE_FAILURE_MESSAGE,
} from "../../src/modules/runs/upload-limits";
import { ACTION_PRIMARY, SECONDARY_PILL_INLINE } from "../../src/ui";
import { DURATION } from "../../src/ui/motion";
import { expectBusy } from "../ui/unavailable";
import { queryWeatherCredit } from "../ui/weather-credit";
import {
  RUN_ID,
  SAT_MORNING,
  renderWithRouter,
  runConditions,
  runSummary,
} from "./run-fixtures";
import { carriedSince } from "../ui/carry-spy";
import { drawnText, saidText } from "./spoken-text";

/**
 * A1, in place (round 22): every outcome of an upload renders in the step
 * itself — the well breathing while it reads, the parsed card or a
 * duplicate's receipt where the well was, a parse failure on the well, a
 * stall on the form's band. Nothing navigates.
 */

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/u;

function gpx(name = "run.gpx"): File {
  return new File(["<gpx/>"], name, { type: "application/gpx+xml" });
}

function dropInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    "[data-part='drop-zone'] input[type='file']",
  );
  if (input === null) throw new Error("no drop zone input");
  return input;
}

/**
 * #1123: the well's sentence is heard once. The step's region says it, so
 * the drawn copy is hidden from a reader, and the field is still
 * described by it (a hidden node an `aria-describedby` names is read).
 */
function expectHeardOnce(sentence: string): void {
  expect(told()).toHaveTextContent(sentence);
  const drawn = screen.getByText(sentence, ON_SCREEN);
  expect(drawn).toHaveAttribute("aria-hidden", "true");
  expect(dropInput().getAttribute("aria-describedby")?.split(" ")).toContain(
    drawn.id,
  );
}

function well(): HTMLElement {
  const found = document.querySelector<HTMLElement>("[data-part='drop-zone']");
  if (found === null) throw new Error("no drop zone");
  return found;
}

/**
 * SQL NULL, as the import row carries an absent reason — parsed rather
 * than typed, because the lint's rule against `null` is right everywhere
 * except where a column says it.
 */
const NO_REASON = z.null().parse(JSON.parse("null"));

function outcome(overrides: Partial<ImportOutcome> = {}): ImportOutcome {
  return {
    status: "pending",
    failureReason: NO_REASON,
    run: undefined,
    ...overrides,
  };
}

/**
A promise that never settles.
*/
function never(): Promise<never> {
  return new Promise(() => {
    // deliberately never settled
  });
}

/**
A read that never answers — an import still being looked for.
*/
function neverAnswers(): Promise<ImportOutcome | undefined> {
  return never();
}

function parsed(overrides: Parameters<typeof runSummary>[0] = {}) {
  return () =>
    Promise.resolve(outcome({ status: "done", run: runSummary(overrides) }));
}

function parsedCard(): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    "[data-slot='parsed-card']",
  );
  if (found === null) throw new Error("no parsed-card");
  return found;
}

/**
 * What a sentence on screen is looked for under: the step's status region
 * says the same words to a screen reader, and is not the screen.
 */
const ON_SCREEN = { ignore: "script, style, [role='status']" };

/**
 * The step's one status region, which stays mounted while the well, the
 * card and the receipt swap in and out beneath it.
 */
function told(): HTMLElement {
  const [first] = screen.getAllByRole("status");
  if (first === undefined) throw new Error("no status region");
  return first;
}

type Upload = (input: { data: FormData }) => Promise<FileUpload>;
type GetOutcome = (input: {
  data: { importId: string };
}) => Promise<ImportOutcome | undefined>;

/**
 * Waits until the form is watching the import: its first poll has gone
 * out, so the poll and stall timers exist. Fake time advanced before that
 * jumps the clock over timers not yet set, and the poll and stall timers
 * land past the window instead of in it.
 */
async function firstPoll(getOutcome: Mock<GetOutcome>): Promise<void> {
  await waitFor(() => {
    expect(getOutcome).toHaveBeenCalled();
  });
}

function form(
  overrides: {
    upload?: Upload;
    getOutcome?: GetOutcome;
    retime?: Retime;
    units?: { temp: "f" | "c"; distance: "mi" | "km" };
    garmin?: GarminImportActions;
  } = {},
) {
  return (
    <UploadForm
      upload={
        overrides.upload ??
        (() => Promise.resolve({ isStarted: true, importId: "01IMPORT" }))
      }
      getOutcome={overrides.getOutcome ?? (() => Promise.resolve(outcome()))}
      retime={overrides.retime ?? (() => Promise.resolve("moved"))}
      units={overrides.units ?? { temp: "f", distance: "mi" }}
      garmin={overrides.garmin}
    />
  );
}

/**
 * Every test in this file runs on a clock it owns, and the wall clock
 * decides nothing.
 *
 * A1 is made of timers — a poll every two seconds, a stall at twenty, a
 * grace before a success moves on — and these tests used to wait for them
 * in real time: most on the real clock inside `waitFor`'s one-second
 * budget (one at four seconds, to fit a real two-second poll), the rest on
 * a fake clock that `shouldAdvanceTime` also moved with the wall clock. So
 * a process that stopped being scheduled for a second or two — a loaded
 * machine, a push gate's dry run — failed whichever test it landed in.
 * When it resumes, every timer that came due during the pause fires in
 * order of due time, so `waitFor`'s deadline goes off before the work it
 * was waiting for, which only queues its next step once it runs.
 *
 * Now the clock moves only when a test moves it: `user-event` advances it
 * for its own pauses, `elapse` for the form's, and Testing Library's
 * `waitFor` — which recognises fake timers only through the global `jest`
 * that `test/dom-setup.ts` installs — steps it fifty milliseconds a turn, so its budget is counted in
 * fake time and a pause in the real world spends none of it. Only the
 * timers are faked: `Date` and `Intl` stay real, because the run's clock
 * is read through them and one test spies on `Intl` itself.
 */
const ONLY_TIMERS: Parameters<typeof vi.useFakeTimers>[0] = {
  toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
};

/**
 * The test that owns the clock, for as long as it runs.
 *
 * This exists for a test that times out, whose body vitest does not stop.
 * It used to run on into the tests after it — parked in a `waitFor` whose
 * deadline had gone with the uninstalled clock, re-checking on every later
 * change to the page until one happened to pass, then advancing the next
 * test's clock inside an `act()` that overlapped the next test's own.
 * React keeps one depth counter for every `act()` in the file, and scopes
 * that overlap rather than nest leave it wrong for good: the queue is
 * never flushed again, and every render after that came up empty — one
 * slow test, then thirty-odd "no drop zone input" failures. So every move
 * of the clock is made on behalf of the test that started it, a test ends
 * only once its last move has, and a body that runs on past its test
 * stops at its next move and touches nothing.
 */
interface Owner {
  isOpen: boolean;
}
const clock: { owner: Owner; moving: Promise<void> | undefined } = {
  owner: { isOpen: false },
  moving: undefined,
};

/**
 * Moves the clock for `by`, inside `act()` so what it wakes lands. A body
 * that has outlived its test waits here forever instead, holding no
 * `act()`.
 */
function move(by: Owner, work: () => unknown): Promise<void> {
  if (!by.isOpen) return never();
  const step = act(async () => {
    await work();
  });
  clock.moving = step;
  return step;
}

/**
 * Testing Library's own way to move a fake clock, put back once this file
 * is done. Its setting is the process's, and `move` waits forever for a
 * test it does not own: with isolation off, every fake-clock `waitFor` in
 * the files after this one hung on it (#1891).
 */
const originalConfig = { ...getConfig() };
afterAll(() => {
  configure({ ...originalConfig });
});

beforeEach(() => {
  const test: Owner = { isOpen: true };
  clock.owner = test;
  vi.useFakeTimers(ONLY_TIMERS);
  // Read once by each `waitFor` as it starts, so a `waitFor` left running
  // by a timed-out test keeps the owner it started under.
  configure({ unstable_advanceTimersWrapper: (work) => move(test, work) });
});

/**
 * How long a form may go on finishing once it is gone: the longest motion
 * there is. What legitimately outlives an unmount here is a grace before a
 * success moves on (`useFormSubmit` waits `DURATION.instant`), and nothing
 * in the product animates longer than `reveal`. A timer still pending past
 * that is not a tail but a leak.
 */
const SETTLED_AFTER_MS = DURATION.reveal;

/**
 * Every test ends with the form unmounted and its timers run out, on this
 * file's clock.
 *
 * `test/dom-setup.ts` fails a file that leaves a timer pending, but it
 * watches only real timers, and in this file every timer is a fake one
 * that `useRealTimers` throws away. So a stall timer the form forgot to
 * clear, or a five-minute garbage collection its query client scheduled on
 * the way out, passed here unseen. This is that drain in fake time: unmount,
 * give whatever was finishing its last moment, and count what is left.
 *
 * It moves the clock under an owner of its own, once the test's last move
 * has landed, so a body that outlived its test cannot share the `act()`.
 */
afterEach(async () => {
  clock.owner.isOpen = false;
  try {
    await clock.moving;
  } catch {
    // The test has already failed, with its own error.
  }
  try {
    cleanup();
    await move({ isOpen: true }, () =>
      vi.advanceTimersByTimeAsync(SETTLED_AFTER_MS),
    );
    expect(
      vi.getTimerCount(),
      `timer(s) still pending ${String(SETTLED_AFTER_MS)}ms after the form unmounted`,
    ).toBe(0);
  } finally {
    clock.moving = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

/**
A runner at the keyboard, whose pauses are spent on this file's clock.
*/
function setupUser(options: Parameters<typeof userEvent.setup>[0] = {}) {
  const by = clock.owner;
  return userEvent.setup({
    ...options,
    advanceTimers: async (ms) => {
      if (!by.isOpen) await never();
      vi.advanceTimersByTime(ms);
    },
  });
}

/**
Moves this file's clock, and lets everything that was waiting on it land.
*/
async function elapse(ms: number): Promise<void> {
  await move(clock.owner, () => vi.advanceTimersByTimeAsync(ms));
}

/**
 * How long A1 waits between asks, read from its own policy when a test
 * runs, not while the file is collected (#1844).
 */
function pollMs(): number {
  return importPollIntervalMs(undefined, 0);
}

describe("A1 at rest", () => {
  it("is the drop zone, in the board's words, taking the three file types", async () => {
    await renderWithRouter(form());

    expect(well()).toHaveAttribute("data-state", "empty");
    expect(well()).toHaveTextContent("GPX / TCX / FIT");
    expect(well()).toHaveTextContent("Drop a file, or browse");
    expect(well()).toHaveTextContent(
      "From your watch export or any tracking app.",
    );
    expect(dropInput()).toHaveAttribute("accept", ".fit,.gpx,.tcx");
    // R55·233: A1 has no rail and no measure of its own. The well fills
    // the page's column, which is the 620 at every desk width.
    // The well's own box, then the one that holds it and its bands.
    const before = well().parentElement?.parentElement;
    expect(before?.className).toBe("flex flex-col gap-3");
    const around: string[] = [];
    for (let box = well().parentElement; box; box = box.parentElement) {
      around.push(box.className);
    }
    expect(around.join(" ")).not.toMatch(/desk:/u);
  });

  it("holds no file name in the reading label it keeps in reserve", async () => {
    // The breathing label sits under the title, hidden, so the well does
    // not change size when a read starts. At rest it names nothing: a
    // stale name there would size the well to a file no longer in it.
    await renderWithRouter(form());

    expect(within(well()).getByText("Reading")).not.toBeVisible();
  });

  it("says to let go while a file is held over it", async () => {
    await renderWithRouter(form());

    fireEvent.dragOver(well());

    expect(well()).toHaveAttribute("data-state", "drag-over");
    expect(within(well()).getByText("Let go to read it")).toBeVisible();
  });
});

describe("A1: a file refused before it is sent", () => {
  it.each([
    [
      "a wrong type",
      new File(["x"], "run.csv"),
      "That's not a GPX, TCX or FIT file. Export the run in one of those formats.",
    ],
    [
      "an empty file",
      new File([], "run.gpx"),
      "That file is empty. Export the run again.",
    ],
  ])("marks the well for %s, and sends nothing", async (_, file, sentence) => {
    const user = setupUser({ applyAccept: false });
    const upload = vi.fn<Upload>();
    await renderWithRouter(form({ upload }));

    await user.upload(dropInput(), file);

    expect(screen.getByText(sentence, ON_SCREEN)).toBeVisible();
    expect(well()).toHaveAttribute("data-state", "error");
    expect(upload).not.toHaveBeenCalled();
    expectHeardOnce(sentence);
  });

  it("marks the well when the server says the day's uploads are used up (SA-M29)", async () => {
    const user = setupUser();
    const sentence = "That's 30 run files today. You can upload more tomorrow.";
    const getOutcome = vi.fn<GetOutcome>();
    const upload = vi
      .fn<Upload>()
      .mockResolvedValue({ isStarted: false, refusal: sentence });
    await renderWithRouter(form({ upload, getOutcome }));

    await user.upload(dropInput(), gpx());

    expect(await screen.findByText(sentence, ON_SCREEN)).toBeVisible();
    expect(well()).toHaveAttribute("data-state", "error");
    expect(told()).toHaveTextContent(sentence);
    expect(screen.queryByText("Nothing saved")).toBeNull();
    expect(getOutcome).not.toHaveBeenCalled();
  });

  it("refuses a file over its format's cap by its size, and says which", async () => {
    const user = setupUser();
    await renderWithRouter(form());

    const big = new File([new Uint8Array(25 * 1024 * 1024 + 1)], "long.gpx");
    await user.upload(dropInput(), big);

    expect(
      screen.getByText(
        "That GPX file is larger than 25 MB. Export the run as a FIT file instead.",
        ON_SCREEN,
      ),
    ).toBeVisible();
  });

  it("refuses a FIT file over the FIT cap, which is its own", async () => {
    const user = setupUser();
    await renderWithRouter(form());

    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "long.fit");
    await user.upload(dropInput(), big);

    expect(
      screen.getByText(
        "That FIT file is larger than 10 MB. Enter the run by hand instead.",
        ON_SCREEN,
      ),
    ).toBeVisible();
  });

  it("clears the mark when a good file follows", async () => {
    const user = setupUser({ applyAccept: false });
    await renderWithRouter(form({ getOutcome: neverAnswers }));

    await user.upload(dropInput(), new File(["x"], "run.csv"));
    await user.upload(dropInput(), gpx());

    expect(
      screen.queryByText(
        "That's not a GPX, TCX or FIT file. Export the run in one of those formats.",
      ),
    ).toBeNull();
  });

  it("does nothing when the picker is dismissed", async () => {
    const user = setupUser();
    const upload = vi.fn<Upload>();
    await renderWithRouter(form({ upload }));

    await user.upload(dropInput(), []);

    expect(upload).not.toHaveBeenCalled();
    expect(well()).toHaveAttribute("data-state", "empty");
  });

  it.each([
    // An input's `files` is typed `FileList | null`; the null is parsed
    // for the same reason as `NO_REASON`'s.
    ["no file list at all", z.null().parse(JSON.parse("null"))],
    ["an empty file list", []],
  ])("takes %s quietly, without throwing", async (_, files) => {
    const upload = vi.fn<Upload>();
    const thrown: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      thrown.push(event.error);
      event.preventDefault();
    };
    globalThis.addEventListener("error", onError);
    await renderWithRouter(form({ upload }));

    try {
      fireEvent.change(dropInput(), { target: { files } });
    } finally {
      globalThis.removeEventListener("error", onError);
    }

    expect(thrown).toEqual([]);
    expect(upload).not.toHaveBeenCalled();
    expect(well()).toHaveAttribute("data-state", "empty");
  });

  it("drops the last refusal the moment a good file starts sending", async () => {
    const user = setupUser({ applyAccept: false });
    const pending = Promise.withResolvers<FileUpload>();
    await renderWithRouter(form({ upload: () => pending.promise }));

    await user.upload(dropInput(), new File(["x"], "run.csv"));
    await user.upload(dropInput(), gpx("good.gpx"));

    expect(well()).toHaveAttribute("data-state", "uploading");
    expect(
      screen.queryByText(
        "That's not a GPX, TCX or FIT file. Export the run in one of those formats.",
      ),
    ).toBeNull();
    pending.resolve({ isStarted: true, importId: "01IMPORT" });
  });

  it("drops a failed send's band when a refused file follows it", async () => {
    const user = setupUser({ applyAccept: false });
    await renderWithRouter(
      form({ upload: () => Promise.reject(new TypeError("Failed to fetch")) }),
    );
    await user.upload(dropInput(), gpx());
    await screen.findByText("Nothing saved");

    await user.upload(dropInput(), new File(["x"], "run.csv"));

    expect(
      screen.getByText(
        "That's not a GPX, TCX or FIT file. Export the run in one of those formats.",
        ON_SCREEN,
      ),
    ).toBeVisible();
    expect(screen.queryByText("Nothing saved")).toBeNull();
  });

  it("puts a refused file on the well in a failed read's place", async () => {
    const user = setupUser({ applyAccept: false });
    await renderWithRouter(
      form({
        getOutcome: () => Promise.resolve(outcome({ status: "failed" })),
      }),
    );
    await user.upload(dropInput(), gpx());
    await screen.findByText(PARSE_FAILURE_MESSAGE, ON_SCREEN);

    await user.upload(dropInput(), new File(["x"], "run.csv"));

    expect(
      screen.getByText(
        "That's not a GPX, TCX or FIT file. Export the run in one of those formats.",
        ON_SCREEN,
      ),
    ).toBeVisible();
    expect(screen.queryByText(PARSE_FAILURE_MESSAGE)).toBeNull();
  });
});

describe("A1: sending and reading", () => {
  it("sends the file under a fresh key, and breathes its name while it goes", async () => {
    const user = setupUser();
    const pending = Promise.withResolvers<FileUpload>();
    const upload = vi.fn<Upload>(() => pending.promise);
    await renderWithRouter(form({ upload }));

    await user.upload(dropInput(), gpx("morning.gpx"));

    expect(well()).toHaveAttribute("data-state", "uploading");
    expect(within(well()).getByText("Reading morning.gpx")).toBeVisible();
    expectBusy(dropInput());
    const sent = upload.mock.calls[0]?.[0].data;
    expect(sent?.get("file")).toEqual(
      expect.objectContaining({ name: "morning.gpx" }),
    );
    expect(sent?.get("idempotencyKey")).toMatch(ULID);

    // A second file mid-send is not a second upload.
    await user.upload(dropInput(), gpx("other.gpx"));
    expect(upload).toHaveBeenCalledTimes(1);
    pending.resolve({ isStarted: true, importId: "01IMPORT" });
  });

  it("keeps breathing while the file is read, and never navigates", async () => {
    const user = setupUser();
    const getOutcome = vi.fn<GetOutcome>(() => Promise.resolve(outcome()));
    const { router } = await renderWithRouter(form({ getOutcome }));

    await user.upload(dropInput(), gpx());

    await waitFor(() => {
      expect(getOutcome).toHaveBeenCalledWith({
        data: { importId: "01IMPORT" },
      });
    });
    expect(well()).toHaveAttribute("data-state", "uploading");
    expect(within(well()).getByText("Reading run.gpx")).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
  });

  it("waits on an import it cannot see yet, as an answer rather than an error (PR#288-2)", async () => {
    // `getImportOutcome` answers `undefined` for a row this runner cannot
    // see yet. TanStack Query refuses `undefined` as data and logs it, so
    // the poll has to carry that answer as something else.
    const logged = vi.spyOn(console, "error");
    try {
      const getOutcome = vi.fn<GetOutcome>(() => Promise.resolve(undefined));
      const user = setupUser();
      await renderWithRouter(form({ getOutcome }));
      await user.upload(dropInput(), gpx());
      await firstPoll(getOutcome);

      await elapse(5000);

      expect(getOutcome.mock.calls.length).toBeGreaterThan(1);
      expect(well()).toHaveAttribute("data-state", "uploading");
      expect(within(well()).getByText("Reading run.gpx")).toBeVisible();
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it("puts a dropped connection on the form's band, and resends the same upload", async () => {
    const user = setupUser();
    const upload = vi
      .fn<Upload>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ isStarted: true, importId: "01IMPORT" });
    await renderWithRouter(form({ upload, getOutcome: neverAnswers }));

    await user.upload(dropInput(), gpx());

    expect(await screen.findByText("Nothing saved")).toBeVisible();
    expect(screen.getByText("Your connection dropped.")).toBeVisible();
    // The well returns to rest: the fix is not another file.
    expect(well()).toHaveAttribute("data-state", "empty");

    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(upload).toHaveBeenCalledTimes(2);
    });
    const [first, second] = upload.mock.calls.map((call) => call[0].data);
    expect(second?.get("idempotencyKey")).toBe(first?.get("idempotencyKey"));
    expect(second?.get("file")).toBe(first?.get("file"));
    expect(screen.queryByText("Nothing saved")).toBeNull();
  });

  it("calls a slow read slow after twenty seconds, and tries again under the same key", async () => {
    const user = setupUser();
    const upload = vi.fn<Upload>(() =>
      Promise.resolve({ isStarted: true, importId: "01IMPORT" }),
    );
    const getOutcome = vi.fn<GetOutcome>(() => Promise.resolve(outcome()));
    await renderWithRouter(form({ upload, getOutcome }));

    await user.upload(dropInput(), gpx());
    await waitFor(() => {
      expect(well()).toHaveAttribute("data-state", "uploading");
    });
    await firstPoll(getOutcome);
    await elapse(19_000);
    expect(
      screen.queryByText("Our end is slow. Your file is fine."),
    ).toBeNull();

    await elapse(1000);

    expect(
      screen.getByText("Our end is slow. Your file is fine."),
    ).toBeVisible();
    expect(screen.getByText("Nothing saved")).toBeVisible();
    // The well stops claiming to read: the band says what is true.
    expect(well()).toHaveAttribute("data-state", "empty");

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(upload).toHaveBeenCalledTimes(2);
    });
    const [first, second] = upload.mock.calls.map((call) => call[0].data);
    expect(second?.get("file")).toBe(first?.get("file"));
    // The same key: the first import is still in the queue, and a new key
    // would parse the file twice and call the runner's own retry "Already
    // logged".
    expect(second?.get("idempotencyKey")).toBe(first?.get("idempotencyKey"));
  });

  it("never calls an idle form slow", async () => {
    // The stall clock is the read's, not the page's: a runner who opens
    // A1 and wanders off has sent nothing that could be slow.
    await renderWithRouter(form({}));

    await elapse(25_000);

    expect(
      screen.queryByText("Our end is slow. Your file is fine."),
    ).toBeNull();
    expect(well()).toHaveAttribute("data-state", "empty");
  });

  it("leaves no timer behind once it is gone, mid-read", async () => {
    // Two timers outlived the form. The stall timer was left to fire,
    // and react-query's default scheduled a five-minute collection of a
    // cache that only this form's own client could ever reach. Both fired
    // into a torn-down window in this project (test/dom-setup.ts).
    //
    // That drain only sees real timers, and this file's are fake, so every
    // test here ends with the same count taken in fake time (`afterEach`).
    // This one is the case it exists for, taken mid-read: the watch is what
    // starts the stall timer and the query whose last observer leaving
    // would schedule the collection, so the first poll is the moment both
    // can exist. Before it there is nothing to leak.
    const getOutcome = vi.fn<GetOutcome>(() => Promise.resolve(outcome()));
    await renderWithRouter(form({ getOutcome }));
    fireEvent.change(dropInput(), { target: { files: [gpx()] } });
    await firstPoll(getOutcome);
    await elapse(0);
    // The stall timer, at least: the count below is not zero by default.
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    cleanup();
    // Whatever unmounting itself queued for now — react-query batches its
    // notifications on a zero-delay timer — runs; a timer set for later
    // does not, and is what this counts.
    await elapse(0);

    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives a retried import twenty seconds of its own before calling it slow again", async () => {
    // The retry comes back to the same import (same key), so the stall has
    // to be reset by the send, not by a new import id.
    const user = setupUser();
    const upload = vi.fn<Upload>(() =>
      Promise.resolve({ isStarted: true, importId: "01IMPORT" }),
    );
    const getOutcome = vi.fn<GetOutcome>(neverAnswers);
    await renderWithRouter(form({ upload, getOutcome }));
    await user.upload(dropInput(), gpx());
    await firstPoll(getOutcome);
    await elapse(20_000);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    // The resend lands, and the import is watched again, before time moves.
    // Waiting for "uploading" alone was not that: the well says so while
    // the file is still being sent, before the new watch has a stall timer
    // at all, and twenty seconds advanced from there never reached it.
    await elapse(0);

    expect(upload).toHaveBeenCalledTimes(2);
    expect(well()).toHaveAttribute("data-state", "uploading");
    expect(
      screen.queryByText("Our end is slow. Your file is fine."),
    ).toBeNull();

    await elapse(20_000);
    expect(
      screen.getByText("Our end is slow. Your file is fine."),
    ).toBeVisible();
  });

  it("counts failed polls against the budget, so a dead endpoint is not asked forever", async () => {
    const getOutcome = vi
      .fn<GetOutcome>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    const user = setupUser();
    await renderWithRouter(form({ getOutcome }));
    await user.upload(dropInput(), gpx());
    await firstPoll(getOutcome);

    await elapse(60 * 60 * 1000);
    const asked = getOutcome.mock.calls.length;
    await elapse(60 * 60 * 1000);

    // More than the first poll: it kept asking, then the budget stopped it.
    expect(asked).toBeGreaterThan(1);
    expect(getOutcome.mock.calls).toHaveLength(asked);
  });

  it("keeps asking after a poll that failed, and lands the card when the answer comes", async () => {
    // A first poll that errors leaves no answer at all, which used to read
    // as settled and stop the polling for good.
    const getOutcome = vi
      .fn<GetOutcome>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(outcome({ status: "done", run: runSummary() }));
    const user = setupUser();
    await renderWithRouter(form({ getOutcome }));
    await user.upload(dropInput(), gpx());
    await firstPoll(getOutcome);

    await elapse(15_000);

    expect(screen.getByText("Loaded · run.gpx")).toBeVisible();
    expect(getOutcome.mock.calls.length).toBeGreaterThanOrEqual(5);
  });

  it("clears a failed send's band as soon as the next file starts", async () => {
    const user = setupUser();
    const pending = Promise.withResolvers<FileUpload>();
    const upload = vi
      .fn<Upload>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockReturnValueOnce(pending.promise);
    await renderWithRouter(form({ upload }));
    await user.upload(dropInput(), gpx());
    await screen.findByText("Nothing saved");

    await user.upload(dropInput(), gpx("next.gpx"));

    expect(within(well()).getByText("Reading next.gpx")).toBeVisible();
    expect(screen.queryByText("Nothing saved")).toBeNull();
    pending.resolve({ isStarted: true, importId: "01IMPORT" });
  });

  it("leaves a failed read behind the moment another file is sent", async () => {
    const user = setupUser();
    const pending = Promise.withResolvers<FileUpload>();
    const upload = vi
      .fn<Upload>()
      .mockResolvedValueOnce({ isStarted: true, importId: "01IMPORT" })
      .mockReturnValueOnce(pending.promise);
    await renderWithRouter(
      form({
        upload,
        getOutcome: () => Promise.resolve(outcome({ status: "failed" })),
      }),
    );
    await user.upload(dropInput(), gpx());
    await screen.findByText(PARSE_FAILURE_MESSAGE, ON_SCREEN);

    await user.upload(dropInput(), gpx("better.gpx"));

    expect(within(well()).getByText("Reading better.gpx")).toBeVisible();
    expect(screen.queryByText(PARSE_FAILURE_MESSAGE)).toBeNull();
    pending.resolve({ isStarted: true, importId: "02IMPORT" });
  });

  it("never shows a new import the last one's answer", async () => {
    // Two imports, one client: the form's cache outlives the first watch,
    // so what keeps the second from being served the first one's settled
    // answer is that each import is its own entry. The check is made once
    // the second import is being asked about — before that the well is
    // still sending, and shows the right file whatever the cache holds.
    const user = setupUser();
    const upload = vi
      .fn<Upload>()
      .mockResolvedValueOnce({ isStarted: true, importId: "01IMPORT" })
      .mockResolvedValueOnce({ isStarted: true, importId: "02IMPORT" });
    const answers = parsed();
    const getOutcome = vi.fn<GetOutcome>(({ data }) =>
      data.importId === "01IMPORT" ? answers() : neverAnswers(),
    );
    await renderWithRouter(form({ upload, getOutcome }));
    await user.upload(dropInput(), gpx());
    await screen.findByText("Loaded · run.gpx");
    await user.click(screen.getByRole("button", { name: "Replace" }));

    await user.upload(dropInput(), gpx("second.gpx"));
    await waitFor(() => {
      expect(getOutcome).toHaveBeenCalledWith({
        data: { importId: "02IMPORT" },
      });
    });
    await elapse(0);

    expect(within(well()).getByText("Reading second.gpx")).toBeVisible();
    expect(document.querySelector("[data-slot='parsed-card']")).toBeNull();
  });

  it("keeps reading while the row says so, even once it names its run", async () => {
    const user = setupUser();
    const getOutcome = vi.fn<GetOutcome>(() =>
      Promise.resolve(outcome({ status: "pending", run: runSummary() })),
    );
    await renderWithRouter(form({ getOutcome }));

    await user.upload(dropInput(), gpx());
    await firstPoll(getOutcome);
    // A whole poll: the first answer rendered, however it renders, and
    // the next one asked for.
    await elapse(pollMs());

    expect(getOutcome.mock.calls.length).toBeGreaterThan(1);
    expect(well()).toHaveAttribute("data-state", "uploading");
    expect(document.querySelector("[data-slot='parsed-card']")).toBeNull();
  });
});

describe("A1: a file that would not parse", () => {
  it("says the file had no run in it, under the well that names it", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(
            outcome({ status: "failed", failureReason: NO_TRACK_MESSAGE }),
          ),
      }),
    );

    await user.upload(dropInput(), gpx("MORNING_RUN.GPX"));

    expect(
      await screen.findByText(
        "We couldn't find a run in this file. Export it again, or enter the run by hand.",
        ON_SCREEN,
      ),
    ).toBeVisible();
    expect(well()).toHaveAttribute("data-state", "error");
    expectHeardOnce(
      "We couldn't find a run in this file. Export it again, or enter the run by hand.",
    );
    // After the well it is about, not above the step (#1639 A11).
    expect(
      well().compareDocumentPosition(screen.getByRole("status")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("says it could not read one with no reason recorded", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () => Promise.resolve(outcome({ status: "failed" })),
      }),
    );

    await user.upload(dropInput(), gpx());

    expect(
      await screen.findByText(PARSE_FAILURE_MESSAGE, ON_SCREEN),
    ).toBeVisible();
  });

  it("takes another file straight from the marked well", async () => {
    const user = setupUser();
    const upload = vi.fn<Upload>(() =>
      Promise.resolve({ isStarted: true, importId: "01IMPORT" }),
    );
    await renderWithRouter(
      form({
        upload,
        getOutcome: () => Promise.resolve(outcome({ status: "failed" })),
      }),
    );
    await user.upload(dropInput(), gpx());
    await screen.findByText(PARSE_FAILURE_MESSAGE, ON_SCREEN);

    await user.upload(dropInput(), gpx("better.gpx"));

    await waitFor(() => {
      expect(upload).toHaveBeenCalledTimes(2);
    });
  });
});

/**
 * Import from Garmin's hand-off to A1's own watch (plan 160; G3): the
 * picker's own states are `garmin-import.dom.test.tsx`'s.
 */
function garmin(
  importActivity: GarminImportActions["importActivity"] = () =>
    Promise.resolve({ status: "started", importId: "01GARMIN" }),
): GarminImportActions {
  return {
    picker: () =>
      Promise.resolve({
        status: "ready",
        rows: [
          {
            activityId: "101",
            startedAt: SAT_MORNING,
            day: "Sat Aug 29",
            distanceM: 9978,
            durationS: 3098,
            runId: undefined,
          },
        ],
      }),
    importActivity,
  };
}

async function tapImport(user: ReturnType<typeof setupUser>): Promise<void> {
  await user.click(await screen.findByRole("button", { name: "Import" }));
}

describe("A1: a run imported from Garmin is watched like an upload", () => {
  it("leaves a refused file's sentence behind it", async () => {
    const user = setupUser({ applyAccept: false });
    await renderWithRouter(form({ garmin: garmin(), getOutcome: parsed() }));
    await user.upload(dropInput(), new File([], "run.gpx"));
    expect(
      screen.getByText("That file is empty. Export the run again.", ON_SCREEN),
    ).toBeVisible();

    await tapImport(user);
    await screen.findByText("Loaded · From Garmin");
    await user.click(screen.getByRole("button", { name: "Replace" }));

    expect(
      screen.queryByText("That file is empty. Export the run again."),
    ).toBeNull();
    expect(well()).toHaveAttribute("data-state", "empty");
  });

  it("leaves a failed send's band behind it", async () => {
    const user = setupUser();
    const upload = vi
      .fn<Upload>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await renderWithRouter(
      form({ upload, garmin: garmin(), getOutcome: parsed() }),
    );
    await user.upload(dropInput(), gpx());
    expect(await screen.findByText("Your connection dropped.")).toBeVisible();

    await tapImport(user);
    await screen.findByText("Loaded · From Garmin");
    await user.click(screen.getByRole("button", { name: "Replace" }));

    expect(screen.queryByText("Your connection dropped.")).toBeNull();
  });

  it("calls a slow read slow, and tries the same tap again under its key", async () => {
    const user = setupUser();
    const importActivity = vi.fn<GarminImportActions["importActivity"]>(() =>
      Promise.resolve({ status: "started", importId: "01GARMIN" }),
    );
    const getOutcome = vi.fn<GetOutcome>(() => Promise.resolve(outcome()));
    await renderWithRouter(
      form({ garmin: garmin(importActivity), getOutcome }),
    );

    await tapImport(user);
    await firstPoll(getOutcome);
    await elapse(20_000);
    expect(
      screen.getByText("Our end is slow. Your file is fine."),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(importActivity).toHaveBeenCalledTimes(2);
    });
    const [first, second] = importActivity.mock.calls.map(
      (call) => call[0].data,
    );
    expect(second).toEqual(first);
    // The same import comes back, and gets twenty seconds of its own.
    await waitFor(() => {
      expect(
        screen.queryByText("Our end is slow. Your file is fine."),
      ).toBeNull();
    });
  });
});

describe("A1: Garmin's credit on the card (G1)", () => {
  it("credits Garmin first under the run's title, and nothing for a file", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({ getOutcome: parsed({ deviceName: "Garmin" }) }),
    );
    await user.upload(dropInput(), gpx("morning.gpx"));
    await screen.findByText("Loaded · morning.gpx");

    const credit = parsedCard().querySelector(
      "[data-part='garmin-attribution']",
    );
    expect(credit).toHaveTextContent(/^Garmin$/u);
    expect(credit).toHaveClass("text-small", "text-quiet");
    // The line straight after the headline.
    expect(credit?.previousElementSibling).toHaveTextContent("6.2 mi · 51:38");
  });
});

describe("A1: the parsed card", () => {
  it("lands in place: the file, the run, and its conditions", async () => {
    const user = setupUser();
    const { router } = await renderWithRouter(form({ getOutcome: parsed() }));

    await user.upload(dropInput(), gpx("morning.gpx"));

    const strip = await screen.findByText("Loaded · morning.gpx");
    const card = parsedCard();
    expect(card).toContainElement(strip);
    expect(card).toHaveAttribute("data-state", "parsed");
    expect(within(card).getByText("6.2 mi · 51:38")).toBeVisible();
    expect(card.querySelector("[data-part='garmin-attribution']")).toBeNull();
    expect(within(card).getByText("8:20 /mi")).toBeVisible();
    expect(within(card).getByText("Sat Aug 29")).toBeVisible();
    // R59·321: the time, then a drawn Change, and the name is those words.
    const timeButton = within(card).getByRole("button", {
      name: "6:04 AM Change",
    });
    expect(timeButton).not.toHaveAttribute("aria-label");
    expect(within(timeButton).getByText("6:04 AM")).toHaveClass("text-mono-sm");
    expect(within(timeButton).getByText("Change")).toHaveClass(
      "text-small",
      "font-semibold",
      "underline",
    );
    // D1-08: a full target whose box is pulled back to the facts line.
    expect(
      within(card).getByRole("button", { name: "6:04 AM Change" }),
    ).toHaveClass("target", "-my-3.5");
    expect(document.querySelector("[data-part='drop-zone']")).toBeNull();

    // The conditions block, read-only, with the correction's note.
    const conditions = document.querySelector("[data-slot='conditions']");
    expect(conditions).toHaveTextContent("Conditions · auto-attached");
    expect(conditions).toHaveTextContent("41°F");
    expect(conditions).toHaveTextContent(
      "Never typed by hand. Wrong time? Press Change beside the start time and we’ll get the weather for it.",
    );
    expect(conditions?.querySelector("input")).toBeNull();

    const next = screen.getByRole("link", {
      name: "What did you wear?",
    });
    expect(next).toHaveAttribute("href", `/feed/attach/${RUN_ID}`);
    expect(router.state.location.pathname).toBe("/");
  });

  it("breathes in the conditions' place while the weather is asked for, then shows it", async () => {
    const user = setupUser();
    const getOutcome = vi
      .fn<GetOutcome>()
      .mockResolvedValueOnce(
        outcome({
          status: "done",
          run: runSummary({ weatherStatus: "pending", conditions: undefined }),
        }),
      )
      .mockResolvedValue(outcome({ status: "done", run: runSummary() }));
    await renderWithRouter(form({ getOutcome }));

    await user.upload(dropInput(), gpx());

    expect(await screen.findByText("Fetching weather")).toBeVisible();
    expect(screen.queryByText("Conditions · auto-attached")).toBeNull();

    // The next poll brings the weather.
    await elapse(pollMs());

    expect(screen.getByText("Conditions · auto-attached")).toBeVisible();
  });

  it("says so when the weather never came, and offers nothing to type", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: parsed({
          weatherStatus: "failed",
          conditions: undefined,
          canSetConditions: true,
        }),
      }),
    );

    await user.upload(dropInput(), gpx());

    expect(await screen.findByText("No conditions")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Set/u })).toBeNull();
  });

  it("goes back to the drop zone on REPLACE — the only way back", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));
    await user.upload(dropInput(), gpx());
    await screen.findByText("Loaded · run.gpx");

    await user.click(screen.getByRole("button", { name: "Replace" }));

    expect(well()).toHaveAttribute("data-state", "empty");
    expect(document.querySelector("[data-slot='parsed-card']")).toBeNull();
  });

  it("opens the START TIME row in the time's place, with the hint and focus on the field", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));
    await user.upload(dropInput(), gpx());

    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );

    // The row replaces the time on the stats line; the date stays.
    const card = parsedCard();
    expect(within(card).queryByRole("button", { name: /Change$/u })).toBeNull();
    expect(within(card).getByText("Sat Aug 29")).toBeVisible();
    expect(within(card).getByText("8:20 /mi").closest("p")).toHaveTextContent(
      /^8:20 \/mi8 minutes 20 seconds per mile\|Sat Aug 29$/u,
    );
    const field = within(card).getByLabelText("Start time");
    // The run's own clock: 6:04 in Chicago, not 11:04 UTC.
    expect(field).toHaveValue("06:04");
    expect(field).toHaveFocus();
    expect(
      within(card).getByText(
        "The start time is 6:04 AM. Change it if your watch's clock was off.",
      ),
    ).toBeVisible();
    // The hint is heard with the field, not only seen under it.
    expect(field).toHaveAttribute("aria-describedby", "time-hint");
    expect(field).toHaveAccessibleDescription(
      "The start time is 6:04 AM. Change it if your watch's clock was off.",
    );
    expect(
      within(card).getByRole("button", { name: "Get weather" }),
    ).toBeVisible();
    // Round 71 · 418: Change is gone while the row is open, so the note
    // speaks to the row instead of pointing at it.
    expect(
      within(
        document.querySelector<HTMLElement>("[data-slot='conditions']") ?? card,
      ).getByText(
        "Never typed by hand. Set the start and we’ll get the weather for it.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Wrong time\?/u)).toBeNull();
  });

  it("moves the start on the run's own clock, and says CHANGED when the weather comes", async () => {
    const user = setupUser();
    const retime = vi.fn<Retime>(() => Promise.resolve("moved"));
    const getOutcome = vi.fn<GetOutcome>(parsed());
    await renderWithRouter(form({ getOutcome, retime }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );
    const asked = getOutcome.mock.calls.length;

    const field = screen.getByLabelText("Start time");
    await user.clear(field);
    await user.type(field, "07:34");
    await user.click(screen.getByRole("button", { name: "Get weather" }));

    await waitFor(() => {
      expect(retime).toHaveBeenCalledWith({
        data: {
          runId: RUN_ID,
          startedAt: SAT_MORNING + 90 * 60,
          shownStartedAt: SAT_MORNING,
        },
      });
    });
    // R61·332: "Changed" takes the verb's slot, with no " ·" and no
    // second word beside it.
    const changed = await screen.findByRole("button", {
      name: "7:34 AM Changed",
    });
    expect(changed).toHaveTextContent(/^7:34 AMChanged$/u);
    expect(changed.lastElementChild).toHaveClass(
      "text-small",
      "font-semibold",
      "underline",
    );
    expect(screen.queryByLabelText("Start time")).toBeNull();
    // The row closed, so the note is #1128's line again (Round 71 · 418).
    expect(
      document.querySelector("[data-slot='conditions']"),
    ).toHaveTextContent(
      "Never typed by hand. Wrong time? Press Change beside the start time and we’ll get the weather for it.",
    );
    expect(told()).toHaveTextContent("Start time changed to 7:34 AM.");
    // The run is asked for again, so the block fills in for the new hour.
    expect(getOutcome.mock.calls.length).toBeGreaterThan(asked);
  });

  it("says what it is getting, and what it was, while the weather is fetched", async () => {
    const user = setupUser();
    const pending = Promise.withResolvers<"moved">();
    const retime = vi.fn<Retime>(() => pending.promise);
    await renderWithRouter(form({ getOutcome: parsed(), retime }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );
    const field = screen.getByLabelText("Start time");
    await user.clear(field);
    await user.type(field, "06:34");
    await user.click(screen.getByRole("button", { name: "Get weather" }));

    const block = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        "[data-slot='conditions'][data-state='fetching']",
      );
      if (found === null) throw new Error("not fetching yet");
      return found;
    });
    expect(block).toHaveTextContent("Weather for 6:34 AM");
    expect(block).toHaveTextContent("[Getting it]");
    // Drawn for the eye, said in words (round 52 #158).
    const was = within(block).getByText("41°F damp · feels 36°");
    expect(was).toHaveAttribute("aria-hidden", "true");
    expect(was.nextElementSibling).toHaveClass("sr-only");
    expect(was.nextElementSibling).toHaveTextContent(
      "41 degrees Fahrenheit, damp, feels like 36 degrees",
    );
    // Drawn with its dot, said with a comma (#1639's glyph check).
    expect(drawnText(was.parentElement)).toBe(
      "Was 41°F damp · feels 36° · at 6:04 AM",
    );
    expect(saidText(was.parentElement)).toBe(
      "Was 41 degrees Fahrenheit, damp, feels like 36 degrees, at 6:04 AM",
    );
    // WAS is still the provider's reading, so it keeps its credit (D-144).
    expect(queryWeatherCredit(block)).not.toBeNull();
    // R55·233: the block is in the column at every width, never a rail,
    // between the card and the action as on a phone.
    expect(block.closest("[data-part='rail']")).toBeNull();
    const card = document.querySelector("[data-slot='parsed-card']");
    expect(card?.parentElement?.className).toBe("flex flex-col gap-3");
    expect(card?.className).not.toMatch(/desk:/u);
    expect(card?.nextElementSibling?.contains(block)).toBe(true);
    expectBusy(screen.getByRole("button", { name: "Getting" }));

    pending.resolve("moved");
    await waitFor(() => {
      expect(document.querySelector("[data-state='fetching']")).toBeNull();
    });
  });

  it("says STILL the old time, and offers the same time again, when there is no weather for the new one", async () => {
    const user = setupUser();
    const retime = vi
      .fn<Retime>()
      .mockResolvedValueOnce("no-weather")
      .mockResolvedValueOnce("moved");
    await renderWithRouter(form({ getOutcome: parsed(), retime }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );
    const field = screen.getByLabelText("Start time");
    await user.clear(field);
    await user.type(field, "07:34");
    await user.click(screen.getByRole("button", { name: "Get weather" }));

    const band = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        "[data-part='failure-band']",
      );
      if (found === null) throw new Error("no band yet");
      return found;
    });
    // Under the block, in the box that keeps the action two gaps away.
    expect(band.parentElement).toHaveClass("flex", "flex-col");
    expect(band.parentElement?.className).not.toMatch(/desk:/u);
    expect(band).toHaveTextContent("Still 6:04 AM");
    expect(band).toHaveTextContent(
      "Couldn't get weather for 7:34 AM. Try again?",
    );
    expect(told()).toHaveTextContent(
      "Still 6:04 AM. Couldn't get weather for 7:34 AM. Try again?",
    );
    // The time did not move: the server put it back.
    expect(screen.getByLabelText("Start time")).toBeVisible();

    await user.click(within(band).getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(retime).toHaveBeenCalledTimes(2);
    });
    const sent = retime.mock.calls.map((call) => call[0].data.startedAt);
    expect(sent).toStrictEqual([SAT_MORNING + 90 * 60, SAT_MORNING + 90 * 60]);
    await waitFor(() => {
      expect(document.querySelector("[data-part='failure-band']")).toBeNull();
    });
  });

  it("asks for a time when the field is emptied, in the schema's words", async () => {
    const user = setupUser();
    const retime = vi.fn<Retime>(() => Promise.resolve("moved"));
    await renderWithRouter(form({ getOutcome: parsed(), retime }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );

    await user.clear(screen.getByLabelText("Start time"));
    await user.click(screen.getByRole("button", { name: "Get weather" }));

    expect(
      await screen.findByText("Pick the time the run started."),
    ).toBeVisible();
    expect(screen.getByLabelText("Start time")).toHaveAccessibleDescription(
      "Pick the time the run started.",
    );
    expect(screen.getByLabelText("Start time")).toHaveAttribute(
      "aria-describedby",
      "time-message",
    );
    // The field the message is about is the one marked failing.
    expect(screen.getByLabelText("Start time")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(retime).not.toHaveBeenCalled();
  });

  it("holds a second correction to the start the first moved to (#1832)", async () => {
    const user = setupUser();
    const retime = vi.fn<Retime>(() => Promise.resolve("moved"));
    await renderWithRouter(form({ getOutcome: parsed(), retime }));
    await user.upload(dropInput(), gpx());
    for (const [opens, time] of [
      ["6:04 AM Change", "07:34"],
      ["7:34 AM Changed", "08:04"],
    ] as const) {
      await user.click(await screen.findByRole("button", { name: opens }));
      const field = screen.getByLabelText("Start time");
      await user.clear(field);
      await user.type(field, time);
      await user.click(screen.getByRole("button", { name: "Get weather" }));
    }

    await screen.findByRole("button", { name: "8:04 AM Changed" });
    const held = retime.mock.calls.map((call) => call[0].data.shownStartedAt);
    expect(held).toStrictEqual([SAT_MORNING, SAT_MORNING + 90 * 60]);
  });

  it("reads the run again when a correction is refused, and holds the next to what it reads", async () => {
    // Corrected in another tab: the card's start is behind the run's.
    const user = setupUser();
    const since = SAT_MORNING + 30 * 60;
    const retime = vi
      .fn<Retime>()
      .mockResolvedValueOnce("moved")
      .mockResolvedValueOnce("refused")
      .mockResolvedValue("moved");
    const getOutcome = vi.fn<GetOutcome>(parsed());
    await renderWithRouter(form({ getOutcome, retime }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );
    await user.click(screen.getByRole("button", { name: "Get weather" }));
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Changed" }),
    );
    getOutcome.mockImplementation(parsed({ startedAt: since }));
    await user.click(screen.getByRole("button", { name: "Get weather" }));
    await screen.findByText("Nothing saved");
    await screen.findByText(/The start time is 6:34 AM/u);

    await user.click(screen.getByRole("button", { name: "Get weather" }));

    await waitFor(() => {
      expect(retime).toHaveBeenCalledTimes(3);
    });
    expect(retime.mock.calls[2]?.[0].data.shownStartedAt).toBe(since);
  });

  it("treats a refused correction as a failure: nothing changed", async () => {
    const user = setupUser();
    const retime = vi.fn<Retime>(() => Promise.resolve("refused"));
    await renderWithRouter(form({ getOutcome: parsed(), retime }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );

    await user.click(screen.getByRole("button", { name: "Get weather" }));

    expect(await screen.findByText("Nothing saved")).toBeVisible();
    expect(screen.getByLabelText("Start time")).toBeVisible();
  });

  it("says nothing to the step's region when it mounts, so the parse sentence stands", async () => {
    // In the browser the card can mount after the step has said "Parsed
    // …" (e2e transcript, R-130): a mount that passed its form's empty
    // status on would wipe that sentence and leave the region silent.
    const say = vi.fn<(sentence: string) => void>();
    await renderWithRouter(
      <ParsedCard
        filename="run.gpx"
        run={runSummary()}
        units={{ temp: "f", distance: "mi" }}
        retime={() => Promise.resolve("moved")}
        region={{ told: "Loaded run.gpx. Weather found.", say }}
        onRetimed={vi.fn()}
        onReplace={vi.fn()}
      />,
    );
    await screen.findByText("Loaded · run.gpx");

    expect(say).not.toHaveBeenCalled();
  });

  it("clears a failed correction from the step's region once the runner edits the time (R-179)", async () => {
    // The card says its sentences through the step's one region (#1123),
    // so the region follows the form's status both ways: a failure that
    // the form clears on the first input must not stay behind as stale.
    const user = setupUser();
    const retime = vi.fn<Retime>(() => Promise.resolve("refused"));
    await renderWithRouter(form({ getOutcome: parsed(), retime }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );
    await user.click(screen.getByRole("button", { name: "Get weather" }));
    await screen.findByText("Nothing saved");
    await waitFor(() => {
      expect(told()).not.toHaveTextContent(/^$/u);
    });
    expect(told()).not.toHaveTextContent(/^Loaded /u);

    await user.type(screen.getByLabelText("Start time"), "7");

    await waitFor(() => {
      expect(told()).toHaveTextContent(/^$/u);
    });
  });

  it("keeps the page where it is when the time is sent", async () => {
    const user = setupUser();
    const submitted: SubmitEvent[] = [];
    const onSubmit = (event: SubmitEvent) => {
      submitted.push(event);
    };
    document.addEventListener("submit", onSubmit);
    try {
      await renderWithRouter(form({ getOutcome: parsed() }));
      await user.upload(dropInput(), gpx());
      await user.click(
        await screen.findByRole("button", {
          name: "6:04 AM Change",
        }),
      );

      await user.click(screen.getByRole("button", { name: "Get weather" }));

      expect(
        await screen.findByText("Start time changed to 6:04 AM."),
      ).toBeInTheDocument();
      expect(submitted.map((event) => event.defaultPrevented)).toEqual([true]);
    } finally {
      document.removeEventListener("submit", onSubmit);
    }
  });

  it("holds the primary action in brackets while the weather is fetched, then goes", async () => {
    const user = setupUser();
    const pending = Promise.withResolvers<"moved">();
    const retime = vi.fn<Retime>(() => pending.promise);
    const { router } = await renderWithRouter(
      form({ getOutcome: parsed(), retime }),
    );
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );
    await user.click(screen.getByRole("button", { name: "Get weather" }));
    await waitFor(() => {
      expectBusy(screen.getByRole("button", { name: "Getting" }));
    });

    const next = screen.getByRole("button", {
      name: "What did you wear?",
    });
    await user.click(next);

    // Waiting, not gone, and never disabled.
    expect(router.state.location.pathname).toBe("/");
    expect(next).toHaveTextContent("[What did you wear?]");
    expect(next).not.toHaveAttribute("aria-disabled");
    // The shared pink caps, so 167.2's width reaches it (#621).
    expect(next).toHaveClass("target", ...ACTION_PRIMARY.split(" "));
    expect(next.className).not.toMatch(/desk:/u);

    pending.resolve("moved");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/feed/attach/${RUN_ID}`);
    });
  });

  it("goes straight away, as a plain link, when nothing is being fetched", async () => {
    const user = setupUser();
    const { router } = await renderWithRouter(form({ getOutcome: parsed() }));
    await user.upload(dropInput(), gpx());
    const next = await screen.findByRole("link", {
      name: "What did you wear?",
    });
    // The log verb's pink, as a 44px target: the shared primary, which
    // hugs from 720 and not only from 1040 (#621).
    expect(next).toHaveClass(
      "target",
      "no-underline",
      ...ACTION_PRIMARY.split(" "),
    );
    expect(next.className).not.toMatch(/desk:/u);

    await user.click(next);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/feed/attach/${RUN_ID}`);
    });
  });

  it("says there was no weather before, when the run had none", async () => {
    const user = setupUser();
    const pending = Promise.withResolvers<"moved">();
    await renderWithRouter(
      form({
        getOutcome: parsed({ weatherStatus: "failed", conditions: undefined }),
        retime: () => pending.promise,
      }),
    );
    await user.upload(dropInput(), gpx());
    await user.click(await screen.findByRole("button", { name: /Change$/u }));
    await user.click(screen.getByRole("button", { name: "Get weather" }));

    const block = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        "[data-state='fetching']",
      );
      if (found === null) throw new Error("not fetching yet");
      return found;
    });
    const was = within(block).getByText("no weather", { ignore: ".sr-only" });
    expect(was).toHaveAttribute("aria-hidden", "true");
    // Drawn and said in the same words: there is no measure to read out.
    expect(drawnText(was.parentElement)).toMatch(/^Was no weather · at /u);
    expect(saidText(was.parentElement)).toMatch(/^Was no weather, at /u);
    // Nothing of the provider's on show, so nothing to credit.
    expect(queryWeatherCredit(block)).toBeNull();
    pending.resolve("moved");
  });

  it("announces only the answer, never a sentence of its own first", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );
    const status = told();
    const said: string[] = [];
    const observer = new MutationObserver(() => {
      said.push(status.textContent);
    });
    observer.observe(status, {
      childList: true,
      characterData: true,
      subtree: true,
    });

    await user.click(screen.getByRole("button", { name: "Get weather" }));
    await screen.findByText("Start time changed to 6:04 AM.");
    observer.disconnect();

    expect(said.filter((text) => text !== "")).toStrictEqual([
      "Start time changed to 6:04 AM.",
    ]);
  });

  it("reads a run with no conditions on the run's clock, as every screen does", async () => {
    // A treadmill, no GPS, or weather that never came: no zone of its own,
    // so the runner's home zone (P2a-02). 11:04 UTC is 4:04 in the morning
    // in Los Angeles. The device's zone is not asked: the list and run
    // detail cannot ask it, and the four screens must say one time.
    const resolved = new Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...resolved,
      timeZone: "Asia/Tokyo",
    });
    const user = setupUser();
    const retime = vi.fn<Retime>(() => Promise.resolve("moved"));
    await renderWithRouter(
      form({
        getOutcome: parsed({
          weatherStatus: "failed",
          conditions: undefined,
          clockZone: "America/Los_Angeles",
        }),
        retime,
      }),
    );
    await user.upload(dropInput(), gpx());

    const time = await screen.findByRole("button", {
      name: "4:04 AM Change",
    });
    expect(time).toHaveTextContent(/^4:04 AMChange$/u);
    await user.click(time);
    const field = screen.getByLabelText("Start time");
    expect(field).toHaveValue("04:04");
    await user.clear(field);
    await user.type(field, "05:04");
    await user.click(screen.getByRole("button", { name: "Get weather" }));

    await waitFor(() => {
      expect(retime).toHaveBeenCalledWith({
        data: {
          runId: RUN_ID,
          startedAt: SAT_MORNING + 3600,
          shownStartedAt: SAT_MORNING,
        },
      });
    });
  });

  it("sends the same start when the correction is tried again", async () => {
    // A response lost on the way back: the retry must not move the run a
    // second time, which a relative shift did.
    const user = setupUser();
    const retime = vi
      .fn<Retime>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue("moved");
    await renderWithRouter(form({ getOutcome: parsed(), retime }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );
    const field = screen.getByLabelText("Start time");
    await user.clear(field);
    await user.type(field, "07:34");
    await user.click(screen.getByRole("button", { name: "Get weather" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(retime).toHaveBeenCalledTimes(2);
    });
    const sent = retime.mock.calls.map((call) => call[0].data.startedAt);
    expect(sent).toStrictEqual([SAT_MORNING + 90 * 60, SAT_MORNING + 90 * 60]);
  });

  it("splits the facts with a rule between each, never before the first", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));
    await user.upload(dropInput(), gpx());

    const pace = await screen.findByText("8:20 /mi");

    expect(pace.closest("p")).toHaveTextContent(
      /^8:20 \/mi8 minutes 20 seconds per mile\|Sat Aug 29\|6:04 AMChange$/u,
    );
    expect(pace.closest("p")).toHaveClass(
      "font-mono",
      "text-mono-sm",
      "uppercase",
      "text-label",
    );
    // The break is the separator (R59·320; #1135 RUNS-05): each bar stands
    // just left of its own cell, outside it, and the line clips what falls
    // past its start, so a cell that wraps to a new line opens with no "|".
    const line = pace.closest("p");
    expect(line).toHaveClass("flex-wrap", "gap-x-6", "overflow-x-clip");
    const bars = [...(line?.querySelectorAll("[data-part='fact-rule']") ?? [])];
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      expect(bar).toHaveTextContent(/^\|$/u);
      expect(bar).toHaveAttribute("aria-hidden", "true");
      expect(bar).toHaveClass("absolute", "right-full", "mr-2");
      expect(bar.parentElement).toHaveClass("relative");
    }
  });
});

describe("A1: a run already logged", () => {
  it("is a receipt in the card's place, from the existing run", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(outcome({ status: "duplicate", run: runSummary() })),
      }),
    );

    await user.upload(dropInput(), gpx("MORNING_RUN_0829.GPX"));

    const kicker = await screen.findByText("Already logged");
    const card = parsedCard();
    expect(card).toContainElement(kicker);
    expect(card).toHaveAttribute("data-state", "duplicate");
    // The strip's line, not Replace's hidden copy of it.
    expect(
      within(card).getByText("MORNING_RUN_0829.GPX", {
        ignore: "script, style, [hidden]",
      }),
    ).toBeVisible();
    expect(within(card).getByText("6.2 mi · 51:38")).toBeVisible();
    expect(within(card).getByText("Sat Aug 29")).toBeVisible();
    expect(within(card).getByText("6:04 AM")).toBeVisible();
    const reading = within(card).getByText("41°F damp");
    expect(reading.parentElement).toHaveClass("text-dialed-text");
    expect(reading).toHaveAttribute("aria-hidden", "true");
    expect(reading.nextElementSibling).toHaveTextContent(
      "41 degrees Fahrenheit, damp",
    );
    // The provider's reading, so its credit is on the card (D-144).
    expect(queryWeatherCredit(card)).not.toBeNull();
    expect(
      within(card).getByText(
        "This run is already in your log. Nothing new was added.",
      ),
    ).toBeVisible();
    // Round 71 · 420: the receipt holds its own way back, under its
    // sentence: "Wrong file?" and a secondary button, with no "tap" and
    // nothing pointing "above".
    const wrongFile = within(card).getByText("Wrong file?").parentElement;
    expect(wrongFile).toHaveAttribute("data-part", "wrong-file");
    expect(wrongFile).toHaveTextContent(/^Wrong file\?Choose another file$/u);
    expect(
      within(wrongFile ?? card).getByRole("button", {
        name: "Choose another file",
      }),
    ).toHaveClass("target", ...SECONDARY_PILL_INLINE.split(" "));
    // No conditions block: they are already the run's.
    expect(document.querySelector("[data-slot='conditions']")).toBeNull();
  });

  it("opens A2 for a run with no kit, in ink rather than the log verb's pink", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(outcome({ status: "duplicate", run: runSummary() })),
      }),
    );
    await user.upload(dropInput(), gpx());

    const open = await screen.findByRole("link", { name: "Open that run" });
    expect(open).toHaveAttribute("href", `/feed/attach/${RUN_ID}`);
    // R58·306: the ink pill, not an ink display-caps card.
    expect(open).toHaveClass(
      "target",
      "rounded-pill",
      "bg-ink",
      "text-ground",
      "no-underline",
    );
    expect(open).not.toHaveClass("rounded-card", "font-display", "uppercase");
  });

  it("opens the run itself when it already has an entry", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(
            outcome({
              status: "duplicate",
              run: runSummary({ entryId: "01ENTRY", conditions: undefined }),
            }),
          ),
      }),
    );
    await user.upload(dropInput(), gpx());

    const open = await screen.findByRole("link", { name: "Open that run" });
    expect(open).toHaveAttribute("href", `/runs/${RUN_ID}`);
    expect(open).toHaveClass("bg-ink");
    // With no conditions the facts are the day and the time alone.
    expect(screen.queryByText(/°F/u)).toBeNull();
    expect(queryWeatherCredit(document.body)).toBeNull();
  });

  it("goes back to the drop zone on REPLACE", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(outcome({ status: "duplicate", run: runSummary() })),
      }),
    );
    await user.upload(dropInput(), gpx());
    await screen.findByText("Already logged");

    await user.click(screen.getByRole("button", { name: "Replace" }));

    expect(well()).toHaveAttribute("data-state", "empty");
  });

  it("goes back to the drop zone on the receipt's Choose another file, as REPLACE does", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(outcome({ status: "duplicate", run: runSummary() })),
      }),
    );
    await user.upload(dropInput(), gpx());
    await screen.findByText("Already logged");

    await user.click(
      screen.getByRole("button", { name: "Choose another file" }),
    );

    expect(well()).toHaveAttribute("data-state", "empty");
    expect(document.querySelector("[data-part='wrong-file']")).toBeNull();
  });
});

const FIVE_DEGREES = runConditions({ tempC: 5 });

describe("A1: the units are the runner's", () => {
  it("writes kilometres and Celsius for a runner who uses them", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        units: { temp: "c", distance: "km" },
        getOutcome: parsed({ conditions: FIVE_DEGREES }),
      }),
    );

    await user.upload(dropInput(), gpx());

    expect(await screen.findByText("10.0 km · 51:38")).toBeVisible();
    expect(
      screen.getByText("10.0 kilometres, 51 minutes 38 seconds"),
    ).toHaveClass("sr-only");
    expect(screen.getByText("5:10 /km")).toBeVisible();
    expect(
      document.querySelector("[data-slot='conditions']"),
    ).toHaveTextContent("5°C");
  });
});

describe("A1's parsed card: a lapsed session (Au7, D-155)", () => {
  it("carries run to log-in", async () => {
    carriedSince();
    const user = setupUser();
    const getOutcome = vi.fn<GetOutcome>(parsed());
    await renderWithRouter(form({ getOutcome }));
    await user.upload(dropInput(), gpx());
    await user.click(
      await screen.findByRole("button", { name: "6:04 AM Change" }),
    );

    expect(carriedSince()).toEqual(["run"]);
  });
});

/**
 * Every text the step's status region holds, in order, from now on — what
 * a screen reader is told, once each.
 */
function hearing(): { said: string[]; stop: () => void } {
  const status = told();
  const said: string[] = [];
  const observer = new MutationObserver(() => {
    const text = status.textContent;
    if (text !== said.at(-1)) said.push(text);
  });
  observer.observe(status, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  return {
    said,
    stop: () => {
      observer.disconnect();
    },
  };
}

/**
`Drawn`'s span in the strip: the file line's words.
*/
function drawnFileLine(): Element | null {
  return document.querySelector("[data-part='file-line'] > span");
}

describe("A1 says each sentence once: drawn copies are unheard while the region says them (#1123)", () => {
  it("draws the strip's file line only while the region says it was parsed", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));
    await user.upload(dropInput(), gpx());
    await screen.findByText("Conditions · auto-attached");

    expect(told()).toHaveTextContent(/^Loaded run\.gpx\. Weather found\.$/u);
    // Through `ui`'s `Drawn`: the line keeps its id and focus, and its
    // words are the drawn copy.
    const line = document.querySelector("[data-part='file-line']");
    expect(line).not.toHaveAttribute("aria-hidden");
    expect(drawnFileLine()).toHaveAttribute("aria-hidden", "true");
    expect(drawnText(drawnFileLine())).toBe("Loaded · run.gpx");
    // Still Replace's description: a description is read from hidden words,
    // and only the said ones, never the hidden dot (#1639).
    expect(
      screen.getByRole("button", { name: "Replace" }),
    ).toHaveAccessibleDescription("Loaded, run.gpx");
    // One region on the step: the card mounts none of its own.
    expect(screen.getAllByRole("status")).toHaveLength(1);

    // Once the region says something else, the line is heard again.
    await user.click(screen.getByRole("button", { name: "6:04 AM Change" }));
    await user.click(screen.getByRole("button", { name: "Get weather" }));
    await screen.findByText("Start time changed to 6:04 AM.");
    expect(told()).toHaveTextContent(/^Start time changed to 6:04 AM\.$/u);
    expect(drawnFileLine()).not.toHaveAttribute("aria-hidden");
  });

  it("draws a receipt's Already logged only while the region says it", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(outcome({ status: "duplicate", run: runSummary() })),
      }),
    );
    await user.upload(dropInput(), gpx());

    const kicker = await screen.findByText("Already logged");
    await waitFor(() => {
      expect(told()).toHaveTextContent(/^Already logged\.$/u);
    });
    expect(kicker.parentElement).toHaveAttribute("aria-hidden", "true");
    // The file's own line is not the region's sentence, so it is heard.
    expect(drawnFileLine()).not.toHaveAttribute("aria-hidden");
  });
});

describe("A1 tells a screen reader each outcome, once (a11y audit M2)", () => {
  it("starts silent, and takes no focus on arrival", async () => {
    await renderWithRouter(form());

    expect(told()).toHaveTextContent(/^$/u);
    expect(document.activeElement).toBe(document.body);
  });

  it("says it is reading the file, in the well's own words", async () => {
    const user = setupUser();
    await renderWithRouter(form({ upload: never }));

    await user.upload(dropInput(), gpx("MORNING_RUN.GPX"));

    expect(told()).toHaveTextContent(/^Reading MORNING_RUN\.GPX\.$/u);
  });

  it("says the file was parsed, then the weather as it lands, from one region that outlives the well", async () => {
    const user = setupUser();
    const getOutcome = vi
      .fn<GetOutcome>()
      .mockResolvedValueOnce(
        outcome({
          status: "done",
          run: runSummary({ weatherStatus: "pending", conditions: undefined }),
        }),
      )
      .mockResolvedValue(outcome({ status: "done", run: runSummary() }));
    await renderWithRouter(form({ getOutcome }));
    const status = told();
    const heard = hearing();

    await user.upload(dropInput(), gpx("MORNING_RUN.GPX"));
    await screen.findByText("Fetching weather");
    await elapse(pollMs());
    await screen.findByText("Conditions · auto-attached");
    heard.stop();

    expect(told()).toBe(status);
    expect(heard.said).toStrictEqual([
      "Reading MORNING_RUN.GPX.",
      "Loaded MORNING_RUN.GPX. Fetching weather.",
      "Weather found.",
    ]);
  });

  it("says the weather with the file when both land at once", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));

    await user.upload(dropInput(), gpx());
    await screen.findByText("Conditions · auto-attached");

    expect(told()).toHaveTextContent(/^Loaded run\.gpx\. Weather found\.$/u);
  });

  it("says when no weather came", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: parsed({ weatherStatus: "failed", conditions: undefined }),
      }),
    );

    await user.upload(dropInput(), gpx());
    await screen.findByText("No conditions");

    expect(told()).toHaveTextContent(/^Loaded run\.gpx\. No conditions\.$/u);
  });

  it("says nothing of weather for a treadmill run, which has none to wait for", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: parsed({
          indoor: true,
          weatherStatus: "none",
          conditions: undefined,
        }),
      }),
    );

    await user.upload(dropInput(), gpx());
    await screen.findByText("Treadmill");

    expect(told()).toHaveTextContent(/^Loaded run\.gpx\.$/u);
  });

  it("says a run already logged is, in the receipt's words", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(outcome({ status: "duplicate", run: runSummary() })),
      }),
    );

    await user.upload(dropInput(), gpx());
    await screen.findByText("Already logged");

    expect(told()).toHaveTextContent(/^Already logged\.$/u);
  });

  it("says nothing is logged already when the duplicate's run cannot be read", async () => {
    const user = setupUser();
    const getOutcome = vi.fn<GetOutcome>(() =>
      Promise.resolve(outcome({ status: "duplicate", run: undefined })),
    );
    await renderWithRouter(form({ getOutcome }));
    const heard = hearing();

    await user.upload(dropInput(), gpx("MORNING_RUN.GPX"));
    await waitFor(() => {
      expect(getOutcome).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(well()).not.toHaveAttribute("data-state", "uploading");
    });
    // The well drew the answer; what it says runs in an effect after.
    await act(() => Promise.resolve());

    // No receipt is drawn, so none is said.
    expect(screen.queryByText("Already logged")).toBeNull();
    expect(told()).not.toHaveTextContent("Already logged");
    // The observer's records arrive a microtask late; take them first.
    await Promise.resolve();
    heard.stop();
    expect(heard.said).toStrictEqual(["Reading MORNING_RUN.GPX."]);
  });

  it("says a failure as a failure, even with a run beside it", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(
            outcome({
              status: "failed",
              failureReason: NO_TRACK_MESSAGE,
              run: runSummary(),
            }),
          ),
      }),
    );

    await user.upload(dropInput(), gpx("MORNING_RUN.GPX"));
    await screen.findByText(
      "We couldn't find a run in this file. Export it again, or enter the run by hand.",
      ON_SCREEN,
    );

    expect(told()).toHaveTextContent(
      /^We couldn't find a run in this file\. Export it again, or enter the run by hand\.$/u,
    );
  });

  it("says why a file would not parse, as the well does", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(
            outcome({ status: "failed", failureReason: NO_TRACK_MESSAGE }),
          ),
      }),
    );

    await user.upload(dropInput(), gpx("MORNING_RUN.GPX"));
    await screen.findByText(
      "We couldn't find a run in this file. Export it again, or enter the run by hand.",
      ON_SCREEN,
    );

    expect(told()).toHaveTextContent(
      /^We couldn't find a run in this file\. Export it again, or enter the run by hand\.$/u,
    );
  });

  it("says nothing for a row it cannot use, and keeps what it said last", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({ getOutcome: () => Promise.resolve(outcome({ status: "done" })) }),
    );

    await user.upload(dropInput(), gpx());
    await waitFor(() => {
      expect(well()).toHaveAttribute("data-state", "empty");
    });

    expect(told()).toHaveTextContent(/^Reading run\.gpx\.$/u);
  });

  it("says why a file was refused before it was sent", async () => {
    const user = setupUser({ applyAccept: false });
    await renderWithRouter(form());

    await user.upload(dropInput(), new File([], "run.gpx"));

    expect(told()).toHaveTextContent(
      /^That file is empty\. Export the run again\.$/u,
    );
  });

  it("says a dropped connection saved nothing, as the band does", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({ upload: () => Promise.reject(new TypeError("Failed to fetch")) }),
    );

    await user.upload(dropInput(), gpx());
    await screen.findByText("Your connection dropped.");

    expect(told()).toHaveTextContent(
      /^Nothing saved\. Your connection dropped\.$/u,
    );
  });

  it("says a slow read is slow, as the band does", async () => {
    const user = setupUser();
    const getOutcome = vi.fn<GetOutcome>(() => Promise.resolve(outcome()));
    await renderWithRouter(form({ getOutcome }));

    await user.upload(dropInput(), gpx());
    await firstPoll(getOutcome);
    await elapse(STALL_AFTER_MS);

    expect(told()).toHaveTextContent(
      /^Nothing saved\. Our end is slow\. Your file is fine\.$/u,
    );
  });

  it("says a Garmin import's time in words, as its row does", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({ garmin: garmin(), getOutcome: neverAnswers }),
    );

    await tapImport(user);

    await waitFor(() => {
      expect(told()).toHaveTextContent(
        /^Reading Garmin, Sat Aug 29, 6\.2 miles, 51 minutes 38 seconds\.$/u,
      );
    });
  });
});

describe("A1 keeps focus where the runner can find it (a11y audit M2)", () => {
  it("keeps focus in the well while it reads, though the well is a new one", async () => {
    const user = setupUser();
    const getOutcome = vi.fn<GetOutcome>(neverAnswers);
    await renderWithRouter(form({ getOutcome }));

    await user.upload(dropInput(), gpx());
    await firstPoll(getOutcome);

    expect(document.activeElement).toBe(dropInput());
  });

  it("moves focus to the card's run when the card takes the well's place", async () => {
    // The strip's line is drawn only while the region says it (#1123), so
    // focus lands on the first words heard: the run itself.
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));

    await user.upload(dropInput(), gpx());
    await screen.findByText("Loaded · run.gpx");

    const headline = parsedCard().querySelector("[data-part='headline']");
    expect(headline).toHaveTextContent(/^6\.2 mi · 51:38/u);
    expect(headline).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(headline);
    const line = document.querySelector("[data-part='file-line']");
    expect(line).not.toHaveAttribute("tabindex");
  });

  it("moves focus to the receipt's file line for a run already logged", async () => {
    const user = setupUser();
    await renderWithRouter(
      form({
        getOutcome: () =>
          Promise.resolve(outcome({ status: "duplicate", run: runSummary() })),
      }),
    );

    await user.upload(dropInput(), gpx());
    await screen.findByText("Already logged");

    expect(document.activeElement).toHaveTextContent(/^run\.gpx$/u);
    expect(document.activeElement).toHaveAttribute("data-part", "file-line");
    // Focusable by script only, never a stop in the Tab order.
    expect(document.activeElement).toHaveAttribute("tabindex", "-1");
    // One place takes focus: the receipt's headline is not a second one.
    const headline = parsedCard().querySelector("[data-part='headline']");
    expect(headline).toHaveTextContent(/^6\.2 mi · 51:38/u);
    expect(headline).not.toHaveAttribute("tabindex");
  });

  it("leaves focus where the runner put it, when it was not lost", async () => {
    const user = setupUser();
    const getOutcome = vi
      .fn<GetOutcome>()
      .mockResolvedValueOnce(outcome())
      .mockResolvedValue(outcome({ status: "done", run: runSummary() }));
    await renderWithRouter(
      <>
        <button type="button">Elsewhere</button>
        {form({ getOutcome })}
      </>,
    );

    await user.upload(dropInput(), gpx());
    await firstPoll(getOutcome);
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    await elapse(pollMs());
    await screen.findByText("Loaded · run.gpx");

    expect(document.activeElement).toBe(elsewhere);
  });

  it("puts focus back in the well when a slow read is tried again", async () => {
    const user = setupUser();
    const getOutcome = vi.fn<GetOutcome>(() => Promise.resolve(outcome()));
    await renderWithRouter(form({ getOutcome }));
    await user.upload(dropInput(), gpx());
    await firstPoll(getOutcome);
    await elapse(STALL_AFTER_MS);

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(document.activeElement).toBe(dropInput());
  });

  it("puts focus back in the well on Replace after a Garmin import", async () => {
    const user = setupUser();
    await renderWithRouter(form({ garmin: garmin(), getOutcome: parsed() }));
    await tapImport(user);

    await user.click(await screen.findByRole("button", { name: "Replace" }));

    expect(document.activeElement).toBe(dropInput());
  });

  it("puts focus back in the well on Replace", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));
    await user.upload(dropInput(), gpx());

    await user.click(await screen.findByRole("button", { name: "Replace" }));

    expect(document.activeElement).toBe(dropInput());
  });
});

describe("A1: Replace is described by the file it replaces (a11y audit, D-187)", () => {
  it("is named by the visible word, and described by the strip's file line", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));

    await user.upload(dropInput(), gpx("MORNING_RUN.GPX"));

    const replace = await screen.findByRole("button", { name: "Replace" });
    expect(replace).toHaveTextContent(/^Replace$/u);
    const line = document.querySelector("[data-part='file-line']");
    // The dot is drawn, a comma said (#1639).
    expect(drawnText(line)).toBe("Loaded · MORNING_RUN.GPX");
    expect(saidText(drawnFileLine()?.firstElementChild)).toBe(
      "Loaded, MORNING_RUN.GPX",
    );
    // Its own hidden copy of the said words: a description is read from a
    // node it names even while hidden, and from every hidden node inside
    // one, so the drawn dot would be read too.
    const words = document.querySelector(
      `[id="${CSS.escape(replace.getAttribute("aria-describedby") ?? "")}"]`,
    );
    expect(words).toHaveAttribute("hidden");
    expect(words).toHaveTextContent(/^Loaded, MORNING_RUN\.GPX$/u);
    expect(replace).toHaveAccessibleDescription("Loaded, MORNING_RUN.GPX");
  });

  it("describes a Garmin import by where it came from", async () => {
    const user = setupUser();
    await renderWithRouter(form({ garmin: garmin(), getOutcome: parsed() }));

    await tapImport(user);

    expect(
      await screen.findByRole("button", { name: "Replace" }),
    ).toHaveAccessibleDescription("Loaded, From Garmin");
  });
});

describe("A1: the card's time and pace are said in words (a11y audit)", () => {
  it("shows the clock and says the minutes and seconds", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed() }));

    await user.upload(dropInput(), gpx());
    const card = await screen.findByText("6.2 mi · 51:38");

    expect(card).toHaveAttribute("aria-hidden", "true");
    // "mi" said as the word (#1124): a reader said the letters.
    expect(screen.getByText("6.2 miles, 51 minutes 38 seconds")).toHaveClass(
      "sr-only",
    );
    expect(screen.getByText("8:20 /mi")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("8 minutes 20 seconds per mile")).toHaveClass(
      "sr-only",
    );
  });

  it("draws no pace cell, shown or said, for a run with no distance", async () => {
    const user = setupUser();
    await renderWithRouter(form({ getOutcome: parsed({ distanceM: 0 }) }));

    await user.upload(dropInput(), gpx());
    const day = await screen.findByText("Sat Aug 29");

    expect(screen.queryByText(/per mile/u)).toBeNull();
    // The day leads the facts line, with no rule before it.
    expect(day.closest("p")?.textContent).toMatch(/^Sat Aug 29\|/u);
  });
});
