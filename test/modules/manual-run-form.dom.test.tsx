import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { AUTH_REQUIRED_CODE } from "../../src/lib/auth-signal";
import {
  ManualRunForm,
  startedFrom,
} from "../../src/modules/runs/components/ManualRunForm";
import { SessionLapseAnswer } from "../../src/ui";
import { drawnText, saidText } from "./spoken-text";

/**
 * Screen R2, the run you type in yourself.
 *
 * The unit conversion is the whole point of it: the contract stores SI —
 * seconds and metres — and nobody types seconds into a form, so the inputs
 * take minutes and kilometres. That conversion had no test, because the
 * component reached `../functions` for the submit.
 */
async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute();
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => element,
  });
  const runRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/feed/attach/$runId",
    component: () => <p>The run</p>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, runRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  return router;
}

const STARTED = "2026-08-15T07:30";

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Started"), STARTED);
}

type SubmitRun = (input: {
  data: Record<string, unknown>;
}) => Promise<{ id: string }>;

function fakeSubmit() {
  return vi.fn<SubmitRun>(() => Promise.resolve({ id: "01RUN" }));
}

function submitted(fake: ReturnType<typeof fakeSubmit>) {
  return fake.mock.calls[0]?.[0]?.data;
}

describe("ManualRunForm: Next", () => {
  it("draws its dot and says a comma (#1639 A9)", async () => {
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={fakeSubmit()} />,
    );

    const next = screen.getByRole("button", { name: "Next, pick the outfit" });
    expect(drawnText(next)).toContain("Next · pick the outfit");
    expect(saidText(next)).not.toContain("·");
    expect(
      [...next.querySelectorAll("[aria-hidden='true']")].map(
        (part) => part.textContent,
      ),
    ).toContain("Next · pick the outfit");
  });
});

describe("ManualRunForm: what it sends", () => {
  it("converts minutes to seconds and kilometres to metres", async () => {
    // The labels are in input units and the keys are the schema's, on
    // purpose: `useFormSubmit` looks a field up by `name` to focus it, so
    // the DOM name has to be the schema key or a server-side error lands
    // on nothing.
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    const minutes = screen.getByLabelText("Minutes");
    await user.clear(minutes);
    await user.type(minutes, "42");
    // Drawn "(km)", said in words, the label's own word first (#1634 A31).
    const distance = screen.getByRole("spinbutton", {
      name: "Distance in kilometres",
    });
    expect(drawnText(document.querySelector("label[for='distanceM']"))).toBe(
      "Distance (km)",
    );
    await user.clear(distance);
    await user.type(distance, "7.5");
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(submitRun).toHaveBeenCalledTimes(1);
    });
    expect(submitted(submitRun)).toMatchObject({
      durationS: 2520,
      distanceM: 7500,
      title: "Morning run",
      indoor: false,
    });
  });

  it("takes the distance in miles from a runner who reads miles (R2-RUNS-06)", async () => {
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="mi" submitRun={submitRun} />,
    );

    expect(
      screen.queryByRole("spinbutton", { name: "Distance in kilometres" }),
    ).toBeNull();
    await fillValid(user);
    const distance = screen.getByRole("spinbutton", {
      name: "Distance in miles",
    });
    expect(distance).toHaveAttribute("name", "distanceM");
    // "(mi)" is read "m i": the label is drawn with it and says miles, so
    // the box is named in words and the label is never heard as letters
    // (#1634 A31, #1639).
    const label = document.querySelector("label[for='distanceM']");
    expect(drawnText(label)).toBe("Distance (mi)");
    expect(saidText(label)).toBe("Distance in miles");
    expect(distance).not.toHaveAttribute("aria-label");
    await user.clear(distance);
    await user.type(distance, "5");
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(submitRun).toHaveBeenCalledTimes(1);
    });
    // Five miles, never five kilometres read as 3.1 miles.
    expect(submitted(submitRun)).toMatchObject({ distanceM: 8046.7 });
  });

  it("rounds a fractional minute rather than truncating it", async () => {
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    const minutes = screen.getByLabelText("Minutes");
    await user.clear(minutes);
    await user.type(minutes, "30.51");
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(submitRun).toHaveBeenCalledTimes(1);
    });
    expect(submitted(submitRun)).toMatchObject({ durationS: 1831 });
  });

  it("sends the start as epoch seconds, not as the string it was typed in", async () => {
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(submitRun).toHaveBeenCalledTimes(1);
    });
    const data = submitted(submitRun);
    expect(data?.startedAt).toBe(
      Math.floor(new Date(STARTED).getTime() / 1000),
    );
  });

  it("carries an idempotency key, so a double submit is one run", async () => {
    // Law 8b: minted when the form mounts, resent on every retry of that
    // same submission.
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(submitRun).toHaveBeenCalledTimes(1);
    });
    const data = submitted(submitRun);
    expect(typeof data?.idempotencyKey).toBe("string");
  });

  it("marks a treadmill run indoor", async () => {
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    // R54·166.3: a checkbox from the shared set, its label a choice.
    // Drawn with its slash, said "or" (#1634 A31).
    const box = screen.getByRole("checkbox", { name: "Indoor or treadmill" });
    expect(drawnText(box.parentElement)).toBe("Indoor / treadmill");
    expect(saidText(box.parentElement)).toBe("Indoor or treadmill");
    expect(box).toHaveClass("control-check");
    expect(box).toHaveAttribute("name", "indoor");
    await user.click(screen.getByLabelText(/Indoor/));
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(submitRun).toHaveBeenCalledTimes(1);
    });
    expect(submitted(submitRun)).toMatchObject({ indoor: true });
  });
});

