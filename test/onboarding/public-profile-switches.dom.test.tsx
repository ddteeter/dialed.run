import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  HandleForm,
  type Claim,
} from "../../src/modules/account/handles/components/HandleForm";
import type { HandleClaim } from "../../src/modules/account/handles/username";
import {
  NO_HANDLE_LINE,
  type PickUsernameForm,
} from "../../src/modules/onboarding/components/PickUsername";
import {
  publicProfileLine,
  PublicProfileSwitches,
} from "../../src/modules/onboarding/components/PublicProfileSwitches";
import { SettingsSectionPage } from "../../src/modules/onboarding/components/SettingsSubPage";
import type { PublicProfilePress } from "../../src/modules/onboarding/inputs";
import type { CurrentSettings } from "../../src/modules/onboarding/profile";
import type { PublicProfileState } from "../../src/modules/onboarding/public-profile";
import { noCalibration } from "./no-calibration";

/**
 * Settings › Privacy's PUBLIC PROFILE group (D-151; round 41 #86b).
 */
async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({
      initialEntries: ["/onboarding/settings/sharing"],
    }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

const OFF_LINE =
  "Off. Anyone signed out who opens app.dialed.run/@maya_runs sees nothing. Public runs still open from their own links.";
const ON_LINE =
  "Anyone can see your public runs at app.dialed.run/@maya_runs. No account needed.";
const CLOSET_LINE =
  "Pieces in use, shoe mileage and retired pieces, on your public profile. Never notes, or what you marked too much or not enough.";
const MOVED = "New runs now default to Shared.";

function state(overrides: Partial<PublicProfileState>): PublicProfileState {
  return {
    publicProfile: false,
    publicCloset: false,
    defaultAudience: "runners",
    revisions: { publicProfile: 0, publicCloset: 0, defaultAudience: 0 },
    ...overrides,
  };
}

function switches(
  props: Partial<Parameters<typeof PublicProfileSwitches>[0]> = {},
) {
  return (
    <PublicProfileSwitches
      publicProfile={false}
      publicCloset={false}
      handle="maya_runs"
      notice={undefined}
      revisions={{ publicProfile: 0, publicCloset: 0 }}
      save={vi.fn()}
      onSaved={vi.fn()}
      {...props}
    />
  );
}

describe("the PUBLIC PROFILE switches", () => {
  it("are off by default, say so with the runner's own address, and hide Show my closet", () => {
    render(switches());
    const profile = screen.getByRole("switch", { name: "Public profile" });
    expect(profile).not.toBeChecked();
    expect(profile).toHaveAccessibleDescription(OFF_LINE);
    expect(screen.getByText(OFF_LINE)).toHaveClass(
      "m-0",
      "text-small",
      "text-muted",
    );
    expect(screen.queryByRole("switch", { name: "Show my closet" })).toBeNull();
    expect(screen.queryByText(CLOSET_LINE)).toBeNull();
  });

  it("show Show my closet under a public profile, with its line, as saved", () => {
    render(switches({ publicProfile: true, publicCloset: true }));
    const profile = screen.getByRole("switch", { name: "Public profile" });
    expect(profile).toBeChecked();
    expect(profile).toHaveAccessibleDescription(ON_LINE);
    const closet = screen.getByRole("switch", { name: "Show my closet" });
    expect(closet).toBeChecked();
    // Each field by the column it saves.
    expect(profile).toHaveAttribute("name", "publicProfile");
    expect(closet).toHaveAttribute("name", "publicCloset");
    expect(closet).toHaveAccessibleDescription(CLOSET_LINE);
    expect(screen.getByText(CLOSET_LINE)).toHaveClass(
      "m-0",
      "text-small",
      "text-muted",
    );
  });

  it("name the runner's address in both lines", () => {
    expect(publicProfileLine(false, "maya_runs")).toBe(OFF_LINE);
    expect(publicProfileLine(true, "maya_runs")).toBe(ON_LINE);
  });

  it("take no focus on arrival unless they were just unlocked", () => {
    render(switches());
    expect(
      screen.getByRole("switch", { name: "Public profile" }),
    ).not.toHaveFocus();
  });

  it("save each switch on its own, and hand the saved state up", async () => {
    const user = userEvent.setup();
    const saved = state({ publicProfile: true });
    const save = vi.fn().mockResolvedValue(saved);
    const onSaved = vi.fn();
    const { rerender } = render(switches({ save, onSaved }));

    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    expect(save).toHaveBeenCalledWith({
      data: { publicProfile: true, seenRevision: 0 },
    });
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith(saved);
    });

    rerender(switches({ save, onSaved, publicProfile: true }));
    await user.click(screen.getByRole("switch", { name: "Show my closet" }));
    expect(save).toHaveBeenLastCalledWith({
      data: { publicCloset: true, seenRevision: 0 },
    });

    rerender(
      switches({ save, onSaved, publicProfile: true, publicCloset: true }),
    );
    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    expect(save).toHaveBeenLastCalledWith({
      data: { publicProfile: false, seenRevision: 0 },
    });
  });

  it("are read-only while a save is in flight, the pressed one showing the press (Design 382)", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<PublicProfileState>();
    const save = vi.fn(() => pending.promise);
    const { rerender } = render(switches({ save, publicProfile: true }));
    const profile = screen.getByRole("switch", { name: "Public profile" });
    const closet = screen.getByRole("switch", { name: "Show my closet" });
    expect(profile).not.toHaveAttribute("readonly");

    await user.click(closet);
    expect(profile).toHaveAttribute("readonly");
    expect(closet).toHaveAttribute("readonly");
    // The switch moves as it is pressed; the other keeps its saved state.
    expect(closet).toBeChecked();
    expect(profile).toBeChecked();
    expect(screen.queryByText("Saved")).toBeNull();
    pending.resolve(state({ publicProfile: true, publicCloset: true }));
    rerender(switches({ save, publicProfile: true, publicCloset: true }));
    await waitFor(() => {
      expect(closet).not.toHaveAttribute("readonly");
    });
    expect(closet).toBeChecked();
  });

  it("show the profile's press, while the line under it keeps the saved state", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<PublicProfileState>();
    render(switches({ save: vi.fn(() => pending.promise) }));
    const profile = screen.getByRole("switch", { name: "Public profile" });

    await user.click(profile);
    expect(profile).toBeChecked();
    expect(screen.getByText(OFF_LINE)).toBeVisible();
    expect(screen.queryByText(ON_LINE)).toBeNull();
  });

  it("say Not changed when a save fails, flip the switch back, and tag it NOT SAVED (Design 382)", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const failing = Promise.withResolvers<PublicProfileState>();
    render(switches({ save: vi.fn(() => failing.promise), onSaved }));
    const profile = screen.getByRole("switch", { name: "Public profile" });
    await user.click(profile);
    expect(profile).toBeChecked();
    failing.reject(new Error("D1"));
    expect(await screen.findByText("Not changed")).toBeVisible();
    expect(profile).not.toBeChecked();
    expect(onSaved).not.toHaveBeenCalled();
    const tag = screen.getByText("Not saved");
    expect(profile.closest("label")).toContainElement(tag);
    expect(tag).toHaveAttribute("aria-hidden", "true");
    expect(tag).toHaveClass("text-ink");
    // For the eye only: the switch is still named by its label alone.
    expect(
      screen.getByRole("switch", { name: "Public profile" }),
    ).toBeInTheDocument();
  });

  it("tag SAVED beside the switch that saved, and move the tag to the next one pressed", async () => {
    const user = userEvent.setup();
    const save = vi.fn(({ data }: { data: PublicProfilePress }) =>
      Promise.resolve(
        state(
          "publicCloset" in data
            ? { publicProfile: true, publicCloset: data.publicCloset }
            : { publicProfile: data.publicProfile },
        ),
      ),
    );
    render(switches({ save, publicProfile: true }));
    const profile = screen.getByRole("switch", { name: "Public profile" });
    const closet = screen.getByRole("switch", { name: "Show my closet" });

    await user.click(closet);
    const saved = await screen.findByText("Saved");
    expect(closet.closest("label")).toContainElement(saved);
    expect(saved).toHaveClass("text-dialed-text");
    expect(saved).toHaveAttribute("aria-hidden", "true");
    // The switch stays its row's last child, the tag just before it.
    expect(closet.closest("label")?.lastElementChild).toBe(closet);

    await user.click(profile);
    await waitFor(() => {
      expect(profile.closest("label")).toContainElement(
        screen.getByText("Saved"),
      );
    });
    expect(screen.getAllByText("Saved")).toHaveLength(1);
  });

  it("show the caller's notice, in ink, and nothing without one", () => {
    const { container, rerender } = render(switches());
    expect(screen.queryByText(MOVED)).toBeNull();
    // Not even an empty line: the profile's own line is the only one.
    expect(container.querySelectorAll("p")).toHaveLength(1);
    rerender(switches({ notice: MOVED }));
    expect(screen.getByText(MOVED)).toHaveClass(
      "m-0",
      "text-small",
      "text-ink",
    );
  });
});

