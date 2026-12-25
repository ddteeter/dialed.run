import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  SettingsIndex,
  privacyRowValue,
  SharingForm,
  UnitsForm,
} from "../../src/modules/onboarding/components/Settings";
import {
  PickedSubPage,
  SettingsBack,
  SettingsSectionPage,
  SettingsSubPage,
} from "../../src/modules/onboarding/components/SettingsSubPage";
import type { CurrentSettings } from "../../src/modules/onboarding/profile";
import { carriedSince } from "../ui/carry-spy";
import { drawnText } from "../modules/spoken-text";
import {
  ONLY_TIMERS,
  renderWithSlowRoute,
  tapAndWaitSlow,
} from "../ui/slow-route";
import { noCalibration } from "./no-calibration";

/**
 * Settings as round 22 rules it (item 20): U1/N's tap-through index, one
 * small form per sub-page.
 */
async function renderWithRouter(
  element: ReactElement,
  at = "/onboarding/settings",
) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

const ANSWERED: CurrentSettings = {
  thermalLevel: 0,
  tempUnit: "f",
  distanceUnit: "mi",
  defaultAudience: "runners",
  countInTotals: true,
  publicProfile: false,
  publicCloset: false,
  username: "maya_runs",
  place: undefined,
  revisions: {
    countInTotals: 0,
    publicProfile: 0,
    publicCloset: 0,
    defaultAudience: 0,
  },
};

/**
Opening Privacy's stamp, answered at once.
*/
function SEEN(): Promise<undefined> {
  return Promise.resolve(undefined);
}

function row(name: RegExp) {
  return screen.getByRole("link", { name });
}

/**
The units form under a page whose loader reads again, in metric.
*/
function ReloadedUnits() {
  const [current, setCurrent] = useState(ANSWERED);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setCurrent({ ...ANSWERED, tempUnit: "c", distanceUnit: "km" });
        }}
      >
        read again
      </button>
      <UnitsForm current={current} saveUnits={vi.fn()} />
    </>
  );
}