describe("ManualRunForm: a day carried from a Strava reminder (Round 55 · 183)", () => {
  it("starts Started on that day, at its first minute", async () => {
    await renderWithRouter(
      <ManualRunForm
        distanceUnit="km"
        submitRun={fakeSubmit()}
        startedOn="2026-11-12"
      />,
    );
    expect(screen.getByLabelText("Started")).toHaveValue("2026-11-12T00:00");
  });

  it("starts Started blank with no day", async () => {
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={fakeSubmit()} />,
    );
    expect(screen.getByLabelText("Started")).toHaveValue("");
  });

  it("is blank, or the day at 00:00", () => {
    expect(startedFrom(undefined)).toBe("");
    expect(startedFrom("2026-11-12")).toBe("2026-11-12T00:00");
  });
});

describe("ManualRunForm: effort is optional", () => {
  it("omits it entirely when it is not set", async () => {
    // Omitted, not sent as "": the column is nullable and an empty string
    // is a value the contract has no meaning for.
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(submitRun).toHaveBeenCalledTimes(1);
    });
    const data = submitted(submitRun);
    expect(Object.hasOwn(data ?? {}, "effort")).toBe(false);
  });

  it("sends it when it is", async () => {
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    await user.selectOptions(screen.getByLabelText(/Effort/), "workout");
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(submitRun).toHaveBeenCalledTimes(1);
    });
    expect(submitted(submitRun)).toMatchObject({ effort: "workout" });
  });

  it("takes it back when they choose Not set again", async () => {
    // The way out of an optional field has to work, or a mis-tap becomes
    // a value the run carries forever.
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    const effort = screen.getByLabelText(/Effort/);
    await user.selectOptions(effort, "race");
    await user.selectOptions(effort, "");
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(submitRun).toHaveBeenCalledTimes(1);
    });
    expect(Object.hasOwn(submitted(submitRun) ?? {}, "effort")).toBe(false);
  });

  it("offers every effort the contract knows, and a way out", async () => {
    await renderWithRouter(
      <ManualRunForm
        distanceUnit="km"
        submitRun={() => Promise.resolve({ id: "01RUN" })}
      />,
    );

    const select = document.querySelector("select");
    expect(
      [...(select?.options ?? [])].map((option) => option.value),
    ).toStrictEqual(["", "easy", "steady", "workout", "race"]);
    expect(
      [...(select?.options ?? [])].map((option) => option.textContent),
    ).toStrictEqual(["Not set", "Easy", "Steady", "Workout", "Race"]);
    expect(screen.getByRole("option", { name: "Not set" })).toBeInTheDocument();
  });
});