const PUBLIC_DEFAULT: CurrentSettings = {
  thermalLevel: 0,
  tempUnit: "f",
  distanceUnit: "mi",
  defaultAudience: "world",
  countInTotals: true,
  publicProfile: true,
  publicCloset: true,
  username: "maya_runs",
  place: undefined,
  revisions: {
    countInTotals: 0,
    publicProfile: 0,
    publicCloset: 0,
    defaultAudience: 0,
  },
};

function privacy(
  current: CurrentSettings,
  savePublicProfile: Parameters<
    typeof SettingsSectionPage
  >[0]["savePublicProfile"],
  saveSharing: Parameters<typeof SettingsSectionPage>[0]["saveSharing"] = vi
    .fn()
    .mockResolvedValue({ revision: 1 }),
  pickUsername: PickUsernameForm = vi.fn(),
) {
  return (
    <SettingsSectionPage
      section="sharing"
      current={current}
      isVerified
      saveUnits={vi.fn()}
      saveSharing={saveSharing}
      saveCountInTotals={vi.fn()}
      savePublicProfile={savePublicProfile}
      pickUsername={pickUsername}
      markPrivacySeen={() => Promise.resolve()}
      calibrate={noCalibration()}
    />
  );
}

function newRuns() {
  return screen.getByRole("group", { name: "Who sees new runs" });
}

