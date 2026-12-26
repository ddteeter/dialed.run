import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { BlockedRunners } from "../../src/modules/safety/reports/components/BlockedRunners";
import type { BlockedRunner } from "../../src/modules/safety/reports/blocks";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { bracketed } from "../ui/bracketed";

function runner(overrides: Partial<BlockedRunner> = {}): BlockedRunner {
  return {
    userId: "u-1",
    username: "j_holloway",
    blockedAt: 1_755_000_000,
    ...overrides,
  };
}

/**
A runner whose home zone is not yet known: their clock is UTC.
*/
const UTC_VIEWER = { homeZone: undefined };

describe("what the screen leads with", () => {
  it("explains blocking even when nobody is blocked", () => {
    render(
      <BlockedRunners viewer={UTC_VIEWER} blocked={[]} unblock={vi.fn()} />,
    );

    // The artboard is explicit that an empty list is the normal case, so
    // the explanation is the body of the screen rather than help text
    // hanging off a roster.
    expect(
      screen.getByRole("heading", { name: /what blocking does/i }),
    ).toBeInTheDocument();
    // Round 22, item 21: one line, no brackets.
    expect(screen.getByText("You haven't blocked anyone.")).toBeInTheDocument();
    expect(screen.queryByText(/That's normal/u)).toBeNull();
    // Nothing has happened yet, so the one status region is silent.
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
  });

  it("promises both directions, because one row means both", () => {
    render(
      <BlockedRunners viewer={UTC_VIEWER} blocked={[]} unblock={vi.fn()} />,
    );

    expect(
      screen.getByText(/can't see your shared runs or your closet/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/won't see them in the feed or in search/),
    ).toBeInTheDocument();
  });

  it("keeps the anonymous-conditions carve-out, which is a claim about the code", () => {
    render(
      <BlockedRunners viewer={UTC_VIEWER} blocked={[]} unblock={vi.fn()} />,
    );

    // Nothing in blocks.ts is imported by the consensus path, and
    // blocks.test.ts pins that from the outside. This copy is the promise
    // that behaviour makes to a runner, so it is pinned too.
    expect(
      screen.getByText(
        /verdicts count in anonymous\s+totals, which never show names/,
      ),
    ).toBeInTheDocument();
  });

  it("says blocking is quiet", () => {
    render(
      <BlockedRunners viewer={UTC_VIEWER} blocked={[]} unblock={vi.fn()} />,
    );
    expect(
      screen.getByText(/not told\. Blocking is quiet/),
    ).toBeInTheDocument();
    // The tinted closing note, its first sentence back (P3-10).
    const note = screen.getByText(/Nobody else can see this list/);
    expect(note).toHaveTextContent(
      "Unblocking takes effect immediately and doesn't re-follow anyone. Nobody else can see this list.",
    );
    expect(note).toHaveAttribute("data-part", "blocked-note");
    expect(note).toHaveClass("bg-tint");
  });

  it("draws the explanation as W2's card, each tag hanging in its own column (B-01)", () => {
    render(
      <BlockedRunners viewer={UTC_VIEWER} blocked={[]} unblock={vi.fn()} />,
    );
    const card = screen
      .getByRole("heading", { name: /what blocking does/i })
      .closest("section");
    expect(card).toHaveAttribute("data-part", "blocking-explained");
    expect(card).toHaveClass("border", "rounded-card");
    const lines = within(card ?? document.body).getAllByRole("listitem");
    expect(
      lines.map((line) => line.firstElementChild?.textContent),
    ).toStrictEqual(["[blocked]", "[blocked]", "[still]"]);
    for (const line of lines) {
      expect(line).toHaveClass("grid");
    }
    // The words sit in the second column, apart from the tag.
    expect(lines[0]?.lastElementChild).toHaveTextContent(
      /^They can't see your shared runs/u,
    );
  });
});

describe("the roster", () => {
  it("counts and names who is blocked", () => {
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner(), runner({ userId: "u-2", username: "gearfiend22" })]}
        unblock={vi.fn()}
      />,
    );

    expect(screen.getByText(bracketed("2 blocked"))).toBeInTheDocument();
    expect(screen.getByText("@j_holloway")).toBeInTheDocument();
    expect(screen.getByText("@gearfiend22")).toBeInTheDocument();
  });

  it("reads the blocked day on the runner's home clock, as every date is (R57·259d, #677)", () => {
    // 1_755_000_000 is Aug 12 at noon UTC, and already Aug 13 at UTC+14.
    render(
      <BlockedRunners
        viewer={{ homeZone: "Pacific/Kiritimati" }}
        blocked={[runner()]}
        unblock={vi.fn()}
      />,
    );
    expect(screen.getByText("Blocked Aug 13")).toBeVisible();
    expect(screen.queryByText("Blocked Aug 12")).toBeNull();
  });

  it("draws each runner as W2's card row: bold handle, the day blocked, an outlined pill (B-01, P3-10)", () => {
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner()]}
        unblock={vi.fn()}
      />,
    );
    const handle = screen.getByText("@j_holloway");
    // Truncates rather than pushing Unblock off a phone (P3-09).
    expect(handle).toHaveClass("font-bold", "truncate");
    expect(handle.parentElement).toHaveClass("min-w-0", "flex-1");
    // 1_755_000_000 is Aug 12 (UTC).
    expect(screen.getByText("Blocked Aug 12")).toHaveClass("font-mono");
    const row = handle.closest("li");
    expect(row).toHaveAttribute("data-part", "blocked-row");
    expect(row).toHaveClass("bg-panel", "border", "rounded-card");
    const unblock = screen.getByRole("button", { name: "Unblock" });
    expect(unblock).toHaveClass("rounded-pill", "border", "shrink-0");
    // The hairline pill, as every secondary is (R58·308).
    expect(unblock).toHaveClass("border-hairline", "dark:border-hairline-2");
    expect(unblock).not.toHaveClass("border-ink");
    // At rest the pill holds its word alone, so it is as wide as UNBLOCK
    // with equal padding, not the width of "[ Unblocking ]" (#698
    // R2-AUTH-01).
    expect(unblock.textContent).toBe("Unblock");
    expect(unblock.querySelector(".grid")).toBeNull();
  });

  it("names a runner who has no display name without leaving a gap", () => {
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner({ username: undefined })]}
        unblock={vi.fn()}
      />,
    );
    expect(screen.getByText("A runner")).toBeInTheDocument();
  });

  it("unblocks immediately and without a confirmation step", async () => {
    const user = userEvent.setup();
    const unblock = vi.fn().mockResolvedValue({});
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner()]}
        unblock={unblock}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Unblock" }));

    // "Unblocking takes effect immediately" — so no dialog, no undo toast.
    // Both would imply the action is heavier than it is.
    // Held to the block as listed (#1405).
    expect(unblock).toHaveBeenCalledWith({
      data: { userId: "u-1", blockedAt: 1_755_000_000 },
    });
    await waitFor(() => {
      expect(screen.queryByText("@j_holloway")).not.toBeInTheDocument();
    });
    expect(screen.getByText(bracketed("0 blocked"))).toBeInTheDocument();
  });

  it("removes only the one unblocked", async () => {
    const user = userEvent.setup();
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner(), runner({ userId: "u-2", username: "gearfiend22" })]}
        unblock={vi.fn().mockResolvedValue({})}
      />,
    );

    const [first] = screen.getAllByRole("button", { name: "Unblock" });
    if (!first) throw new Error("no unblock buttons rendered");
    await user.click(first);

    await waitFor(() => {
      expect(screen.queryByText("@j_holloway")).not.toBeInTheDocument();
    });
    expect(screen.getByText("@gearfiend22")).toBeInTheDocument();
  });
});