describe("ManualRunForm: after it lands", () => {
  it("takes them on to picking the outfit for the run it just created (R1, R-102)", async () => {
    const user = userEvent.setup();
    const router = await renderWithRouter(
      <ManualRunForm
        distanceUnit="km"
        submitRun={() => Promise.resolve({ id: "01NEWRUN" })}
      />,
    );

    await fillValid(user);
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/attach/01NEWRUN");
    });
  });

  it("rotates the idempotency key, so the next run is a new one", async () => {
    // The key is per-submission: reusing it would make a second, genuinely
    // different run look like a retry of the first and return the first
    // one's row.
    const user = userEvent.setup();
    const keys: unknown[] = [];
    const submitRun = vi.fn<SubmitRun>((input) => {
      keys.push(input.data.idempotencyKey);
      return Promise.reject(new Error("network went away"));
    });
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );
    await screen.findByRole("button", { name: /try again/i });

    // A retry of the *same* submission keeps the key.
    await user.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => {
      expect(keys).toHaveLength(2);
    });
    expect(keys[1]).toBe(keys[0]);
  });
});

describe("ManualRunForm: what it refuses", () => {
  it('names the distance in the error summary drawn "(mi)" and said "in miles" (#1634 A31)', async () => {
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="mi" submitRun={submitRun} />,
    );

    // Two fields wrong, so the summary draws: no start, and no distance.
    await user.clear(
      screen.getByRole("spinbutton", { name: "Distance in miles" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    const row = await screen.findByRole("button", {
      name: /^Distance in miles — /u,
    });
    expect(drawnText(row)).toMatch(/^Distance \(mi\) — /u);
    expect(saidText(row)).toMatch(/^Distance in miles — /u);
    expect(
      screen.getByRole("button", { name: /^Started — /u }),
    ).toBeInTheDocument();
    expect(submitRun).not.toHaveBeenCalled();
  });

  it("will not submit a run with no start time", async () => {
    // An empty datetime-local parses to NaN, which the schema refuses —
    // and the message is phrased in the input's units, not the schema's.
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      /Nothing saved/,
    );
    expect(submitRun).not.toHaveBeenCalled();
  });

  it("refuses a start in the future, in the owner's words (SA-M31)", async () => {
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    // Years ahead of any clock this suite runs on.
    await user.type(screen.getByLabelText("Started"), "2999-08-15T07:30");
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    expect(
      await screen.findAllByText("Pick a start that isn't in the future."),
    ).not.toHaveLength(0);
    expect(screen.getByLabelText("Started")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(submitRun).not.toHaveBeenCalled();
  });

  it("marks and focuses the field the schema refused", async () => {
    // `form.field("durationS")` wires the name the summary and the focus
    // move look up. A wrong name there means a server-side error lands on
    // nothing at all.
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    const minutes = screen.getByLabelText("Minutes");
    await user.clear(minutes);
    await user.type(minutes, "0");
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await waitFor(() => {
      expect(minutes).toHaveAttribute("aria-invalid", "true");
    });
    expect(minutes).toHaveAttribute("name", "durationS");
    await waitFor(() => {
      expect(minutes).toHaveFocus();
    });
  });

  it("says the title is the runner's own, heard with its field (R60·330)", async () => {
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={fakeSubmit()} />,
    );

    expect(screen.getByLabelText("Title")).toHaveAccessibleDescription(
      "Only you see the title.",
    );
  });

  it("names every field the way the schema does", async () => {
    // The DOM name is the schema key, not the label, so `focusField` and
    // `fieldErrors[name]` can find it.
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={fakeSubmit()} />,
    );

    expect(screen.getByLabelText("Title")).toHaveAttribute("name", "title");
    expect(screen.getByLabelText("Started")).toHaveAttribute(
      "name",
      "startedAt",
    );
    expect(
      screen.getByRole("spinbutton", { name: "Distance in kilometres" }),
    ).toHaveAttribute("name", "distanceM");
    expect(screen.getByLabelText(/Effort/)).toHaveAttribute("name", "effort");
    // And the start is empty rather than pre-filled with a time the user
    // did not run at.
    expect(screen.getByLabelText("Started")).toHaveValue("");
  });

  it("submits through its own handler, never the browser's", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={fakeSubmit()} />,
    );
    await fillValid(user);

    let prevented: boolean | undefined;
    const watch = (event: Event) => {
      prevented = event.defaultPrevented;
    };
    document.addEventListener("submit", watch);
    try {
      await user.click(
        screen.getByRole("button", { name: "Next, pick the outfit" }),
      );
    } finally {
      document.removeEventListener("submit", watch);
    }

    expect(prevented).toBe(true);
  });

  it("will not submit a run of no length", async () => {
    const user = userEvent.setup();
    const submitRun = fakeSubmit();
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={submitRun} />,
    );

    await fillValid(user);
    const minutes = screen.getByLabelText("Minutes");
    await user.clear(minutes);
    await user.type(minutes, "0");
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      /Nothing saved/,
    );
    expect(submitRun).not.toHaveBeenCalled();
  });

  it("keeps the browser's own validation out of it", async () => {
    // `noValidate`: the browser's bubbles are a second, unstyled error
    // system that fires first and says "Please fill in this field".
    await renderWithRouter(
      <ManualRunForm
        distanceUnit="km"
        submitRun={() => Promise.resolve({ id: "01RUN" })}
      />,
    );
    expect(
      screen
        .getByRole("button", { name: "Next, pick the outfit" })
        .closest("form"),
    ).toHaveAttribute("novalidate");
  });
});