function checkedRow() {
  return within(newRuns())
    .getAllByRole("radio")
    .find((radio) => radio instanceof HTMLInputElement && radio.checked)
    ?.getAttribute("value");
}

function rowValues() {
  return within(newRuns())
    .getAllByRole("radio")
    .map((radio) => radio.getAttribute("value"));
}

describe("Privacy with the PUBLIC PROFILE group (round 41 #86b)", () => {
  it("says Saved. in the page's one status region, though NEW RUNS starts again as the profile saves (D-185)", async () => {
    const user = userEvent.setup();
    const save = vi
      .fn()
      .mockResolvedValue(
        state({ publicCloset: true, defaultAudience: "runners" }),
      );
    await renderWithRouter(privacy(PUBLIC_DEFAULT, save));
    // One region for the form and both switch groups (rule 08).
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await user.click(screen.getByRole("switch", { name: "Public profile" }));

    // NEW RUNS is keyed by the profile, so it mounted again here; its
    // empty first status must not have wiped the switch's.
    await waitFor(() => {
      expect(rowValues()).toStrictEqual(["private", "runners"]);
    });
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent(/^Saved\.$/u);
    // A save that landed leaves no failure behind it.
    expect(screen.queryByText("Not changed")).toBeNull();
    expect(document.querySelector("[data-part='control-failure']")).toBeNull();
  });

  it("says the latest of the form's and the switches' outcomes in that one region", async () => {
    const user = userEvent.setup();
    const saveTotals = vi
      .fn()
      .mockResolvedValueOnce({ countInTotals: false, revision: 1 })
      .mockRejectedValueOnce(new Error("D1 down"));
    await renderWithRouter(
      <SettingsSectionPage
        section="sharing"
        current={PUBLIC_DEFAULT}
        isVerified
        saveUnits={vi.fn()}
        saveSharing={vi.fn().mockResolvedValue({ revision: 1 })}
        saveCountInTotals={saveTotals}
        savePublicProfile={vi.fn()}
        pickUsername={vi.fn()}
        markPrivacySeen={() => Promise.resolve()}
        calibrate={noCalibration()}
      />,
    );
    const status = screen.getByRole("status");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(status).toHaveTextContent(/^Privacy saved\.$/u);
    });

    const counted = screen.getByRole("switch", {
      name: "Count my runs in anonymous totals",
    });
    await user.click(counted);
    await waitFor(() => {
      expect(status).toHaveTextContent(/^Saved\.$/u);
    });
    expect(counted).not.toBeChecked();

    await user.click(counted);
    await waitFor(() => {
      expect(status).toHaveTextContent(
        /^Not changed\. We had a problem on our end\.$/u,
      );
    });
    expect(counted).not.toBeChecked();
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("draws one SAVED for the page, beside the switch flipped last (Design 382)", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <SettingsSectionPage
        section="sharing"
        current={PUBLIC_DEFAULT}
        isVerified
        saveUnits={vi.fn()}
        saveSharing={vi.fn().mockResolvedValue({ revision: 1 })}
        saveCountInTotals={vi
          .fn()
          .mockResolvedValue({ countInTotals: false, revision: 1 })}
        savePublicProfile={vi
          .fn()
          .mockResolvedValue(state({ defaultAudience: "runners" }))}
        pickUsername={vi.fn()}
        markPrivacySeen={() => Promise.resolve()}
        calibrate={noCalibration()}
      />,
    );
    const counted = screen.getByRole("switch", {
      name: "Count my runs in anonymous totals",
    });
    await user.click(counted);
    expect(counted.closest("label")).toContainElement(
      await screen.findByText("Saved"),
    );

    const profile = screen.getByRole("switch", { name: "Public profile" });
    await user.click(profile);
    await waitFor(() => {
      expect(
        screen.getByRole("switch", { name: "Public profile" }).closest("label"),
      ).toContainElement(screen.getByText("Saved"));
    });
    expect(screen.getAllByText("Saved")).toHaveLength(1);
    expect(counted.closest("label")).not.toContainElement(
      screen.getByText("Saved"),
    );
    // The region still says it, once.
    expect(screen.getByRole("status")).toHaveTextContent(/^Saved\.$/u);
  });

  it("gives the tag back to a switch whose Try again lands after another flipped", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <SettingsSectionPage
        section="sharing"
        current={PUBLIC_DEFAULT}
        isVerified
        saveUnits={vi.fn()}
        saveSharing={vi.fn().mockResolvedValue({ revision: 1 })}
        saveCountInTotals={vi
          .fn()
          .mockRejectedValueOnce(new Error("D1 down"))
          .mockResolvedValueOnce({ countInTotals: false, revision: 1 })}
        savePublicProfile={vi
          .fn()
          .mockResolvedValue(state({ defaultAudience: "runners" }))}
        pickUsername={vi.fn()}
        markPrivacySeen={() => Promise.resolve()}
        calibrate={noCalibration()}
      />,
    );
    const counted = screen.getByRole("switch", {
      name: "Count my runs in anonymous totals",
    });
    await user.click(counted);
    expect(await screen.findByText("Not saved")).toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    await screen.findByText("Saved");
    expect(screen.queryByText("Not saved")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(counted.closest("label")).toContainElement(
        screen.getByText("Saved"),
      );
    });
    expect(screen.getAllByText("Saved")).toHaveLength(1);
  });

  it("moves a PUBLIC default to SHARED when the profile goes off, and says so", async () => {
    const user = userEvent.setup();
    const save = vi
      .fn()
      .mockResolvedValue(
        state({ publicCloset: true, defaultAudience: "runners" }),
      );
    await renderWithRouter(privacy(PUBLIC_DEFAULT, save));
    expect(rowValues()).toStrictEqual(["private", "runners", "world"]);
    expect(screen.getByRole("radio", { name: "Public" })).toBeChecked();
    expect(screen.queryByText(MOVED)).toBeNull();

    await user.click(screen.getByRole("switch", { name: "Public profile" }));

    expect(await screen.findByText(MOVED)).toBeVisible();
    expect(rowValues()).toStrictEqual(["private", "runners"]);
    expect(screen.getByRole("radio", { name: "Shared" })).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Public profile" }),
    ).not.toBeChecked();
    expect(screen.queryByRole("switch", { name: "Show my closet" })).toBeNull();
  });

  it("says nothing moved when the default was not PUBLIC", async () => {
    const user = userEvent.setup();
    const save = vi
      .fn()
      .mockResolvedValue(state({ defaultAudience: "private" }));
    await renderWithRouter(
      privacy({ ...PUBLIC_DEFAULT, defaultAudience: "private" }, save),
    );
    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    await waitFor(() => {
      expect(rowValues()).toStrictEqual(["private", "runners"]);
    });
    expect(screen.getByRole("radio", { name: "Private" })).toBeChecked();
    expect(screen.queryByText(MOVED)).toBeNull();
  });

  it("clears the notice at the next switch, and offers PUBLIC again once the profile is back on", async () => {
    const user = userEvent.setup();
    const save = vi
      .fn()
      .mockResolvedValueOnce(state({ defaultAudience: "runners" }))
      .mockResolvedValueOnce(
        state({ publicProfile: true, defaultAudience: "runners" }),
      );
    await renderWithRouter(privacy(PUBLIC_DEFAULT, save));
    const profile = screen.getByRole("switch", { name: "Public profile" });

    await user.click(profile);
    await screen.findByText(MOVED);
    await user.click(profile);

    await waitFor(() => {
      expect(rowValues()).toStrictEqual(["private", "runners", "world"]);
    });
    expect(screen.queryByText(MOVED)).toBeNull();
    expect(screen.getByRole("radio", { name: "Shared" })).toBeChecked();
  });

  it("starts NEW RUNS from the default it last saved when the rows change", async () => {
    // The form is keyed by the profile's state; a save of its own must
    // be what it starts again from, not the default the page loaded with.
    const user = userEvent.setup();
    const save = vi
      .fn()
      .mockResolvedValue(
        state({ publicProfile: true, defaultAudience: "private" }),
      );
    const saveSharing = vi.fn().mockResolvedValue({ revision: 1 });
    await renderWithRouter(
      privacy(
        {
          ...PUBLIC_DEFAULT,
          defaultAudience: "runners",
          publicProfile: false,
          publicCloset: false,
        },
        save,
        saveSharing,
      ),
    );
    await user.click(screen.getByRole("radio", { name: "Private" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveSharing).toHaveBeenCalledWith({
        data: { defaultAudience: "private", seenRevision: 0 },
      });
    });

    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    await waitFor(() => {
      expect(rowValues()).toStrictEqual(["private", "runners", "world"]);
    });
    expect(screen.getByRole("radio", { name: "Private" })).toBeChecked();
    expect(screen.queryByText(MOVED)).toBeNull();
  });

  it("keeps the default where it was when a sharing save fails", async () => {
    const user = userEvent.setup();
    const save = vi
      .fn()
      .mockResolvedValue(
        state({ publicProfile: true, defaultAudience: "runners" }),
      );
    const saveSharing = vi.fn().mockRejectedValue(new Error("D1"));
    await renderWithRouter(
      privacy(
        { ...PUBLIC_DEFAULT, defaultAudience: "runners", publicProfile: false },
        save,
        saveSharing,
      ),
    );
    await user.click(screen.getByRole("radio", { name: "Private" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Nothing saved")).toBeVisible();

    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    await waitFor(() => {
      expect(rowValues()).toStrictEqual(["private", "runners", "world"]);
    });
    expect(screen.getByRole("radio", { name: "Shared" })).toBeChecked();
  });

  it("names the runner's handle in the profile's line", async () => {
    await renderWithRouter(privacy(PUBLIC_DEFAULT, vi.fn()));
    expect(
      screen.getByRole("switch", { name: "Public profile" }),
    ).toHaveAccessibleDescription(ON_LINE);
  });

  it("says nothing moved when a switch leaves a PUBLIC default where it was", async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockResolvedValue(
      state({
        publicProfile: true,
        publicCloset: false,
        defaultAudience: "world",
      }),
    );
    await renderWithRouter(privacy(PUBLIC_DEFAULT, save));
    await user.click(screen.getByRole("switch", { name: "Show my closet" }));
    await waitFor(() => {
      expect(
        screen.getByRole("switch", { name: "Show my closet" }),
      ).not.toBeChecked();
    });
    expect(screen.queryByText(MOVED)).toBeNull();
  });

  it("says nothing moved when the default changed but was never PUBLIC", async () => {
    // A default changed in another tab comes back with the switch; only
    // PUBLIC going to SHARED is this switch's doing.
    const user = userEvent.setup();
    const save = vi
      .fn()
      .mockResolvedValue(state({ defaultAudience: "runners" }));
    await renderWithRouter(
      privacy({ ...PUBLIC_DEFAULT, defaultAudience: "private" }, save),
    );
    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    await waitFor(() => {
      expect(screen.getByRole("radio", { name: "Shared" })).toBeChecked();
    });
    expect(screen.queryByText(MOVED)).toBeNull();
  });

  it("knows a PUBLIC default saved on the page, so turning the profile off says it moved", async () => {
    const user = userEvent.setup();
    const save = vi
      .fn()
      .mockResolvedValue(state({ defaultAudience: "runners" }));
    const saveSharing = vi.fn().mockResolvedValue({ revision: 1 });
    await renderWithRouter(
      privacy(
        { ...PUBLIC_DEFAULT, defaultAudience: "runners" },
        save,
        saveSharing,
      ),
    );
    await user.click(screen.getByRole("radio", { name: "Public" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveSharing).toHaveBeenCalledWith({
        data: { defaultAudience: "world", seenRevision: 0 },
      });
    });

    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    expect(await screen.findByText(MOVED)).toBeVisible();
  });
});

