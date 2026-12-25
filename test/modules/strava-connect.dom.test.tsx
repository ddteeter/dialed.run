import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { StravaConnect } from "../../src/modules/runs/strava/components/StravaConnect";
import { INK_PILL, SECONDARY_PILL } from "../../src/ui";
import { expectBusy } from "../ui/unavailable";
import { expectConsentBeforeButton } from "../ui/strava-consent";

/**
 * Connect and disconnect (Remaining Screens T1, T3; round 22, item 23;
 * round 23, item 9; round 25; round 26, item 21).
 *
 * The leaving-the-app half is `globalThis.location`, which is stubbed here
 * rather than driven.
 */
const location = {
  reload: vi.fn(),
};

vi.stubGlobal("location", location);

afterEach(() => {
  location.reload.mockClear();
});

const nothing = () => Promise.resolve();

/**
 * Renders inside a router, because the official button is a `Link`.
 */
async function renderInRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/runs/strava"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

/**
T3's connection, made at a time the page carries to Disconnect (#1408).
*/
const CONNECTED = { connected: true, connectedAt: 1_700_000_000 } as const;
const NOT_CONNECTED = { connected: false } as const;

async function screenFor(
  isConnected: boolean,
  overrides: {
    disconnect?: (input: {
      data: { connectedAt: number | null };
    }) => Promise<unknown>;
    onStale?: () => void;
  } = {},
) {
  return renderInRouter(
    <StravaConnect
      configured
      status={isConnected ? CONNECTED : NOT_CONNECTED}
      runCount={186}
      disconnect={overrides.disconnect ?? nothing}
      onStale={overrides.onStale}
    />,
  );
}

/**
T3b's confirm, or a failure saying it is not open.
*/
function confirmBox(): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    "[data-slot='disconnect-confirm']",
  );
  if (found === null) throw new Error("no disconnect confirm");
  return found;
}

