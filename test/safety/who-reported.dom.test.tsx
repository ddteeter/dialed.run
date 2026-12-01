import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  WhoReported,
  type LoadReporters,
} from "../../src/modules/safety/review/components/WhoReported";

const NOTHING = z.null().parse(JSON.parse("null"));
const QUEUE = "01HZZZZZZZZZZZZZZZZZZZZZZQ";
const NOV_6 = Date.UTC(2026, 10, 6, 12) / 1000;

describe("WHO REPORTED (D-164, R-66)", () => {
  it("is folded, says opening it is logged, and asks for nothing yet", () => {
    const load = vi.fn<LoadReporters>();
    render(<WhoReported queueId={QUEUE} count={2} load={load} />);
    const fold = screen.getByRole("button", { name: /Who reported/u });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(fold).toHaveTextContent("Who reported · 2 ▸");
    expect(
      screen.getByText(
        "Folded. Opening it is logged. Never shown to the author.",
      ),
    ).toBeVisible();
    expect(load).not.toHaveBeenCalled();
  });

  it("reads the reporters when opened, by the row, and lists them", async () => {
    const user = userEvent.setup();
    const load = vi.fn<LoadReporters>().mockResolvedValue([
      { handle: "ada", reason: "spam", createdAt: NOV_6, note: NOTHING },
      {
        handle: NOTHING,
        reason: "harassment",
        createdAt: NOV_6,
        note: "The jacket's name is about my sister.",
      },
    ]);
    render(<WhoReported queueId={QUEUE} count={2} load={load} />);
    await user.click(screen.getByRole("button", { name: /Who reported/u }));
    expect(load).toHaveBeenCalledWith({ data: { queueId: QUEUE } });
    const fold = screen.getByRole("button", { name: /Who reported/u });
    await waitFor(() => {
      expect(fold).toHaveAttribute("aria-expanded", "true");
    });
    expect(fold).toHaveTextContent("Who reported · 2 ▾");
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toStrictEqual([
      "@ada · It's an ad, or it's spam · Nov 6",
      "A closed account · Harassment aimed at someone · Nov 6Their noteThe jacket's name is about my sister.",
    ]);
    // Only the reporter who wrote one has a note under their line.
    const notes = document.querySelectorAll("[data-part='reporter-note']");
    expect(notes).toHaveLength(1);
    // R62·350: THEIR NOTE, then the note in TYPE.small, SPACE[1] between.
    expect(notes[0]).toHaveClass("flex", "flex-col", "gap-1");
    const label = screen.getByText("Their note");
    expect(label.parentElement).toBe(notes[0]);
    expect(label).toHaveClass("font-mono", "text-mono-xs", "uppercase");
    expect(label).toHaveClass("text-label");
    const note = screen.getByText("The jacket's name is about my sister.");
    expect(note.parentElement).toBe(notes[0]);
    expect(label.nextElementSibling).toBe(note);
    expect(note).toHaveClass("text-small", "whitespace-pre-wrap");
    expect(screen.queryByText(/Folded\./u)).toBeNull();
  });

  it("reads once: a second press is the same look", async () => {
    const user = userEvent.setup();
    const load = vi.fn<LoadReporters>().mockResolvedValue([]);
    render(<WhoReported queueId={QUEUE} count={2} load={load} />);
    await user.click(screen.getByRole("button", { name: /Who reported/u }));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Who reported/u }),
      ).toHaveAttribute("aria-expanded", "true");
    });
    await user.click(screen.getByRole("button", { name: /Who reported/u }));
    expect(load).toHaveBeenCalledOnce();
  });

  it("stays folded, with a retry, when the read fails", async () => {
    const user = userEvent.setup();
    const load = vi
      .fn<LoadReporters>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce([
        { handle: "ada", reason: "spam", createdAt: NOV_6, note: NOTHING },
      ]);
    render(<WhoReported queueId={QUEUE} count={2} load={load} />);
    await user.click(screen.getByRole("button", { name: /Who reported/u }));
    const retry = await screen.findByRole("button", { name: /Try again/u });
    expect(screen.getByText(/Still folded/u)).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Who reported/u }),
    ).toHaveAttribute("aria-expanded", "false");
    await user.click(retry);
    expect(
      await screen.findByText("@ada · It's an ad, or it's spam · Nov 6"),
    ).toBeVisible();
  });
});