/**
The refusal's words, read when a test runs, not while the file is collected (#1844).
*/
function changedMessage(): string {
  return changedSinceLoaded().message;
}

/**
A save the server refuses, as a press held to an old revision is.
*/
function refused() {
  return vi.fn().mockRejectedValue(changedSinceLoaded());
}

/**
A save that fails on our end, not a refusal.
*/
function downed() {
  return vi.fn().mockRejectedValue(new Error("D1 down"));
}

describe("the PUBLIC PROFILE switches, held to their revisions (design 321)", () => {
  it("send each switch's own revision", async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockResolvedValue(state({ publicProfile: true }));
    render(
      switches({
        save,
        publicProfile: true,
        revisions: { publicProfile: 4, publicCloset: 7 },
      }),
    );

    await user.click(screen.getByRole("switch", { name: "Show my closet" }));
    expect(save).toHaveBeenLastCalledWith({
      data: { publicCloset: true, seenRevision: 7 },
    });
    await screen.findByText("Saved");
    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    expect(save).toHaveBeenLastCalledWith({
      data: { publicProfile: false, seenRevision: 4 },
    });
  });

  it("try again with the revision the press was made at, though the page was read since", async () => {
    const user = userEvent.setup();
    const save = downed();
    const { rerender } = render(
      switches({ save, revisions: { publicProfile: 4, publicCloset: 7 } }),
    );

    await user.click(screen.getByRole("switch", { name: "Public profile" }));
    await screen.findByText("Not changed");
    rerender(
      switches({ save, revisions: { publicProfile: 8, publicCloset: 9 } }),
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith({
      data: { publicProfile: true, seenRevision: 4 },
    });
  });

  it("ask the page to read itself again on a refusal, and band its cause with no Try again", async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    const onSaved = vi.fn();
    render(
      switches({
        save: refused(),
        onSaved,
        onStale,
      }),
    );

    await user.click(screen.getByRole("switch", { name: "Public profile" }));

    const cause = await screen.findByText(changedMessage());
    expect(cause.closest("[data-part='failure-band']")).toHaveTextContent(
      /^Not changed/u,
    );
    expect(onStale).toHaveBeenCalledOnce();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("do not ask for a read on a failure that is not a refusal", async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    render(
      switches({
        save: downed(),
        onStale,
      }),
    );

    await user.click(screen.getByRole("switch", { name: "Public profile" }));

    expect(await screen.findByText("Not changed")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(onStale).not.toHaveBeenCalled();
  });
});

/**
Privacy as loaded with its own revision for every control.
*/
const HELD: CurrentSettings = {
  ...PUBLIC_DEFAULT,
  revisions: {
    countInTotals: 1,
    publicProfile: 2,
    publicCloset: 3,
    defaultAudience: 4,
  },
};

type SaveSharing = Parameters<typeof SettingsSectionPage>[0]["saveSharing"];
type SaveProfile = Parameters<
  typeof SettingsSectionPage
>[0]["savePublicProfile"];
type SaveTotals = Parameters<
  typeof SettingsSectionPage
>[0]["saveCountInTotals"];

/**
 * Privacy whose loaded settings a button replaces, as the page's re-read
 * after a refused press does.
 */
function ReadablePrivacy({
  first,
  reread,
  saves,
  onStale,
}: Readonly<{
  first: CurrentSettings;
  reread: CurrentSettings;
  saves: {
    sharing: SaveSharing;
    profile: SaveProfile;
    totals: SaveTotals;
  };
  onStale?: () => void;
}>): ReactElement {
  const [current, setCurrent] = useState(first);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setCurrent(reread);
        }}
      >
        Read again
      </button>
      <SettingsSectionPage
        section="sharing"
        current={current}
        isVerified
        saveUnits={vi.fn()}
        saveSharing={saves.sharing}
        saveCountInTotals={saves.totals}
        savePublicProfile={saves.profile}
        onStale={onStale}
        pickUsername={vi.fn()}
        markPrivacySeen={() => Promise.resolve()}
        calibrate={noCalibration()}
      />
    </>
  );
}