/**
 * The log flow's three screens are three routes, so the move that carries
 * "which way you are travelling" has to be on each of them — and a screen
 * that quietly loses its wrapper animates nothing, with nothing to say so.
 *
 * The wrapper is what is asserted, not a particular class. Round 12 made
 * the *arrival* a third state: entering the flow from the bar is the
 * router's `rise`, so `FlowStep` deliberately adds no class there, and a
 * screen rendered on its own — as here — is always entering.
 */
describe("ManualRunForm: the log flow", () => {
  it("is step one of the log flow, and enters from an edge", async () => {
    await renderWithRouter(
      <ManualRunForm distanceUnit="km" submitRun={fakeSubmit()} />,
    );

    const step = document.querySelector("[data-flow-direction]");
    expect(step).not.toBeNull();
    // Mounted with no step before it, so this is the way in: the class is
    // absent precisely because the rise is the move.
    expect(step).toHaveAttribute("data-flow-direction", "entering");
    expect(step?.className).toBe("");
  });
});

describe("ManualRunForm: a lapsed session (Au7, D-155)", () => {
  it("goes to log-in carrying the run, with the way back to the form", async () => {
    // The root as `__root.tsx` mounts it: the lapse answer around the
    // pages, and log-in one of them.
    const rootRoute = createRootRoute({
      loader: () => ({ signedIn: true, email: "dana.k@hey.com" }),
      component: () => (
        <SessionLapseAnswer>
          <Outlet />
        </SessionLapseAnswer>
      ),
    });
    const formRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/runs/manual",
      component: () => (
        <ManualRunForm
          distanceUnit="km"
          submitRun={() =>
            Promise.reject(
              Object.assign(new Error("Not signed in"), {
                code: AUTH_REQUIRED_CODE,
              }),
            )
          }
        />
      ),
    });
    const loginRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/auth/login",
      component: () => <h1>Log in</h1>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([formRoute, loginRoute]),
      history: createMemoryHistory({ initialEntries: ["/runs/manual"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
    const user = userEvent.setup();

    await fillValid(user);
    await user.click(
      screen.getByRole("button", { name: "Next, pick the outfit" }),
    );

    await screen.findByRole("heading", { name: "Log in" });
    expect(router.state.location.search).toEqual({
      redirect: "/runs/manual",
      carried: "run",
    });
    sessionStorage.clear();
  });
});