describe("Unblock held to the block it listed (#1405)", () => {
  it("says the block changed since the page loaded, keeps the row, and reads the page again", async () => {
    const user = userEvent.setup();
    const unblock = vi.fn().mockRejectedValue(changedSinceLoaded());
    const onStale = vi.fn();
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner()]}
        unblock={unblock}
        onStale={onStale}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Unblock" }));

    const row = await screen.findByText("Still blocked");
    expect(row.closest("li")).toHaveTextContent(
      "This changed since the page loaded.",
    );
    expect(screen.getByText("@j_holloway")).toBeInTheDocument();
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it("reads nothing again for a failure that is not a refusal", async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner()]}
        unblock={vi.fn().mockRejectedValue(new Error("D1 down"))}
        onStale={onStale}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Unblock" }));

    await screen.findByText("Still blocked");
    expect(onStale).not.toHaveBeenCalled();
  });
});

describe("Unblock as a control that can fail (round 22, item 21)", () => {
  it("waits behind [ Unblocking ], keeping the row until the server says yes", async () => {
    const user = userEvent.setup();
    const answer = Promise.withResolvers<unknown>();
    const unblock = vi.fn().mockReturnValue(answer.promise);
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner()]}
        unblock={unblock}
      />,
    );

    const button = screen.getByRole("button", { name: "Unblock" });
    await user.click(button);

    // Not optimistic: the row is still here, the button is busy and still
    // a live control, and its label breathes.
    expect(screen.getByText("@j_holloway")).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toHaveAttribute("disabled");
    expect(button).toHaveTextContent("Unblocking");
    expect(button.querySelectorAll(".breathe")).toHaveLength(2);
    // The pill hugs whichever word it says (#698 R2-AUTH-01): in flight it
    // says only "[Unblocking]", with no hidden resting word beside it.
    expect(button.textContent).toBe("[Unblocking]");

    // A second press while it waits sends nothing more.
    await user.click(button);
    expect(unblock).toHaveBeenCalledTimes(1);

    answer.resolve({});
    await waitFor(() => {
      expect(screen.queryByText("@j_holloway")).not.toBeInTheDocument();
    });
  });

  it("keeps the row on failure, with a band inside it that says Still blocked", async () => {
    const user = userEvent.setup();
    const unblock = vi.fn().mockRejectedValue(new Error("D1 down"));
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner(), runner({ userId: "u-2", username: "gearfiend22" })]}
        unblock={unblock}
      />,
    );

    const [first] = screen.getAllByRole("button", { name: "Unblock" });
    if (!first) throw new Error("no unblock buttons rendered");
    await user.click(first);

    const band = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        "[data-part='failure-band']",
      );
      expect(found).not.toBeNull();
      return found;
    });
    // Inside the row that failed, not the other one and not the page.
    const row = screen.getByText("@j_holloway").closest("li");
    expect(row).toContainElement(band);
    expect(screen.getByText("@gearfiend22").closest("li")).not.toContainElement(
      band,
    );
    expect(band).toHaveTextContent("Still blocked");
    expect(band).toHaveTextContent("We had a problem on our end.");
    expect(screen.getByText(bracketed("2 blocked"))).toBeInTheDocument();
    // The one status region says it once.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Still blocked. We had a problem on our end.",
    );
  });

  it("tries again from the band, and the row leaves when that works", async () => {
    const user = userEvent.setup();
    const unblock = vi
      .fn()
      .mockRejectedValueOnce(new Error("D1 down"))
      .mockResolvedValueOnce({});
    render(
      <BlockedRunners
        viewer={UTC_VIEWER}
        blocked={[runner()]}
        unblock={unblock}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Unblock" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.queryByText("@j_holloway")).not.toBeInTheDocument();
    });
    expect(unblock).toHaveBeenCalledTimes(2);
    expect(unblock).toHaveBeenLastCalledWith({
      data: { userId: "u-1", blockedAt: 1_755_000_000 },
    });
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
  });
});
