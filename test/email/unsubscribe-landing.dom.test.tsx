import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { UnsubscribeLanding } from "../../src/modules/email/components/UnsubscribeLanding";
import type { SubscriptionLanding } from "../../src/modules/email/landing";
import { carriedSince } from "../ui/carry-spy";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * The unsubscribe landing (round 26 #19, D-64): opening the link asks,
 * its one button unsubscribes, and "Turn them back on" undoes it on the
 * same page.
 */
async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

const OFF: SubscriptionLanding = {
  state: "off",
  kind: "run_reminder",
  email: "ma•••@example.com",
  revision: 3,
};
const ASK: SubscriptionLanding = { ...OFF, state: "ask", revision: 2 };

describe("UnsubscribeLanding (round 27 #8)", () => {
  it("says the reminder is off, with no log-in and no confirm, and where every kind is changed", async () => {
    await renderWithRouter(
      <UnsubscribeLanding
        landing={OFF}
        unsubscribe={vi.fn()}
        resubscribe={vi.fn()}
        reread={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Run reminder emails are off",
      }),
    ).toBeVisible();
    expect(screen.getByText("Unsubscribed")).toHaveClass("text-dialed-text");
    expect(
      screen.getByText("You won't get another one. Strava stays connected."),
    ).toBeVisible();
    // No push in v1 (decision D-44), so the board's push sentence is gone.
    expect(screen.queryByText(/push/iu)).toBeNull();
    expect(screen.queryByRole("button", { name: "Unsubscribe" })).toBeNull();
    const settingsLink = screen.getByRole("link", {
      name: "Settings › Notifications",
    });
    expect(settingsLink).toHaveAttribute("href", "/account/notifications");
    expect(settingsLink).toHaveClass("underline");
    expect(settingsLink.closest("p")).toHaveTextContent(
      "Change every kind in Settings › Notifications.",
    );
  });

  it("turns them back on, on the same page, and returns to the question", async () => {
    const resubscribe = vi.fn(() => Promise.resolve<SubscriptionLanding>(ASK));
    const unsubscribe = vi.fn(() => Promise.resolve<SubscriptionLanding>(OFF));
    const user = userEvent.setup();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={ASK}
        unsubscribe={unsubscribe}
        resubscribe={resubscribe}
        reread={vi.fn()}
      />,
    );
    // R54·167.1: this surface's primary is the ink pill, never pink caps.
    expect(screen.getByRole("button", { name: "Unsubscribe" })).toHaveClass(
      "rounded-pill",
      "bg-ink",
      "text-ground",
    );
    expect(screen.getByRole("button", { name: "Unsubscribe" })).not.toHaveClass(
      "bg-action",
    );
    await user.click(screen.getByRole("button", { name: "Unsubscribe" }));
    const turnOn = await screen.findByRole("button", {
      name: "Turn them back on",
    });
    expect(turnOn).toHaveClass("underline");
    await user.click(turnOn);

    // The revision the unsubscribe answered, not the one the landing
    // loaded (design 321).
    expect(resubscribe).toHaveBeenCalledExactlyOnceWith(3);
    expect(
      await screen.findByRole("heading", { name: "Stop run reminder emails?" }),
    ).toBeVisible();
    // The earlier "Unsubscribed." is no longer true, so it is not said.
    expect(screen.getByRole("status").textContent).toBe("");
    expect(
      screen.queryByRole("button", { name: "Turn them back on" }),
    ).toBeNull();
  });

  it("says Still off, with the cause, when turning them on fails", async () => {
    const resubscribe = vi.fn(() => Promise.reject(new Error("down")));
    const user = userEvent.setup();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={OFF}
        unsubscribe={vi.fn()}
        resubscribe={resubscribe}
        reread={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Turn them back on" }));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Still off. Our end failed.",
      );
    });
    expect(
      screen.getByRole("heading", { name: "Run reminder emails are off" }),
    ).toBeVisible();
  });

  it("sends the revision the landing loaded with Turn them back on (design 321)", async () => {
    const resubscribe = vi.fn(() => Promise.resolve<SubscriptionLanding>(ASK));
    const user = userEvent.setup();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={{ ...OFF, revision: 8 }}
        unsubscribe={vi.fn()}
        resubscribe={resubscribe}
        reread={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Turn them back on" }));
    expect(resubscribe).toHaveBeenCalledExactlyOnceWith(8);
  });

  it("bands a refused Turn them back on with its cause and no Try again (design 321)", async () => {
    const resubscribe = vi.fn(() => Promise.reject(changedSinceLoaded()));
    const user = userEvent.setup();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={OFF}
        unsubscribe={vi.fn()}
        resubscribe={resubscribe}
        reread={() => Promise.resolve(OFF)}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Turn them back on" }));
    const cause = await screen.findByText(changedSinceLoaded().message);
    expect(cause.closest("[data-part='failure-band']")).toHaveTextContent(
      /^Still off/u,
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("reads the link again after a refused Turn them back on, and the next press sends its revision (design 321)", async () => {
    const resubscribe = vi
      .fn<(seenRevision: number) => Promise<SubscriptionLanding>>()
      .mockRejectedValueOnce(changedSinceLoaded())
      .mockResolvedValueOnce(ASK);
    const reread = vi.fn(() =>
      Promise.resolve<SubscriptionLanding>({ ...OFF, revision: 9 }),
    );
    const user = userEvent.setup();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={OFF}
        unsubscribe={vi.fn()}
        resubscribe={resubscribe}
        reread={reread}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Turn them back on" }));
    await screen.findByText(changedSinceLoaded().message);
    expect(reread).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Turn them back on" }));
    expect(resubscribe).toHaveBeenNthCalledWith(1, 3);
    expect(resubscribe).toHaveBeenNthCalledWith(2, 9);
    expect(
      await screen.findByRole("heading", { name: "Stop run reminder emails?" }),
    ).toBeVisible();
  });

  it("does not read the link again when Turn them back on fails for any other reason", async () => {
    const reread = vi.fn(() => Promise.resolve<SubscriptionLanding>(OFF));
    const user = userEvent.setup();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={OFF}
        unsubscribe={vi.fn()}
        resubscribe={vi.fn(() => Promise.reject(new Error("down")))}
        reread={reread}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Turn them back on" }));
    await screen.findByText("Still off. Our end failed.", { exact: false });
    expect(reread).not.toHaveBeenCalled();
  });

  it("says a bad link doesn't work, and where emails are changed instead", async () => {
    await renderWithRouter(
      <UnsubscribeLanding
        landing={{ state: "invalid" }}
        unsubscribe={vi.fn()}
        resubscribe={vi.fn()}
        reread={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "That link doesn't work" }),
    ).toBeVisible();
    expect(screen.getByText(/^Change emails in/u)).toHaveTextContent(
      "Change emails in Settings › Notifications.",
    );
    expect(
      screen.getByRole("link", { name: "Settings › Notifications" }),
    ).toHaveAttribute("href", "/account/notifications");
  });

  it("asks first, naming the address masked: nobody is unsubscribed until the button is pressed", async () => {
    const unsubscribe = vi.fn(() => Promise.resolve<SubscriptionLanding>(OFF));
    const user = userEvent.setup();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={ASK}
        unsubscribe={unsubscribe}
        resubscribe={vi.fn()}
        reread={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Stop run reminder emails?" }),
    ).toBeVisible();
    expect(screen.getByText("Run reminder emails")).toHaveClass("text-quiet");
    expect(
      screen.getByText(
        "We'll stop emailing ma•••@example.com when a run lands on Strava. Account emails don't change.",
      ),
    ).toBeVisible();
    expect(screen.getByText(/^Change every kind in/u)).toBeVisible();
    // No band before anything has failed.
    expect(screen.queryByText("Still subscribed")).toBeNull();
    expect(unsubscribe).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Unsubscribe" }));

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole("heading", {
        name: "Run reminder emails are off",
      }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Unsubscribed.");
  });

  it("keeps the question on screen under a STILL SUBSCRIBED band when the unsubscribe fails", async () => {
    const unsubscribe = vi
      .fn<() => Promise<SubscriptionLanding>>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce(OFF);
    const user = userEvent.setup();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={ASK}
        unsubscribe={unsubscribe}
        resubscribe={vi.fn()}
        reread={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Unsubscribe" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText("Still subscribed")).toBeVisible();
    expect(
      screen.getByText("That didn't go through. Try again?"),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Stop run reminder emails?" }),
    ).toBeVisible();

    await user.click(retry);
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(
      await screen.findByRole("heading", {
        name: "Run reminder emails are off",
      }),
    ).toBeVisible();
  });

  it("keeps the browser's own submit from leaving the page", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={ASK}
        unsubscribe={vi.fn(() => Promise.resolve<SubscriptionLanding>(OFF))}
        resubscribe={vi.fn()}
        reread={vi.fn()}
      />,
    );
    let submitted: Event | undefined;
    document.addEventListener("submit", (event) => {
      submitted = event;
    });
    await user.click(screen.getByRole("button", { name: "Unsubscribe" }));
    expect(submitted?.defaultPrevented).toBe(true);
  });
});

describe("UnsubscribeLanding, a signed-out form: a lapsed session (Au7, D-155)", () => {
  it("carries nothing to log-in", async () => {
    carriedSince();
    await renderWithRouter(
      <UnsubscribeLanding
        landing={OFF}
        unsubscribe={vi.fn()}
        resubscribe={vi.fn()}
        reread={vi.fn()}
      />,
    );

    expect(carriedSince()).toEqual([undefined]);
  });
});