describe("the index (U1/N)", () => {
  it("says Strava is connected on the Connections row once it is (R58·296)", async () => {
    await renderWithRouter(
      <SettingsIndex
        isStravaConnected
        current={ANSWERED}
        username="maya_runs"
        runReminderEmail
        isPrivacyReviewDue={false}
        blockedCount={2}
        display={undefined}
        signOut={undefined}
      />,
    );

    // The dot is drawn, the comma said (#1639 A9).
    expect(drawnText(row(/^Connections/u))).toBe(
      "ConnectionsStrava · connected",
    );
    expect(row(/^Connections/u)).toHaveAccessibleName(
      "Connections Strava, connected",
    );
  });

  it.each([
    [2, "Currently very cold, +8° offset", "plus 8 degrees offset"],
    [1, "Currently a little cold, +4° offset", "plus 4 degrees offset"],
    [0, "Currently average, 0° offset", "no offset"],
    [-1, "Currently a little warm, −4° offset", "minus 4 degrees offset"],
    [-2, "Currently very warm, −8° offset", "minus 8 degrees offset"],
  ])(
    "says answer %i mid-sentence with its short word (#1134)",
    async (thermalLevel, value, said) => {
      await renderWithRouter(
        <SettingsIndex
          isStravaConnected={false}
          current={{ ...ANSWERED, thermalLevel }}
          username="maya_runs"
          runReminderEmail
          isPrivacyReviewDue={false}
          blockedCount={2}
          display={undefined}
          signOut={undefined}
        />,
      );

      const answer = row(/^How you run/u);
      expect(answer).toHaveTextContent(`How you run${value}`);
      // The offset drawn as it is, and said in words (#1124): "no
      // offset" for 0°, never "no offset offset".
      const offset = value.slice(value.indexOf(", ") + 2);
      expect(answer.querySelector("[aria-hidden='true']")?.textContent).toBe(
        offset,
      );
      expect(answer.querySelector(".sr-only")?.textContent).toBe(said);
    },
  );

  it("says every row's current value, and each opens somewhere", async () => {
    await renderWithRouter(
      <SettingsIndex
        isStravaConnected={false}
        current={ANSWERED}
        username="maya_runs"
        runReminderEmail
        isPrivacyReviewDue={false}
        blockedCount={2}
        display={undefined}
        signOut={undefined}
      />,
    );

    // U1's Account row (ACC-7/8): the handle, "@" included as everywhere,
    // and what else lives behind it.
    expect(row(/^Account/u)).toHaveAttribute("href", "/account/sign-in");
    expect(drawnText(row(/^Account/u))).toBe(
      "Account@maya_runs · email, password",
    );
    expect(row(/^Account/u)).toHaveAccessibleName(
      "Account @maya_runs, email, password",
    );
    // ACC-11: the one email a runner can switch.
    expect(row(/^Notifications/u)).toHaveAttribute(
      "href",
      "/account/notifications",
    );
    expect(row(/^Notifications/u)).toHaveTextContent("Run reminders by email");
    expect(row(/^How you run/u)).toHaveAttribute(
      "href",
      "/onboarding/settings/calibration",
    );
    expect(row(/^How you run/u)).toHaveTextContent(
      "Currently average, 0° offset",
    );
    expect(row(/^Units/u)).toHaveAttribute(
      "href",
      "/onboarding/settings/units",
    );
    expect(row(/^Units/u)).toHaveTextContent("Fahrenheit, miles");
    expect(row(/^Privacy New/u)).toHaveAttribute(
      "href",
      "/onboarding/settings/sharing",
    );
    expect(drawnText(row(/^Privacy New/u))).toBe(
      "PrivacyNew runs shared · Counted in totals",
    );
    expect(row(/^Privacy New/u)).toHaveAccessibleName(
      "Privacy New runs shared, Counted in totals",
    );
    // Settings › About (ACC-13, D-52; round 28 #7): the legal texts.
    expect(row(/^Privacy policy/u)).toHaveAttribute("href", "/privacy");
    expect(row(/^Privacy policy/u)).toHaveTextContent(
      /^Privacy policyWhat we keep, and who sees it$/u,
    );
    expect(row(/^Terms/u)).toHaveAttribute("href", "/terms");
    expect(row(/^Terms/u)).toHaveTextContent(
      /^TermsThe rules for using dialed\.run$/u,
    );
    expect(row(/^Copyright/u)).toHaveAttribute("href", "/copyright");
    expect(row(/^Copyright/u)).toHaveTextContent(
      /^CopyrightReport something of yours posted here$/u,
    );
    // Round 29 #9 (plan C9): after Copyright.
    expect(row(/^Open source/u)).toHaveAttribute("href", "/open-source");
    expect(row(/^Open source/u)).toHaveTextContent(
      /^Open sourceWhat dialed\.run is built on$/u,
    );
    expect(row(/^Blocked runners/u)).toHaveAttribute("href", "/safety/blocked");
    expect(row(/^Blocked runners/u)).toHaveTextContent("2 blocked");
    expect(row(/^Connections/u)).toHaveAttribute("href", "/runs/strava");
    // R58·296: the row states its value, as its neighbours do.
    expect(row(/^Connections/u)).toHaveTextContent(
      /^ConnectionsNot connected$/u,
    );
    // A row with nowhere to go is absent, not dead.
    expect(screen.queryByText(/Export|Delete/u)).toBeNull();
  });

  it("groups the rows under U1's headings, in U1's order", async () => {
    await renderWithRouter(
      <SettingsIndex
        isStravaConnected={false}
        current={ANSWERED}
        username="maya_runs"
        runReminderEmail
        isPrivacyReviewDue={false}
        blockedCount={0}
        display={<p>the theme row</p>}
        signOut={undefined}
      />,
    );
    // R48·133: DISPLAY after Notifications, before Data. R55·230: no
    // REVIEW group; Privacy, Blocked runners and Notifications are WHO
    // SEES WHAT.
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["You", "Who sees what", "Display", "Data", "About"]);
    const whoSees = screen
      .getByRole("heading", { name: "Who sees what" })
      .closest("section");
    expect(
      within(whoSees ?? document.body)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/onboarding/settings/sharing",
      "/safety/blocked",
      "/account/notifications",
    ]);
    const display = screen
      .getByRole("heading", { name: "Display" })
      .closest("section");
    expect(display).toContainElement(screen.getByText("the theme row"));
    // A control, not a list row: no `<ul>` for it to be invalid inside.
    expect(display?.querySelector("ul")).toBeNull();
    // Under a rule, as every other group is (#630 F-05).
    expect(screen.getByText("the theme row").parentElement).toHaveClass(
      "border-t",
      "border-hairline",
    );
    const you = screen.getByRole("heading", { name: "You" }).closest("section");
    expect(
      within(you ?? document.body)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/account/sign-in",
      "/onboarding/settings/calibration",
      "/onboarding/settings/units",
    ]);
  });

  it("says the other value of each row the other way round", async () => {
    await renderWithRouter(
      <SettingsIndex
        isStravaConnected={false}
        username={undefined}
        current={{
          thermalLevel: -2,
          tempUnit: "c",
          distanceUnit: "km",
          defaultAudience: "private",
          countInTotals: false,
          publicProfile: false,
          publicCloset: false,
          username: undefined,
          place: undefined,
          revisions: {
            countInTotals: 0,
            publicProfile: 0,
            publicCloset: 0,
            defaultAudience: 0,
          },
        }}
        runReminderEmail={false}
        isPrivacyReviewDue={false}
        blockedCount={0}
        display={undefined}
        signOut={undefined}
      />,
    );
    expect(row(/^Units/u)).toHaveTextContent("Celsius, kilometres");
    expect(row(/^Notifications/u)).toHaveTextContent(
      "Run reminders in the app only",
    );
    expect(drawnText(row(/^Privacy New/u))).toBe(
      "PrivacyNew runs private · Not counted in totals",
    );
    expect(row(/^How you run/u)).toHaveTextContent(
      "Currently very warm, −4° offset",
    );
    expect(row(/^Blocked runners/u)).toHaveTextContent("0 blocked");
    // An account that has not reached O0 has no handle to show.
    expect(row(/^Account/u)).toHaveTextContent(/^AccountEmail, password$/u);
  });

  it("states both Privacy settings on its row, each its own way (round 38 #61b)", () => {
    expect(
      privacyRowValue({ defaultAudience: "runners", countInTotals: false }),
    ).toStrictEqual({
      shown: "New runs shared · Not counted in totals",
      said: "New runs shared, Not counted in totals",
    });
    expect(
      privacyRowValue({ defaultAudience: "private", countInTotals: true }),
    ).toStrictEqual({
      shown: "New runs private · Counted in totals",
      said: "New runs private, Counted in totals",
    });
    // PUBLIC, in the screen's word lowercased (round 41 #86a).
    expect(
      privacyRowValue({ defaultAudience: "world", countInTotals: true }),
    ).toStrictEqual({
      shown: "New runs public · Counted in totals",
      said: "New runs public, Counted in totals",
    });
  });

  it("ends every row in a chevron and no verb, the unanswered state in the subtitle (R55·182.1)", async () => {
    await renderWithRouter(
      <SettingsIndex
        isStravaConnected={false}
        current={{ ...ANSWERED, thermalLevel: undefined }}
        username="maya_runs"
        runReminderEmail
        isPrivacyReviewDue={false}
        blockedCount={0}
        display={undefined}
        signOut={undefined}
      />,
    );
    const calibration = row(/^How you run/u);
    expect(calibration).toHaveTextContent(/^How you runNot answered$/u);
    expect(within(calibration).getByText("Not answered")).toHaveClass(
      "text-muted",
    );
    // The chevron is drawn, not said: the link is already the way in.
    expect(calibration).toHaveAccessibleName("How you run Not answered");
    for (const link of screen.getAllByRole("link")) {
      const chevrons = link.querySelectorAll("svg");
      expect(chevrons).toHaveLength(1);
      expect(chevrons[0]).toHaveAttribute("aria-hidden", "true");
      expect(chevrons[0]).toHaveClass("text-muted");
      expect(link.lastElementChild?.lastElementChild).toBe(chevrons[0]);
      expect(link.querySelector(".text-cold-text")).toBeNull();
    }
  });

  it("tags Privacy REVIEW while a privacy setting is new to the runner, before its chevron (R55·230)", async () => {
    await renderWithRouter(
      <SettingsIndex
        isStravaConnected={false}
        current={ANSWERED}
        username="maya_runs"
        runReminderEmail
        isPrivacyReviewDue
        blockedCount={0}
        display={undefined}
        signOut={undefined}
      />,
    );
    const privacy = row(/^Privacy New/u);
    const tag = within(privacy).getByText("Review");
    expect(tag).toHaveClass("font-mono", "uppercase", "text-cold-text");
    expect(tag.nextElementSibling?.tagName).toBe("svg");
    expect(privacy).toHaveAccessibleName(
      "Privacy New runs shared, Counted in totals Review",
    );
    // One row carries it, and no other.
    expect(screen.getAllByText("Review")).toHaveLength(1);
  });

  it("draws no tag on Privacy once it has been opened", async () => {
    await renderWithRouter(
      <SettingsIndex
        isStravaConnected={false}
        current={ANSWERED}
        username="maya_runs"
        runReminderEmail
        isPrivacyReviewDue={false}
        blockedCount={0}
        display={undefined}
        signOut={undefined}
      />,
    );
    expect(screen.queryByText("Review")).toBeNull();
  });

  it("puts the caller's sign-out last, alone in its own list (R55·182.2)", async () => {
    await renderWithRouter(
      <SettingsIndex
        isStravaConnected={false}
        current={ANSWERED}
        username="maya_runs"
        runReminderEmail
        isPrivacyReviewDue={false}
        blockedCount={0}
        display={undefined}
        signOut={<button type="button">Sign out</button>}
      />,
    );
    const links = screen.getAllByRole("link");
    const signOut = screen.getByRole("button", { name: "Sign out" });
    expect(links.at(-1)?.compareDocumentPosition(signOut)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const item = signOut.closest("li");
    const list = item?.parentElement;
    expect(list?.tagName).toBe("UL");
    expect(list?.children).toHaveLength(1);
    expect(list).toHaveClass("border-t", "border-hairline");
    expect(list?.closest("section")).toBeNull();
  });
});