describe("StravaConnect: one run (R2-RUNS-07)", () => {
  it("keeps 'your run, its outfit and verdict', never 'All 1 runs'", async () => {
    const user = userEvent.setup();
    await renderInRouter(
      <StravaConnect
        configured
        status={CONNECTED}
        runCount={1}
        disconnect={nothing}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Disconnect" }));

    const first = confirmBox().querySelector(":scope dl > div");
    expect(first).toHaveTextContent("KeptYour run, its outfit and verdict");
    expect(confirmBox()).not.toHaveTextContent(/All 1 run/u);
  });
});

describe("StravaConnect: not configured", () => {
  it("draws nothing at all — never a dead control", async () => {
    await renderInRouter(
      <div data-testid="host">
        <StravaConnect
          configured={false}
          status={NOT_CONNECTED}
          runCount={0}
          disconnect={nothing}
        />
      </div>,
    );

    expect(screen.getByTestId("host")).toBeEmptyDOMElement();
  });
});

describe("StravaConnect: not yet connected", () => {
  it("offers Strava's own button, and says where approval happens", async () => {
    await screenFor(false);

    // R39's T1 (Round 55 · 238): one line, then the consent.
    const line = screen.getByText("So we can remind you to add your kit.");
    expect(line.nextElementSibling).toContainElement(
      document.querySelector("[data-slot='strava-consent']"),
    );
    // The Strava consent (API Policy §2.1) is read before the button.
    expectConsentBeforeButton();
    const button = screen.getByRole("link", { name: "Connect with Strava" });
    expect(button).toHaveAttribute("data-part", "strava-button");
    expect(
      screen.getByText("You’ll approve this on Strava’s own screen."),
    ).toBeVisible();
    // No disconnect for a connection that does not exist.
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("StravaConnect: no last run seen (Round 55 · 238)", () => {
  it("says it is connected in one sentence, and nothing about the last run", async () => {
    await screenFor(true);

    const sentence = screen.getByText(
      "Connected. We’ll remind you when a run lands.",
    );
    expect(sentence).toHaveClass("text-body");
    // R39 draws no "last run seen" (owner, 2026-11-13): the sentence is
    // followed by the disconnect, nothing between.
    expect(sentence.nextElementSibling).toHaveTextContent("Disconnect");
  });
});

describe("StravaConnect: connected", () => {
  it("says it is connected, and offers only a disconnect", async () => {
    await screenFor(true);

    expect(
      screen.getByText("Connected. We’ll remind you when a run lands."),
    ).toHaveClass("text-body");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Disconnect",
    ]);
    // Round 55 · 238: a text link that opens its confirm, not a box.
    const link = screen.getByRole("button", { name: "Disconnect" });
    expect(link).toHaveClass(
      "target",
      "inline-flex",
      "items-center",
      "self-start",
      "border-none",
      "bg-transparent",
      "p-0",
      "text-body",
      "font-semibold",
      "text-ink",
      "underline",
      "underline-offset-4",
    );
    expect(link).not.toHaveClass("border-ink");
  });

  it("confirms first, as T3b draws it: what is kept and what stops", async () => {
    const user = userEvent.setup();
    const disconnect = vi.fn(nothing);
    await screenFor(true, { disconnect });

    await user.click(screen.getByRole("button", { name: "Disconnect" }));

    expect(disconnect).not.toHaveBeenCalled();
    const confirm = confirmBox();
    expect(confirm).toHaveClass("border-ink");
    expect(
      within(confirm).getByRole("heading", { name: "Disconnect Strava?" }),
    ).toBeVisible();
    const lines = [...confirm.querySelectorAll(":scope dl > div")].map(
      (line) => line.textContent,
    );
    expect(lines).toEqual([
      "KeptAll 186 runs, their outfits and verdicts",
      "KeptAdding runs: upload any run’s file here, as always",
      "StopsThe reminder after each run",
    ]);
    expect(within(confirm).getAllByText("Kept")[0]).toHaveClass(
      "text-dialed-text",
    );
    expect(within(confirm).getByText("Stops")).toHaveClass("text-cold-text");
    // A confirm's pair (R54·167.1, D-186): the act is the ink pill, the
    // way back the hairline pill, both full targets. They were
    // field-radius rectangles (#621, D1-16).
    const act = within(confirm).getByRole("button", { name: "Disconnect" });
    const back = within(confirm).getByRole("button", { name: "Keep it" });
    expect(act).toHaveClass("target", ...INK_PILL.split(" "));
    expect(back).toHaveClass("target", ...SECONDARY_PILL.split(" "));
    expect(act).not.toHaveClass("rounded-field");
    expect(back).not.toHaveClass("rounded-field", "border-ink");
    // 167.2: stacked below 720; from 720 a row, primary first, 12 apart.
    expect(act.parentElement).toHaveClass(
      "flex",
      "flex-col",
      "gap-3",
      "wide:flex-row",
      "wide:items-center",
    );
    expect(act.nextElementSibling).toBe(back);
  });

  it("keeps it on Keep it, changing nothing", async () => {
    const user = userEvent.setup();
    const disconnect = vi.fn(nothing);
    await screenFor(true, { disconnect });

    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    await user.click(screen.getByRole("button", { name: "Keep it" }));

    expect(
      document.querySelector("[data-slot='disconnect-confirm']"),
    ).toBeNull();
    expect(disconnect).not.toHaveBeenCalled();
  });

  it("disconnects on the confirm, and reloads so the screen comes from the server", async () => {
    const user = userEvent.setup();
    const disconnect = vi.fn(nothing);
    await screenFor(true, { disconnect });

    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    await user.click(
      within(confirmBox()).getByRole("button", { name: "Disconnect" }),
    );

    await waitFor(() => {
      expect(location.reload).toHaveBeenCalledTimes(1);
    });
    // Held to the connection the page showed (#1408).
    expect(disconnect).toHaveBeenCalledExactlyOnceWith({
      data: { connectedAt: CONNECTED.connectedAt },
    });
  });

  it("says the page changed when Strava was reconnected since, and reads it again (#1408)", async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    await screenFor(true, {
      disconnect: () => Promise.reject(changedSinceLoaded()),
      onStale,
    });

    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    await user.click(
      within(confirmBox()).getByRole("button", { name: "Disconnect" }),
    );

    expect(
      await screen.findAllByText("This changed since the page loaded."),
    ).not.toHaveLength(0);
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(location.reload).not.toHaveBeenCalled();
  });

  it("says still connected when the disconnect fails, and tries again", async () => {
    const user = userEvent.setup();
    const disconnect = vi
      .fn<
        (input: { data: { connectedAt: number | null } }) => Promise<unknown>
      >()
      .mockRejectedValueOnce(new Error("D1 unavailable"))
      .mockResolvedValueOnce(undefined);
    await screenFor(true, { disconnect });

    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    const verb = within(confirmBox()).getByRole("button", {
      name: "Disconnect",
    });
    await user.click(verb);

    expect(await screen.findByText("Still connected")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Still connected. We had a problem on our end.",
    );
    expect(location.reload).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(location.reload).toHaveBeenCalledTimes(1);
    });
  });

  it("waits behind its in-flight label while it disconnects", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<unknown>();
    const disconnect = vi.fn(() => pending.promise);
    await screenFor(true, { disconnect });

    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    const verb = within(confirmBox()).getByRole("button", {
      name: "Disconnect",
    });
    await user.click(verb);

    await waitFor(() => {
      expectBusy(verb);
    });
    expect(verb).toHaveAccessibleName("Disconnecting");
    await user.click(verb);
    expect(disconnect).toHaveBeenCalledTimes(1);
    pending.resolve(undefined);
  });
});