function sharingSave() {
  return vi.fn<SaveSharing>().mockResolvedValue({ revision: 10 });
}

function totalsSave() {
  return vi.fn<SaveTotals>((input) =>
    Promise.resolve({
      countInTotals: input.data.countInTotals,
      revision: input.data.seenRevision + 1,
    }),
  );
}

async function renderPrivacy(
  props: Partial<Parameters<typeof ReadablePrivacy>[0]> & {
    saves: Parameters<typeof ReadablePrivacy>[0]["saves"];
  },
) {
  await renderWithRouter(
    <ReadablePrivacy first={HELD} reread={HELD} {...props} />,
  );
}

function profileSwitch() {
  return screen.getByRole("switch", { name: "Public profile" });
}

function closetSwitch() {
  return screen.getByRole("switch", { name: "Show my closet" });
}

function totalsSwitch() {
  return screen.getByRole("switch", {
    name: "Count my runs in anonymous totals",
  });
}

describe("Privacy, each control held to its own revision (design 321)", () => {
  it("sends the loaded revision of each: the default, each profile switch and the totals", async () => {
    const user = userEvent.setup();
    const saves = {
      sharing: sharingSave(),
      profile: vi.fn<SaveProfile>().mockResolvedValue(
        state({
          publicProfile: true,
          defaultAudience: "world",
          revisions: { publicProfile: 2, publicCloset: 13, defaultAudience: 4 },
        }),
      ),
      totals: totalsSave(),
    };
    await renderPrivacy({ saves });

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saves.sharing).toHaveBeenCalledWith({
        data: { defaultAudience: "world", seenRevision: 4 },
      });
    });
    await user.click(closetSwitch());
    expect(saves.profile).toHaveBeenLastCalledWith({
      data: { publicCloset: false, seenRevision: 3 },
    });
    await screen.findByText("Saved");
    await user.click(totalsSwitch());
    expect(saves.totals).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 1 },
    });
    await waitFor(() => {
      expect(totalsSwitch()).not.toHaveAttribute("readonly");
    });
    await user.click(profileSwitch());
    expect(saves.profile).toHaveBeenLastCalledWith({
      data: { publicProfile: false, seenRevision: 2 },
    });
  });

  it("sends the revision the last default save answered, and keeps the switches' own", async () => {
    const user = userEvent.setup();
    const saves = {
      sharing: vi
        .fn<SaveSharing>()
        .mockResolvedValueOnce({ revision: 10 })
        .mockResolvedValueOnce({ revision: 11 }),
      profile: vi.fn<SaveProfile>(),
      totals: totalsSave(),
    };
    await renderPrivacy({ saves });

    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saves.sharing).toHaveBeenLastCalledWith({
        data: { defaultAudience: "world", seenRevision: 10 },
      });
    });
    await user.click(closetSwitch());
    expect(saves.profile).toHaveBeenLastCalledWith({
      data: { publicCloset: false, seenRevision: 3 },
    });
  });

  it("sends the revisions a profile save answered, the moved default's among them", async () => {
    const user = userEvent.setup();
    const saves = {
      sharing: sharingSave(),
      profile: vi
        .fn<SaveProfile>()
        .mockResolvedValueOnce(
          state({
            publicProfile: false,
            publicCloset: true,
            defaultAudience: "runners",
            revisions: {
              publicProfile: 20,
              publicCloset: 30,
              defaultAudience: 40,
            },
          }),
        )
        .mockResolvedValue(
          state({
            publicProfile: true,
            publicCloset: true,
            defaultAudience: "runners",
            revisions: {
              publicProfile: 21,
              publicCloset: 30,
              defaultAudience: 40,
            },
          }),
        ),
      totals: totalsSave(),
    };
    await renderPrivacy({ saves });

    await user.click(profileSwitch());
    expect(saves.profile).toHaveBeenLastCalledWith({
      data: { publicProfile: false, seenRevision: 2 },
    });
    await screen.findByText("New runs now default to Shared.");

    await user.click(profileSwitch());
    expect(saves.profile).toHaveBeenLastCalledWith({
      data: { publicProfile: true, seenRevision: 20 },
    });
    await waitFor(() => {
      expect(profileSwitch()).not.toHaveAttribute("readonly");
    });
    await user.click(closetSwitch());
    expect(saves.profile).toHaveBeenLastCalledWith({
      data: { publicCloset: false, seenRevision: 30 },
    });
    await waitFor(() => {
      expect(closetSwitch()).not.toHaveAttribute("readonly");
    });

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saves.sharing).toHaveBeenLastCalledWith({
        data: { defaultAudience: "runners", seenRevision: 40 },
      });
    });
  });

  it("starts again from a newer read: its settings, and its revisions for every press", async () => {
    const user = userEvent.setup();
    const saves = {
      sharing: sharingSave(),
      profile: vi
        .fn<SaveProfile>()
        .mockResolvedValueOnce(
          state({
            publicProfile: true,
            publicCloset: true,
            revisions: {
              publicProfile: 52,
              publicCloset: 60,
              defaultAudience: 54,
            },
          }),
        )
        .mockResolvedValue(state({ defaultAudience: "runners" })),
      totals: totalsSave(),
    };
    await renderPrivacy({
      saves,
      reread: {
        ...HELD,
        defaultAudience: "runners",
        publicCloset: false,
        countInTotals: false,
        revisions: {
          countInTotals: 51,
          publicProfile: 52,
          publicCloset: 53,
          defaultAudience: 54,
        },
      },
    });
    expect(closetSwitch()).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Read again" }));

    expect(closetSwitch()).not.toBeChecked();
    // NEW RUNS starts again from the default the read brought.
    expect(checkedRow()).toBe("runners");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saves.sharing).toHaveBeenCalledWith({
        data: { defaultAudience: "runners", seenRevision: 54 },
      });
    });
    await user.click(closetSwitch());
    expect(saves.profile).toHaveBeenLastCalledWith({
      data: { publicCloset: true, seenRevision: 53 },
    });
    await screen.findByText("Saved");
    await user.click(totalsSwitch());
    expect(saves.totals).toHaveBeenLastCalledWith({
      data: { countInTotals: true, seenRevision: 51 },
    });
    await waitFor(() => {
      expect(totalsSwitch()).not.toHaveAttribute("readonly");
    });
    await user.click(profileSwitch());
    expect(saves.profile).toHaveBeenLastCalledWith({
      data: { publicProfile: false, seenRevision: 52 },
    });
    // The read's default was not PUBLIC, so the profile going off moved
    // nothing.
    await waitFor(() => {
      expect(rowValues()).toStrictEqual(["private", "runners"]);
    });
    expect(screen.queryByText(MOVED)).toBeNull();
  });

  it("drops a pick made before a profile switch's save moves the default's revision, and saves from the default it answered", async () => {
    const user = userEvent.setup();
    const saves = {
      sharing: sharingSave(),
      profile: vi.fn<SaveProfile>().mockResolvedValue(
        state({
          publicProfile: true,
          publicCloset: false,
          defaultAudience: "private",
          revisions: { publicProfile: 2, publicCloset: 4, defaultAudience: 9 },
        }),
      ),
      totals: totalsSave(),
    };
    await renderPrivacy({
      saves,
      first: { ...HELD, defaultAudience: "runners" },
    });
    const pickPublic = within(newRuns())
      .getAllByRole("radio")
      .find((radio) => radio.getAttribute("value") === "world");
    if (pickPublic === undefined) throw new Error("no PUBLIC row");
    await user.click(pickPublic);
    expect(checkedRow()).toBe("world");

    await user.click(closetSwitch());
    await screen.findByText("Saved");

    expect(checkedRow()).toBe("private");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saves.sharing).toHaveBeenCalledExactlyOnceWith({
        data: { defaultAudience: "private", seenRevision: 9 },
      });
    });
  });

  it("keeps NEW RUNS' refusal in its band, and reads nothing again for it, nor for another failure", async () => {
    // A form, as A3 is: a read would start it again and take its band away.
    for (const [failure, cause] of [
      [changedSinceLoaded(), changedMessage()],
      [new Error("D1 down"), "We had a problem on our end. Nothing changed."],
    ] as const) {
      const user = userEvent.setup();
      const onStale = vi.fn();
      const saves = {
        sharing: vi.fn<SaveSharing>().mockRejectedValue(failure),
        profile: vi.fn<SaveProfile>(),
        totals: totalsSave(),
      };
      await renderPrivacy({ saves, onStale });

      await user.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText(cause)).toBeVisible();
      expect(screen.getByText("Nothing saved")).toBeVisible();
      expect(onStale).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("hands a refused switch's read to the page, the profile's and the totals' alike", async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    const saves = {
      sharing: sharingSave(),
      profile: vi.fn<SaveProfile>().mockRejectedValue(changedSinceLoaded()),
      totals: vi.fn<SaveTotals>().mockRejectedValue(changedSinceLoaded()),
    };
    await renderPrivacy({ saves, onStale });

    await user.click(profileSwitch());
    await screen.findByText(changedMessage());
    expect(onStale).toHaveBeenCalledTimes(1);

    await user.click(totalsSwitch());
    await waitFor(() => {
      expect(onStale).toHaveBeenCalledTimes(2);
    });
  });
});