describe("the index while a sub-page is slow (X3)", () => {
  it("breathes the tapped row's label, and says it once", async () => {
    vi.useFakeTimers(ONLY_TIMERS);
    try {
      await renderWithSlowRoute(
        <SettingsIndex
          isStravaConnected={false}
          current={ANSWERED}
          username="maya_runs"
          runReminderEmail
          isPrivacyReviewDue={false}
          blockedCount={2}
          display={undefined}
          signOut={undefined}
        />,
        {
          at: "/onboarding/settings",
          slowPath: "/onboarding/settings/$section",
        },
      );

      await tapAndWaitSlow(row(/^Units/u));

      const units = row(/^Units/u);
      expect(units).toHaveAttribute("data-state", "navigating");
      expect(units.querySelectorAll(".breathe")).toHaveLength(2);
      // The brackets are drawn, the label said once: "Units", not
      // "Units Units" or "left bracket".
      expect(units).toHaveAccessibleName(/^Units Fahrenheit, miles/u);
      // The neighbours were not pressed.
      expect(row(/^Privacy New/u)).not.toHaveAttribute("data-state");
      expect(document.querySelectorAll(".breathe")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the sub-pages", () => {
  it("go back to the index", async () => {
    await renderWithRouter(<SettingsBack />);
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/onboarding/settings",
    );
  });

  it("is not heard as the current page from a sub-page under it (#1786)", async () => {
    await renderWithRouter(<SettingsBack />, "/onboarding/settings/sharing");

    expect(screen.getByRole("link", { name: "Settings" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("goes back to the terms prompt from the page a runner behind on the terms reads (round 30 #4a)", async () => {
    await renderWithRouter(<SettingsBack to="terms" />);
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute(
      "href",
      "/account/terms",
    );
  });

  it("goes back to Account from Account's own pages (Round 62 · 361.2)", async () => {
    await renderWithRouter(<SettingsBack to="account" />);
    expect(screen.getByRole("link", { name: "Account" })).toHaveAttribute(
      "href",
      "/account/sign-in",
    );
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });

  it("picks the sub-page's way back", async () => {
    await renderWithRouter(
      <PickedSubPage
        section="sign-in"
        titles={{ "sign-in": "Account" }}
        pages={{ "sign-in": <p>Read only</p> }}
        back="terms"
      />,
    );
    expect(screen.getByRole("heading", { name: "Account" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute(
      "href",
      "/account/terms",
    );
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });

  it("wraps a sub-page in its shell: the title, the way back, and its own content", async () => {
    await renderWithRouter(
      <SettingsSubPage title="Units">
        <p>Its own form</p>
      </SettingsSubPage>,
    );
    expect(screen.getByRole("heading", { name: "Units" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/onboarding/settings",
    );
    expect(screen.getByText("Its own form")).toBeVisible();
  });

  it("are Units and Privacy by their section, each with its own form", async () => {
    const saveUnits = vi.fn().mockResolvedValue(undefined);
    const saveSharing = vi.fn().mockResolvedValue({ revision: 1 });
    const saveCountInTotals = vi.fn().mockResolvedValue(undefined);
    const { unmount } = await renderWithRouter(
      <SettingsSectionPage
        section="units"
        current={ANSWERED}
        isVerified
        saveUnits={saveUnits}
        saveSharing={saveSharing}
        saveCountInTotals={saveCountInTotals}
        savePublicProfile={vi.fn()}
        pickUsername={vi.fn()}
        markPrivacySeen={SEEN}
        calibrate={noCalibration()}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Units" }),
    ).toBeVisible();
    expect(screen.getByRole("radio", { name: "Fahrenheit" })).toBeChecked();
    expect(screen.queryByRole("switch")).toBeNull();
    unmount();

    await renderWithRouter(
      <SettingsSectionPage
        section="sharing"
        current={ANSWERED}
        isVerified
        saveUnits={saveUnits}
        saveSharing={saveSharing}
        saveCountInTotals={saveCountInTotals}
        savePublicProfile={vi.fn()}
        pickUsername={vi.fn()}
        markPrivacySeen={SEEN}
        calibrate={noCalibration()}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Privacy" }),
    ).toBeVisible();
    expect(screen.getByRole("radio", { name: "Shared" })).toBeChecked();
    // R54·167.1: this surface's primary is the ink pill, never pink caps.
    expect(screen.getByRole("button", { name: "Save" })).toHaveClass(
      "rounded-pill",
      "bg-ink",
      "text-ground",
    );
    expect(screen.getByRole("button", { name: "Save" })).not.toHaveClass(
      "bg-action",
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Save" }));
    expect(saveSharing).toHaveBeenCalledWith({
      data: { defaultAudience: "runners", seenRevision: 0 },
    });
    expect(saveUnits).not.toHaveBeenCalled();
    // D-108's switch sits beside the default and saves on its own.
    expect(
      screen.getByRole("switch", {
        name: "Count my runs in anonymous totals",
      }),
    ).toBeChecked();
    expect(saveCountInTotals).not.toHaveBeenCalled();
  });

  it("is How you run by its section: a sub-page started on what is saved (#1134)", async () => {
    const calibrate = noCalibration();
    await renderWithRouter(
      <SettingsSectionPage
        section="calibration"
        current={{
          ...ANSWERED,
          thermalLevel: -2,
          tempUnit: "c",
          distanceUnit: "km",
          place: { label: "Duluth, MN, United States", lat: 46.79, lng: -92.1 },
        }}
        isVerified
        saveUnits={vi.fn()}
        saveSharing={vi.fn()}
        saveCountInTotals={vi.fn()}
        savePublicProfile={vi.fn()}
        pickUsername={vi.fn()}
        markPrivacySeen={SEEN}
        calibrate={calibrate}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "How you run" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/onboarding/settings",
    );
    expect(screen.queryByText(/STEP/u)).toBeNull();
    // On Celsius the warm end names 4°, not 40° (#1581).
    expect(
      screen.getByLabelText(/^Sweating in a t-shirt at 4°\D/u),
    ).toBeChecked();
    expect(screen.getByRole("radio", { name: "Celsius" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "kilometres" })).toBeChecked();
    expect(document.querySelector("[data-part='city-chip']")).toHaveTextContent(
      "Duluth, MN, United States",
    );

    await userEvent.setup().click(screen.getByRole("button", { name: "Save" }));
    expect(calibrate.saveCalibration).toHaveBeenCalledWith({
      data: { thermalLevel: -2 },
    });
  });

  it("stamp Privacy as seen when it opens, and Units does not (R55·230)", async () => {
    const markPrivacySeen = vi.fn(SEEN);
    const page = (section: "units" | "sharing") => (
      <SettingsSectionPage
        section={section}
        current={ANSWERED}
        isVerified
        saveUnits={vi.fn()}
        saveSharing={vi.fn()}
        saveCountInTotals={vi.fn()}
        savePublicProfile={vi.fn()}
        pickUsername={vi.fn()}
        markPrivacySeen={markPrivacySeen}
        calibrate={noCalibration()}
      />
    );
    const { unmount } = await renderWithRouter(page("units"));
    expect(markPrivacySeen).not.toHaveBeenCalled();
    unmount();
    await renderWithRouter(page("sharing"));
    await waitFor(() => {
      expect(markPrivacySeen).toHaveBeenCalledTimes(1);
    });
  });

  it("stamp with the stamp they are handed now, not the first one", async () => {
    const first = vi.fn(SEEN);
    const second = vi.fn(SEEN);
    function Harness(): ReactElement {
      const [stamp, setStamp] = useState(() => first);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setStamp(() => second);
            }}
          >
            swap
          </button>
          <SettingsSectionPage
            section="sharing"
            current={ANSWERED}
            isVerified
            saveUnits={vi.fn()}
            saveSharing={vi.fn()}
            saveCountInTotals={vi.fn()}
            savePublicProfile={vi.fn()}
            pickUsername={vi.fn()}
            markPrivacySeen={stamp}
            calibrate={noCalibration()}
          />
        </>
      );
    }
    await renderWithRouter(<Harness />);
    await waitFor(() => {
      expect(first).toHaveBeenCalledTimes(1);
    });

    await userEvent.setup().click(screen.getByRole("button", { name: "swap" }));

    await waitFor(() => {
      expect(second).toHaveBeenCalledTimes(1);
    });
    expect(first).toHaveBeenCalledTimes(1);
  });

  it("open Privacy the same when the stamp fails, and say nothing of it", async () => {
    const markPrivacySeen = vi.fn(() => Promise.reject(new Error("down")));
    await renderWithRouter(
      <SettingsSectionPage
        section="sharing"
        current={ANSWERED}
        isVerified
        saveUnits={vi.fn()}
        saveSharing={vi.fn()}
        saveCountInTotals={vi.fn()}
        savePublicProfile={vi.fn()}
        pickUsername={vi.fn()}
        markPrivacySeen={markPrivacySeen}
        calibrate={noCalibration()}
      />,
    );
    await waitFor(() => {
      expect(markPrivacySeen).toHaveBeenCalledTimes(1);
    });
    // A rejection left unhandled fails the run; this one is caught.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      screen.getByRole("heading", { level: 1, name: "Privacy" }),
    ).toBeVisible();
    expect(screen.queryByText("down")).toBeNull();
  });

  it("draw each unit pair as one joined track in MONO.sm capitals (#703 R2-ONB-04)", async () => {
    await renderWithRouter(
      <UnitsForm current={ANSWERED} saveUnits={vi.fn()} />,
    );
    for (const [name, words] of [
      ["Temperature", ["°F", "°C"]],
      ["Distance", ["mi", "km"]],
    ] as const) {
      const group = screen.getByRole("group", { name });
      const first = within(group).getByText(words[0]);
      expect(first.closest("label")?.parentElement).toHaveClass(
        "rounded-pill",
        "bg-tint",
      );
      for (const word of words) {
        // Drawn as the symbol, said as the unit's word (Round 71 · 425).
        const drawn = within(group).getByText(word);
        expect(drawn).toHaveAttribute("aria-hidden", "true");
        expect(drawn.parentElement).toHaveClass(
          "font-mono",
          "text-mono-sm",
          "uppercase",
        );
        expect(within(group).getByText(word).closest("label")).toHaveClass(
          "flex-1",
          "has-[:checked]:bg-ink",
        );
      }
    }
  });

  it("save units, and only units, from their own form", async () => {
    const user = userEvent.setup();
    const saveUnits = vi.fn().mockResolvedValue(undefined);
    await renderWithRouter(
      <UnitsForm current={ANSWERED} saveUnits={saveUnits} />,
    );

    expect(screen.getByRole("radio", { name: "Fahrenheit" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "miles" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Celsius" }));
    await user.click(screen.getByRole("radio", { name: "kilometres" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(saveUnits).toHaveBeenCalledWith({
      data: { tempUnit: "c", distanceUnit: "km" },
    });
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Units saved.");
    });
  });

  it("show the units the page loads when it reads again (#2285)", async () => {
    const user = userEvent.setup();
    await renderWithRouter(<ReloadedUnits />);
    expect(screen.getByRole("radio", { name: "Fahrenheit" })).toBeChecked();

    await user.click(screen.getByRole("button", { name: "read again" }));

    expect(screen.getByRole("radio", { name: "Celsius" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "kilometres" })).toBeChecked();
  });

  it("hold Privacy's three groups, the switches outside the form and after it (round 38 #61c, round 41 #86b)", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <SettingsSectionPage
        section="sharing"
        current={{ ...ANSWERED, publicProfile: true }}
        isVerified
        saveUnits={vi.fn()}
        saveSharing={vi.fn()}
        saveCountInTotals={vi.fn()}
        savePublicProfile={vi.fn()}
        pickUsername={vi.fn()}
        markPrivacySeen={SEEN}
        calibrate={noCalibration()}
      />,
    );
    const [newRuns, profile, totals] = screen.getAllByRole("heading", {
      level: 2,
    });
    // The legend is the group's kicker (round 42 #92), said once.
    expect(newRuns).toHaveTextContent(/^Who sees new runs$/u);
    expect(screen.getAllByText("Who sees new runs")).toHaveLength(2);
    expect(
      screen.getByRole("group", { name: "Who sees new runs" })
        .firstElementChild,
    ).toHaveClass("sr-only");
    // The switches say they save as they change, so the kickers no
    // longer do (D-185, R54·166.3; #703 R2-ONB-01).
    expect(profile).toHaveTextContent(/^Public profile$/u);
    expect(totals).toHaveTextContent(/^Anonymous totals$/u);
    expect(screen.queryByText(/saves as you switch/iu)).toBeNull();
    // Each switch at its row's right, its label 600, as it names the row.
    for (const name of [
      "Public profile",
      "Show my closet",
      "Count my runs in anonymous totals",
    ]) {
      const row = screen.getByRole("switch", { name }).closest("label");
      expect(row).toHaveClass("justify-between", "font-semibold");
      expect(row?.lastElementChild).toBe(screen.getByRole("switch", { name }));
    }
    // The kicker is mono, in the muted role U1's group headings use.
    expect(newRuns).toHaveClass("text-muted");
    expect(newRuns?.firstElementChild).toHaveClass("text-mono-xs");

    const shared = screen.getByRole("radio", { name: "Shared" });
    const publicly = screen.getByRole("switch", { name: "Public profile" });
    const closet = screen.getByRole("switch", { name: "Show my closet" });
    const counted = screen.getByRole("switch", {
      name: "Count my runs in anonymous totals",
    });
    const save = screen.getByRole("button", { name: "Save" });
    const newRunsGroup = newRuns?.closest("section");
    const profileGroup = profile?.closest("section");
    const totalsGroup = totals?.closest("section");
    expect(newRunsGroup).toContainElement(shared);
    expect(newRunsGroup).toContainElement(save);
    expect(profileGroup).toContainElement(publicly);
    expect(profileGroup).toContainElement(closet);
    expect(totalsGroup).toContainElement(counted);
    // A --hairline-2 rule between each pair of groups.
    const rules = screen.getAllByRole("separator");
    expect(rules).toHaveLength(2);
    for (const rule of rules) {
      expect(rule).toHaveClass(
        "m-0",
        "border-0",
        "border-t",
        "border-hairline-2",
      );
    }
    expect(newRunsGroup?.nextElementSibling).toBe(rules[0]);
    // Design 382: the switches open with a line under the rule, small, in
    // --quiet (the board's ink-2), saying they need no Save.
    const hint = screen.getByText("These switches save as you flip them.");
    expect(hint).toHaveClass("m-0", "text-small", "text-quiet");
    expect(rules[0]?.nextElementSibling).toBe(hint);
    expect(hint.nextElementSibling).toBe(profileGroup);
    expect(profileGroup?.nextElementSibling).toBe(rules[1]);
    expect(rules[1]?.nextElementSibling).toBe(totalsGroup);
    expect(publicly.closest("form")).toBeNull();
    expect(counted.closest("form")).toBeNull();
    expect(shared.closest("form")).toBe(save.closest("form"));

    shared.focus();
    await user.tab();
    expect(save).toHaveFocus();
    await user.tab();
    expect(publicly).toHaveFocus();
    await user.tab();
    expect(closet).toHaveFocus();
    await user.tab();
    expect(counted).toHaveFocus();
  });

  it("give the totals switch an unconfirmed runner's lines on Privacy (round 38 #61d)", async () => {
    await renderWithRouter(
      <SettingsSectionPage
        section="sharing"
        current={ANSWERED}
        isVerified={false}
        saveUnits={vi.fn()}
        saveSharing={vi.fn()}
        saveCountInTotals={vi.fn()}
        savePublicProfile={vi.fn()}
        pickUsername={vi.fn()}
        markPrivacySeen={SEEN}
        calibrate={noCalibration()}
      />,
    );
    expect(
      screen.getByRole("switch", {
        name: "Count my runs in anonymous totals",
      }),
    ).toHaveAccessibleDescription(/^Once you confirm your email/u);
  });

  it("say Nothing saved when the units save fails", async () => {
    const user = userEvent.setup();
    const saveUnits = vi.fn().mockRejectedValue(new Error("D1 down"));
    await renderWithRouter(
      <UnitsForm current={ANSWERED} saveUnits={saveUnits} />,
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Nothing saved")).toBeVisible();
  });

  it("save the sharing default, and only that, from its own form", async () => {
    const user = userEvent.setup();
    const saveSharing = vi.fn().mockResolvedValue(undefined);
    await renderWithRouter(
      <SharingForm current={ANSWERED} saveSharing={saveSharing} />,
    );

    const group = screen.getByRole("group", { name: "Who sees new runs" });
    expect(within(group).getByRole("radio", { name: "Shared" })).toBeChecked();
    await user.click(within(group).getByRole("radio", { name: "Private" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(saveSharing).toHaveBeenCalledWith({
      data: { defaultAudience: "private" },
    });
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Privacy saved.");
    });
  });

  it("draw the default's words as MONO.sm capitals, heard in sentence case (R54·166.5)", async () => {
    await renderWithRouter(
      <SharingForm current={ANSWERED} saveSharing={vi.fn()} />,
    );
    const group = screen.getByRole("group", { name: "Who sees new runs" });
    for (const word of ["Private", "Shared"]) {
      expect(within(group).getByText(word)).toHaveClass(
        "font-mono",
        "text-mono-sm",
        "uppercase",
      );
      expect(within(group).getByText(word)).not.toHaveClass("text-mono-xs");
    }
  });

  it("offer no PUBLIC row while the profile is off, and say where it comes from (round 41 #86b)", async () => {
    await renderWithRouter(
      <SharingForm current={ANSWERED} saveSharing={vi.fn()} />,
    );
    const group = screen.getByRole("group", { name: "Who sees new runs" });
    expect(
      within(group)
        .getAllByRole("radio")
        .map((radio) => radio.getAttribute("value")),
    ).toStrictEqual(["private", "runners"]);
    const line = screen.getByText(
      "Public is a choice here once your profile is public. You can still make any one run public.",
    );
    expect(line).toHaveClass("m-0", "text-small", "text-muted");
    // In the third row's place: after the rows, before Save.
    expect(group.nextElementSibling).toBe(line);
  });

  it("offer PUBLIC as a default while the profile is public, with no line", async () => {
    const user = userEvent.setup();
    const saveSharing = vi.fn().mockResolvedValue(undefined);
    await renderWithRouter(
      <SharingForm
        current={{ defaultAudience: "world", publicProfile: true }}
        saveSharing={saveSharing}
      />,
    );
    const group = screen.getByRole("group", { name: "Who sees new runs" });
    expect(
      within(group)
        .getAllByRole("radio")
        .map((radio) => radio.getAttribute("value")),
    ).toStrictEqual(["private", "runners", "world"]);
    expect(within(group).getByRole("radio", { name: "Public" })).toBeChecked();
    expect(screen.queryByText(/^Public is a choice here/u)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(saveSharing).toHaveBeenCalledWith({
      data: { defaultAudience: "world" },
    });
  });

  it("mark the default's field with the server's refusal", async () => {
    // A stale page can send PUBLIC after the profile went off elsewhere.
    const user = userEvent.setup();
    const saveSharing = vi.fn().mockRejectedValue({
      issues: [
        {
          path: ["defaultAudience"],
          message: "Public is a choice here once your profile is public.",
        },
      ],
    });
    await renderWithRouter(
      <SharingForm
        current={{ defaultAudience: "world", publicProfile: true }}
        saveSharing={saveSharing}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Public is a choice here once your profile is public.",
      ),
    ).toHaveAttribute("id", "defaultAudience-message");
  });

  it("never let the browser submit either form", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <SharingForm
        current={ANSWERED}
        saveSharing={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    const form = screen.getByRole("button", { name: "Save" }).closest("form");
    expect(form).toHaveAttribute("novalidate");
    let prevented: boolean | undefined;
    const watch = (event: Event) => {
      prevented = event.defaultPrevented;
    };
    document.addEventListener("submit", watch);
    try {
      await user.click(screen.getByRole("button", { name: "Save" }));
    } finally {
      document.removeEventListener("submit", watch);
    }
    expect(prevented).toBe(true);
  });
});

describe("Settings' sub-page forms: a lapsed session (Au7, D-155)", () => {
  it("carries settings to log-in", async () => {
    carriedSince();
    await renderWithRouter(
      <UnitsForm current={ANSWERED} saveUnits={vi.fn()} />,
    );

    expect(carriedSince()).toEqual(["settings"]);
  });
});
