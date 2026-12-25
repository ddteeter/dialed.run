import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StravaCallbackResult } from "../../src/modules/runs/strava/components/StravaCallbackResult";
import { renderWithRouter } from "./run-fixtures";

/**
 * The landing after Strava sends the runner back — a receipt in the panel
 * (round 22, item 23), in its shapes: connected, not connected, and full
 * (task 127, STR-6).
 */
function landing(
  result: { ok: true } | { ok: false; reason: string; full: boolean },
  isConfigured = true,
  from?: "onboarding",
) {
  return (
    <StravaCallbackResult
      result={result}
      from={from}
      configured={isConfigured}
    />
  );
}

const REFUSED = {
  ok: false as const,
  reason: "The user declined.",
  full: false,
};
const FULL = {
  ok: false as const,
  reason: "Strava is full for now.",
  full: true,
};

describe("StravaCallbackResult", () => {
  it("says it is connected and what that means, and continues to the connection", async () => {
    await renderWithRouter(landing({ ok: true }));

    expect(screen.getByRole("heading", { name: "Strava" })).toBeVisible();
    // Round 25: a run happened, we remind you, you add the file.
    const receipt = document.querySelector("[data-slot='receipt']");
    expect(
      [...(receipt?.children ?? [])].map((line) => line.textContent),
    ).toEqual([
      "Connected",
      "Strava connected.",
      "After each run, we’ll remind you to add it here. You upload the file (GPX, TCX or FIT) from your watch or a Strava export, then add what you wore.",
      "We don’t copy runs from Strava.",
    ]);
    expect(
      screen.getByRole("heading", { name: "Strava connected." }),
    ).toBeVisible();
    expect(receipt).toHaveClass("border", "border-ink");
    const pill = screen.getByRole("link", { name: "Continue" });
    expect(pill).toHaveAttribute("href", "/runs/strava");
    expectPill(pill);
    expect(screen.queryByRole("link", { name: "Try again" })).toBeNull();
  });

  it("says nothing changed when it did not connect, in R39's receipt with one pill", async () => {
    await renderWithRouter(landing(REFUSED));

    // D1-15: an outlined receipt with a mono kicker, as R39 draws it.
    const receipt = document.querySelector("[data-slot='receipt']");
    expect(receipt).toHaveClass("border", "border-ink", "p-4");
    expect(
      [...(receipt?.children ?? [])].map((line) => line.textContent),
    ).toEqual([
      "Not connected",
      "Strava didn’t connect. You can still add runs by uploading their files.",
    ]);
    expect(
      within(receipt as HTMLElement).getByText("Not connected"),
    ).toHaveClass("font-mono", "uppercase");
    // The reason is the server's diagnostic, not the runner's sentence.
    expect(screen.queryByText("The user declined.")).toBeNull();
    // Try again goes back to T1, where the Strava consent is read before
    // the official button — never straight to the OAuth redirect — and
    // says so, so T1 lands focus on its heading (round 39 #66).
    const pill = screen.getByRole("link", { name: "Try again" });
    expect(pill).toHaveAttribute("href", "/runs/strava?again=true");
    expectPill(pill);
    // One pill: the shell's tabs are the other ways on.
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(document.querySelector("[data-state='full']")).toBeNull();
  });

  it("goes back to P3's offer when the trip started there (round 39 #66)", async () => {
    await renderWithRouter(landing(REFUSED, true, "onboarding"));

    expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
      "href",
      "/onboarding/done?again=true",
    );
    expect(screen.queryByRole("link", { name: "Not now" })).toBeNull();
  });

  it("tells the eleventh runner Strava is full, and offers no Try again", async () => {
    await renderWithRouter(landing(FULL));

    const receipt = document.querySelector("[data-slot='receipt']");
    expect(receipt).toHaveAttribute("data-state", "full");
    expect(receipt).toHaveClass("border", "border-ink");
    expect(
      [...(receipt?.children ?? [])].map((line) => line.textContent),
    ).toEqual([
      "Strava is full",
      "Strava lets a new app connect only a few runners while it is reviewed, and dialed.run is at that limit.",
      "You can still add every run by uploading its file.",
    ]);
    // Trying again would only be refused again.
    expect(screen.queryByRole("link", { name: "Try again" })).toBeNull();
    expect(
      screen.queryByText(
        "Strava didn’t connect. You can still add runs by uploading their files.",
      ),
    ).toBeNull();
    const pill = screen.getByRole("link", { name: "Not now" });
    expect(pill).toHaveAttribute("href", "/runs");
    expectPill(pill);
  });

  it("offers no Try again where Strava is not configured — never a dead control", async () => {
    await renderWithRouter(landing(REFUSED, false));

    expect(
      screen.getByText(
        "Strava didn’t connect. You can still add runs by uploading their files.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("link", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("link", { name: "Not now" })).toHaveAttribute(
      "href",
      "/runs",
    );
  });
});

/**
R39's one action: an ink pill, the control height, the column's width.
*/
function expectPill(link: HTMLElement): void {
  expect(link).toHaveClass(
    "target",
    "min-h-control",
    "w-full",
    "rounded-pill",
    "bg-ink",
    "text-ground",
  );
}