/**
 * The route's username form, as `$section.tsx` builds it: Settings ›
 * Username's form and words, its claim answered here.
 */
function usernameForm(claim: Claim): PickUsernameForm {
  return (onClaimed) => (
    <HandleForm
      claim={claim}
      submitLabel="Save"
      pendingLabel="Saving"
      successMessage="Username saved."
      onClaimed={onClaimed}
      carry="settings"
    />
  );
}

const NO_HANDLE: CurrentSettings = {
  ...PUBLIC_DEFAULT,
  defaultAudience: "runners",
  publicProfile: false,
  publicCloset: false,
  username: undefined,
  place: undefined,
};

describe("Privacy before the runner has a handle (round 42 #92)", () => {
  it("leaves focus where it is on a page whose runner already has a handle", async () => {
    await renderWithRouter(privacy(PUBLIC_DEFAULT, vi.fn()));
    expect(
      screen.getByRole("switch", { name: "Public profile" }),
    ).not.toHaveFocus();
  });

  it("has no switch: the kicker alone, the line, and Pick a username", async () => {
    await renderWithRouter(privacy(NO_HANDLE, vi.fn()));

    const kicker = screen.getByRole("heading", {
      level: 2,
      name: "Public profile",
    });
    const group = kicker.closest("section");
    expect(screen.queryByRole("switch", { name: "Public profile" })).toBeNull();
    expect(screen.getByText(NO_HANDLE_LINE)).toHaveClass("m-0", "text-body");
    expect(NO_HANDLE_LINE).toBe(
      "A public profile lives at your username. Pick one first.",
    );
    const pick = screen.getByRole("button", { name: "Pick a username" });
    expect(group).toContainElement(pick);
    expect(pick).toHaveAttribute("aria-haspopup", "dialog");
    expect(pick).toHaveClass("target", "rounded-pill", "border-hairline");
    // NEW RUNS still has no PUBLIC row, with its line in its place.
    expect(rowValues()).toStrictEqual(["private", "runners"]);
    expect(screen.getByText(/^Public is a choice here/u)).toBeVisible();
  });

  it("opens the username sheet, and on save shows the switch, focused, under its address", async () => {
    const user = userEvent.setup();
    const claim = vi.fn<Claim>((input): Promise<HandleClaim> =>
      Promise.resolve({ kind: "claimed", username: input.data.username }),
    );
    await renderWithRouter(
      privacy(NO_HANDLE, vi.fn(), undefined, usernameForm(claim)),
    );
    expect(screen.queryByRole("textbox", { name: "Username" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Pick a username" }));
    const sheet = screen.getByRole("dialog", { name: "Username" });
    expect(sheet).toHaveAttribute("open");
    expect(
      within(sheet).getByRole("heading", { level: 2, name: "Username" }),
    ).toBeVisible();
    await user.type(
      within(sheet).getByRole("textbox", { name: "Username" }),
      "maya_runs",
    );
    await user.click(within(sheet).getByRole("button", { name: "Save" }));

    const profile = await screen.findByRole("switch", {
      name: "Public profile",
    });
    expect(claim).toHaveBeenCalledOnce();
    expect(claim.mock.calls[0]?.[0].data.username).toBe("maya_runs");
    expect(profile).toHaveAccessibleDescription(OFF_LINE);
    expect(profile).toHaveFocus();
    // The sheet went with the line and the press.
    expect(sheet).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Public profile",
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Pick a username" }),
    ).toBeNull();
  });

  it("closes the sheet with its Close and keeps the line, the form gone until it opens again", async () => {
    const user = userEvent.setup();
    const claim = vi.fn();
    await renderWithRouter(
      privacy(NO_HANDLE, vi.fn(), undefined, usernameForm(claim)),
    );

    await user.click(screen.getByRole("button", { name: "Pick a username" }));
    const sheet = screen.getByRole("dialog", { name: "Username" });
    await user.type(
      within(sheet).getByRole("textbox", { name: "Username" }),
      "maya",
    );
    await user.click(within(sheet).getByRole("button", { name: "Close" }));

    expect(sheet).not.toHaveAttribute("open");
    expect(screen.queryByRole("textbox", { name: "Username" })).toBeNull();
    expect(screen.getByText(NO_HANDLE_LINE)).toBeVisible();
    expect(claim).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Pick a username" }));
    expect(screen.getByRole("textbox", { name: "Username" })).toHaveValue("");
  });

  it("keeps the line when the handle is taken, the sheet open on the refusal", async () => {
    const user = userEvent.setup();
    const claim = vi.fn((): Promise<HandleClaim> =>
      Promise.resolve({
        kind: "taken",
        username: "maya_runs",
        suggestion: undefined,
      }),
    );
    await renderWithRouter(
      privacy(NO_HANDLE, vi.fn(), undefined, usernameForm(claim)),
    );

    await user.click(screen.getByRole("button", { name: "Pick a username" }));
    const sheet = screen.getByRole("dialog", { name: "Username" });
    await user.type(
      within(sheet).getByRole("textbox", { name: "Username" }),
      "maya_runs",
    );
    await user.click(within(sheet).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(claim).toHaveBeenCalledOnce();
    });
    expect(sheet).toHaveAttribute("open");
    expect(screen.queryByRole("switch", { name: "Public profile" })).toBeNull();
  });
});
