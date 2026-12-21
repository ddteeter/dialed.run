import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { changedSinceLoaded } from "../../src/lib/seen-revision";
import type { ReactElement } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  CURRENT_PASSWORD_WRONG,
  DELETION_GRACE_S,
  DELETION_NEEDS_GOOGLE,
  currentPasswordLimited,
} from "../../src/lib/contracts";
import { proseDayLabel } from "../../src/lib/dates";
import type { ViewerZone } from "../../src/lib/dates";
import { nowSeconds } from "../../src/lib/now";
import { ulidSchema } from "../../src/lib/ids";
import { DeleteAccount } from "../../src/modules/account/data/components/DeleteAccount";
import {
  Leaving,
  tooLate,
} from "../../src/modules/account/data/components/Leaving";
import type {
  DeletionResult,
  KeepResult,
} from "../../src/modules/account/data/deletion";
import { SECONDARY_PILL } from "../../src/ui";
import { carriedSince } from "../ui/carry-spy";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * Round 27 #14's deletion screens (ACC-9): U1's Delete account row and
 * its sheet, and the two pages of the week — "Your account goes on …"
 * and "Keep your account?".
 */
async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/account/sign-in"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

function deleteRow(
  options: Readonly<{
    hasPassword?: boolean;
    result?: DeletionResult;
    isReturningFromGoogle?: boolean;
    viewer?: ViewerZone;
  }> = {},
) {
  const request = vi.fn<
    (input: {
      data: { currentPassword?: string | undefined; idempotencyKey: string };
    }) => Promise<DeletionResult>
  >(() =>
    Promise.resolve(
      options.result ?? { status: "scheduled", purgeAfter: 1_760_000_000 },
    ),
  );
  const onScheduled = vi.fn(() => Promise.resolve());
  const view = renderWithRouter(
    <DeleteAccount
      hasPassword={options.hasPassword ?? true}
      request={request}
      reauth={<button type="button">Continue with Google</button>}
      isReturningFromGoogle={options.isReturningFromGoogle ?? false}
      onScheduled={onScheduled}
      viewer={options.viewer ?? { homeZone: undefined }}
    />,
  );
  return { request, onScheduled, view, user: userEvent.setup() };
}

async function openSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /^Delete account/u }));
  return screen.getByRole("dialog", { name: "Delete your account?" });
}

describe("DeleteAccount (U1's last row)", () => {
  it("is set apart by a 2px rule, its verb in the action colour as text, and says what happens", async () => {
    const { view } = deleteRow();
    await view;
    const row = document.querySelector("[data-part='delete-account']");
    expect(row).toHaveClass("border-t-2", "border-ink");
    // R57·257: LEAVE heads the group, under the rule, as SIGN-IN heads
    // its own, so a heading list reaches it.
    const leave = screen.getByRole("heading", { level: 2, name: "Leave" });
    expect(row?.firstElementChild).toBe(leave);
    expect(leave).toHaveClass("m-0", "text-muted");
    expect(within(leave).getByText("Leave")).toHaveClass(
      "font-mono",
      "text-mono-xs",
    );
    // Round 52 #160: named by its title alone, described by its
    // sentence, and the word at the right edge is for the eye only.
    const open = screen.getByRole("button", { name: "Delete account" });
    expect(open).toHaveAccessibleDescription(
      "Deleted after 7 days. Log in before then to keep it.",
    );
    // The button lies over the row and holds none of its words (WCAG
    // 2.5.3: a control's visible text has to be in its name), and the
    // words are heard once, through it.
    expect(open).toBeEmptyDOMElement();
    expect(open).toHaveClass("absolute", "inset-0");
    expect(open.parentElement).toHaveClass("relative");
    expect(open.parentElement).toHaveTextContent(
      /^Delete accountDeleted after 7 days\. Log in before then to keep it\.Delete$/u,
    );
    expect(
      [...(open.parentElement?.children ?? [])].map(
        (child) => child.getAttribute("aria-hidden") === "true",
      ),
    ).toEqual([false, true, true]);
    // R55·182.1: the label is ink, and the verb carries the danger, bold
    // in `--cold-text` (pink as text; `--action` is a surface).
    expect(screen.getByText("Delete account")).not.toHaveClass(
      "text-cold-text",
    );
    expect(screen.getByText("Delete")).toHaveClass(
      "font-bold",
      "text-cold-text",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks once more, with the date and the current password, Keep it focused", async () => {
    const { view, user } = deleteRow();
    await view;
    const sheet = await openSheet(user);
    expect(
      within(sheet).getByRole("heading", { name: "Delete your account?" }),
    ).toBeInTheDocument();
    const day = proseDayLabel(nowSeconds() + DELETION_GRACE_S);
    expect(sheet).toHaveTextContent(
      `Your runs, closet, entries and photos go in 7 days. Shared runs leave the feed now. Log in before ${day} to keep everything.`,
    );
    expect(within(sheet).getByLabelText("Current password")).toHaveAttribute(
      "type",
      "password",
    );
    await waitFor(() => {
      expect(
        within(sheet).getByRole("button", { name: "Keep it" }),
      ).toHaveFocus();
    });
    await user.click(within(sheet).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("draws Keep it as the shared secondary, the ink pill's height (#697 R2-SHELL-05)", async () => {
    const { view, user } = deleteRow();
    await view;
    const sheet = await openSheet(user);
    const keep = within(sheet).getByRole("button", { name: "Keep it" });
    expect(keep.className).toBe(`target ${SECONDARY_PILL}`);
  });

  it("lets the current password be shown in the sheet (P1-02)", async () => {
    const { view, user } = deleteRow();
    await view;
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole("button", { name: "Show" }));
    expect(within(sheet).getByLabelText("Current password")).toHaveAttribute(
      "type",
      "text",
    );
  });

  it("refuses an empty password with the schema's words, sending nothing", async () => {
    const { view, user, request } = deleteRow();
    await view;
    const sheet = await openSheet(user);
    // R54·167.1: this surface's primary is the ink pill, never pink caps.
    expect(
      within(sheet).getByRole("button", { name: "Delete my account" }),
    ).toHaveClass("rounded-pill", "bg-ink", "text-ground");
    expect(
      within(sheet).getByRole("button", { name: "Delete my account" }),
    ).not.toHaveClass("bg-action");
    await user.click(
      within(sheet).getByRole("button", { name: "Delete my account" }),
    );
    expect(
      await within(sheet).findAllByText("Enter your current password."),
    ).not.toHaveLength(0);
    expect(request).not.toHaveBeenCalled();
  });

  it("sends the password and goes to the date once it is scheduled", async () => {
    const { view, user, request, onScheduled } = deleteRow();
    await view;
    const sheet = await openSheet(user);
    await user.type(within(sheet).getByLabelText("Current password"), "pw-1");
    await user.click(
      within(sheet).getByRole("button", { name: "Delete my account" }),
    );
    await waitFor(() => {
      expect(onScheduled).toHaveBeenCalledWith(1_760_000_000);
    });
    const sent = request.mock.calls[0]?.[0].data;
    expect(sent?.currentPassword).toBe("pw-1");
    // The press's key (#1409), so a late copy after Keep schedules nothing.
    expect(ulidSchema.safeParse(sent?.idempotencyKey).success).toBe(true);
    expect(within(sheet).getByRole("status")).toHaveTextContent(
      "Deletion scheduled.",
    );
  });

  it("keeps the sheet in the page when it is submitted", async () => {
    const { view, user } = deleteRow();
    await view;
    const sheet = await openSheet(user);
    const form = sheet.querySelector("form");
    if (form === null) throw new Error("no form");
    expect(fireEvent.submit(form)).toBe(false);
    // …and the submit it stopped is the sheet's own, refusing the empty field.
    expect(
      await within(sheet).findAllByText("Enter your current password."),
    ).not.toHaveLength(0);
  });

  it("lands a wrong password on the field", async () => {
    const { view, user, onScheduled } = deleteRow({
      result: { status: "wrong-password" },
    });
    await view;
    const sheet = await openSheet(user);
    await user.type(within(sheet).getByLabelText("Current password"), "nope");
    await user.click(
      within(sheet).getByRole("button", { name: "Delete my account" }),
    );
    expect(
      await within(sheet).findAllByText(CURRENT_PASSWORD_WRONG),
    ).not.toHaveLength(0);
    expect(onScheduled).not.toHaveBeenCalled();
  });

  it("sends the same key again when the press is made again after a refusal", async () => {
    const { view, user, request } = deleteRow({
      result: { status: "wrong-password" },
    });
    await view;
    const sheet = await openSheet(user);
    const field = within(sheet).getByLabelText("Current password");
    const press = within(sheet).getByRole("button", {
      name: "Delete my account",
    });
    await user.type(field, "nope");
    await user.click(press);
    await within(sheet).findAllByText(CURRENT_PASSWORD_WRONG);
    await user.clear(field);
    await user.type(field, "pw-1");

    await user.click(press);

    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(2);
    });
    const [first, second] = request.mock.calls.map(
      ([input]) => input.data.idempotencyKey,
    );
    expect(second).toBe(first);
  });

  it.each([
    [{ homeZone: "America/Chicago" }, "3:53 AM"],
    [{ homeZone: undefined }, "8:53 AM UTC"],
  ])(
    "says when the tries are used up, on the runner's home clock (%o: %s)",
    async (viewer, clock) => {
      // 2025-10-09T08:53:20Z.
      const until = 1_760_000_000;
      const { view, user } = deleteRow({
        result: { status: "password-limited", until },
        viewer,
      });
      await view;
      const sheet = await openSheet(user);
      await user.type(within(sheet).getByLabelText("Current password"), "nope");
      await user.click(
        within(sheet).getByRole("button", { name: "Delete my account" }),
      );
      const limited = currentPasswordLimited(clock);
      expect(await within(sheet).findAllByText(limited)).not.toHaveLength(0);
    },
  );

  it.each([
    [{ homeZone: "America/Chicago" }, "Mon, Sep 21"],
    [{ homeZone: undefined }, "Tue, Sep 22"],
  ])(
    "names the deletion day on the runner's home zone (R-96 (3); %o: %s)",
    async (viewer, day) => {
      // Seven days on is 03:30 UTC on the 22nd: still the 21st in Chicago.
      const now = vi
        .spyOn(Date, "now")
        .mockReturnValue(Date.UTC(2026, 8, 15, 3, 30));
      onTestFinished(() => {
        now.mockRestore();
      });
      const { view, user } = deleteRow({ viewer });
      await view;
      const sheet = await openSheet(user);
      expect(sheet).toHaveTextContent(
        `Log in before ${day} to keep everything.`,
      );
    },
  );

  it("asks an account with no password for nothing, and for Google again when its sign-in is old", async () => {
    const { view, user, request, onScheduled } = deleteRow({
      hasPassword: false,
      result: { status: "reauth" },
    });
    await view;
    const sheet = await openSheet(user);
    expect(within(sheet).queryByLabelText("Current password")).toBeNull();
    expect(
      within(sheet).queryByRole("button", { name: "Continue with Google" }),
    ).toBeNull();
    await user.click(
      within(sheet).getByRole("button", { name: "Delete my account" }),
    );
    const reauth = await within(sheet).findByText(DELETION_NEEDS_GOOGLE);
    const group = reauth.closest("[data-state='reauth']");
    expect(group).toContainElement(
      within(sheet).getByRole("button", { name: "Continue with Google" }),
    );
    // Not scheduled, so never announced as scheduled: the refusal is a
    // field's, with focus on the group that holds the Google button.
    expect(within(sheet).getByRole("status")).toHaveTextContent(
      "Nothing saved. One field needs a fix.",
    );
    await waitFor(() => {
      expect(group).toHaveFocus();
    });
    expect(group).toHaveAttribute("aria-describedby", "reauth-message");
    // Focusable by script only: a group is not a tab stop.
    expect(group).toHaveAttribute("tabindex", "-1");
    expect(reauth).toHaveAttribute("id", "reauth-message");
    // Its key, and no password field at all.
    expect(Object.keys(request.mock.calls[0]?.[0].data ?? {})).toStrictEqual([
      "idempotencyKey",
    ]);
    expect(onScheduled).not.toHaveBeenCalled();
  });

  it("opens the sheet again on the way back from Google, quiet, on Delete my account", async () => {
    const { view, user, request, onScheduled } = deleteRow({
      hasPassword: false,
      isReturningFromGoogle: true,
    });
    await view;
    const sheet = screen.getByRole("dialog", { name: "Delete your account?" });
    // Round 40 C1: a fresh sign-in proves who you are, not that you still
    // mean it — so the press is the runner's to make, and nothing is said.
    await waitFor(() => {
      expect(
        within(sheet).getByRole("button", { name: "Delete my account" }),
      ).toHaveFocus();
    });
    expect(within(sheet).getByRole("status")).toHaveTextContent(/^$/u);
    expect(within(sheet).queryByText(DELETION_NEEDS_GOOGLE)).toBeNull();
    expect(
      within(sheet).queryByRole("button", { name: "Continue with Google" }),
    ).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(onScheduled).not.toHaveBeenCalled();
    // Closed and opened again from the row, it is the ordinary confirm.
    await user.click(within(sheet).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const again = await openSheet(user);
    await waitFor(() => {
      expect(
        within(again).getByRole("button", { name: "Keep it" }),
      ).toHaveFocus();
    });
  });
});

/**
The day the request shown ends, as the page carries it to Keep.
*/
const PURGE_AFTER = 1_759_536_000;

function leaving(
  view: Parameters<typeof Leaving>[0]["view"],
  keepResult: KeepResult = "kept",
  keep: Parameters<typeof Leaving>[0]["keep"] = vi.fn(() =>
    Promise.resolve(keepResult),
  ),
) {
  const logOut = vi.fn(() => Promise.resolve());
  const onKept = vi.fn(() => Promise.resolve());
  const onStale = vi.fn();
  const rendered = renderWithRouter(
    <Leaving
      view={view}
      keep={keep}
      logOut={logOut}
      onKept={onKept}
      onStale={onStale}
    />,
  );
  return { keep, logOut, onKept, onStale, rendered, user: userEvent.setup() };
}

/**
 * R58·267: the bar holds the wordmark and "Signed in", and neither Log in
 * nor Request access.
 */
function expectSignedInBar(): void {
  const bar = screen.getByRole("banner");
  expect(within(bar).getByText("Signed in")).toHaveClass(
    "text-mono-xs",
    "text-muted",
  );
  expect(within(bar).queryByRole("link", { name: "Log in" })).toBeNull();
  expect(
    within(bar).queryByRole("link", { name: "Request access" }),
  ).toBeNull();
}

describe("Leaving (round 27 #14)", () => {
  it("tells a runner who just asked when the account goes, signed out", async () => {
    const { rendered } = leaving({ state: "scheduled", day: "Sat, Oct 4" });
    await rendered;
    expect(
      screen.getByRole("heading", { name: "Your account goes on Sat, Oct 4" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Deletion scheduled")).toHaveClass(
      "text-mono-xs",
      "text-cold-text",
    );
    expect(
      screen.getByText(
        "You're signed out on every device. Changed your mind? Log in before then and choose to keep it.",
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("main")).getByRole("link", { name: "Log in" }),
    ).toHaveAttribute("href", "/auth/login");
    expect(
      screen.getByRole("link", { name: "Open dialed.run" }),
    ).toHaveAttribute("href", "/");
    // Log in is the primary way back, Open dialed.run the secondary one.
    expect(
      within(screen.getByRole("main")).getByRole("link", { name: "Log in" }),
    ).toHaveClass("target", "rounded-pill", "bg-ink", "text-ground");
    expect(screen.getByRole("link", { name: "Open dialed.run" })).toHaveClass(
      "target",
      "rounded-pill",
      "border",
      "border-hairline",
      "text-ink",
    );
    expect(document.querySelector("[data-part='landing']")).toHaveAttribute(
      "data-state",
      "scheduled",
    );
    // Signed out here, so the bar keeps its asks.
    const bar = screen.getByRole("banner");
    expect(within(bar).getByRole("link", { name: "Log in" })).toBeVisible();
    expect(within(bar).queryByText("Signed in")).toBeNull();
  });

  it("asks a runner who logged in inside the week, and Keep brings it back", async () => {
    const { rendered, user, keep, onKept, logOut } = leaving({
      state: "ask",
      day: "Sat, Oct 4",
      purgeAfter: PURGE_AFTER,
    });
    await rendered;
    expect(
      screen.getByRole("heading", { name: "Keep your account?" }),
    ).toBeInTheDocument();
    expectSignedInBar();
    expect(
      screen.getByText(
        "It's set to be deleted on Sat, Oct 4, with everything in it. Keep it and your runs, closet and entries come back as they were.",
      ),
    ).toBeInTheDocument();
    // Except Strava, which the request disconnected and Keep does not:
    // round 28 #12's quiet line, TYPE.small and muted.
    expect(
      screen.getByText(
        "Strava is disconnected, and stays that way until you connect it again.",
      ),
    ).toHaveClass("text-small", "text-muted");
    // Nothing is too late until Keep has been pressed and said so, and
    // the status region has nothing to say.
    expect(screen.queryByText(tooLate().message)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
    // Keep is the primary answer, Log out the secondary one.
    expect(screen.getByRole("button", { name: "Keep my account" })).toHaveClass(
      "target",
      "rounded-pill",
      "bg-ink",
      "text-ground",
    );
    expect(screen.getByRole("button", { name: "Log out" })).toHaveClass(
      "target",
      "rounded-pill",
      "border",
      "border-hairline",
      "text-ink",
    );
    await user.click(screen.getByRole("button", { name: "Keep my account" }));
    await waitFor(() => {
      expect(onKept).toHaveBeenCalledTimes(1);
    });
    // Held to the request the page showed (#1408).
    expect(keep).toHaveBeenCalledExactlyOnceWith({
      data: { purgeAfter: PURGE_AFTER },
    });
    expect(logOut).not.toHaveBeenCalled();
    expect(screen.queryByText(tooLate().message)).toBeNull();
  });

  it("says the page changed when the runner asked again since, and reads it again (#1408)", async () => {
    const { rendered, user, onKept, onStale } = leaving(
      { state: "ask", day: "Sat, Oct 4", purgeAfter: PURGE_AFTER },
      "kept",
      () => Promise.reject(changedSinceLoaded()),
    );
    await rendered;
    await user.click(screen.getByRole("button", { name: "Keep my account" }));

    expect(
      await screen.findAllByText("This changed since the page loaded."),
    ).not.toHaveLength(0);
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onKept).not.toHaveBeenCalled();
  });

  it("says NOT KEPT in Keep's place when the purge has already begun, and Log out stays", async () => {
    const { rendered, user, onKept, keep, logOut } = leaving(
      { state: "ask", day: "Sat, Oct 4", purgeAfter: PURGE_AFTER },
      "too-late",
    );
    await rendered;
    await user.click(screen.getByRole("button", { name: "Keep my account" }));
    // Round 40 C1: the §4a band, with no Try again — pressing again can
    // only say this again — and Keep leaves.
    const message = await screen.findByText(
      "Your account is already being deleted. It can't be kept now.",
    );
    const band = message.closest("[data-part='failure-band']");
    expect(band).toHaveAttribute("data-state", "refused");
    expect(band).toContainElement(screen.getByText("Not kept"));
    expect(screen.getByText("Not kept")).toHaveClass("text-mono-xs");
    expect(tooLate()).toEqual({
      kicker: "Not kept",
      message: "Your account is already being deleted. It can't be kept now.",
    });
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Keep my account" }),
    ).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Not kept. Your account is already being deleted. It can't be kept now.",
    );
    // Both pages keep the signed-out panel and DELETION SCHEDULED.
    expect(screen.getByText("Deletion scheduled")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Keep your account?" }),
    ).toBeInTheDocument();
    expect(onKept).not.toHaveBeenCalled();
    expect(keep).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => {
      expect(logOut).toHaveBeenCalledTimes(1);
    });
  });

  it("says NOT KEPT, not signed out, when the purge's claim has ended the session", async () => {
    // The purge deletes the runner's sessions as it claims the row, and
    // Keep's gate refuses a claimed runner as nobody: either way Keep
    // comes back AUTH_REQUIRED, and retrying cannot help (owner, 2026-10-25).
    const keep = vi.fn<() => Promise<KeepResult>>(() =>
      Promise.reject(
        Object.assign(new Error("Sign in first."), { code: "AUTH_REQUIRED" }),
      ),
    );
    const onKept = vi.fn(() => Promise.resolve());
    await renderWithRouter(
      <Leaving
        view={{ state: "ask", day: "Sat, Oct 4", purgeAfter: PURGE_AFTER }}
        keep={keep}
        logOut={() => Promise.resolve()}
        onKept={onKept}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Keep my account" }));
    expect(await screen.findByText(tooLate().message)).toBeInTheDocument();
    expect(screen.getByText("Not kept")).toBeInTheDocument();
    expect(screen.queryByText("Still scheduled")).toBeNull();
    expect(screen.queryByText("You were signed out.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Keep my account" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Log out" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      `Not kept. ${tooLate().message}`,
    );
    expect(onKept).not.toHaveBeenCalled();
  });

  it("says a failed Log out after NOT KEPT, not the refusal again", async () => {
    await renderWithRouter(
      <Leaving
        view={{ state: "ask", day: "Sat, Oct 4", purgeAfter: PURGE_AFTER }}
        keep={() => Promise.resolve("too-late")}
        logOut={() => Promise.reject(new Error("down"))}
        onKept={() => Promise.resolve()}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Keep my account" }));
    await screen.findByText("Not kept");
    await user.click(screen.getByRole("button", { name: "Log out" }));
    expect(await screen.findByText("Still logged in")).toBeInTheDocument();
    // The newest failure is the one the status says; the band stays.
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Still logged in\. /u,
    );
    expect(screen.getByText("Not kept")).toBeInTheDocument();
  });

  it("logs out and leaves the date as it was", async () => {
    const { rendered, user, keep, logOut } = leaving({
      state: "ask",
      day: "Sat, Oct 4",
      purgeAfter: PURGE_AFTER,
    });
    await rendered;
    await user.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => {
      expect(logOut).toHaveBeenCalledTimes(1);
    });
    expect(keep).not.toHaveBeenCalled();
  });

  it("shows a band when Keep fails, and Try again sends it again", async () => {
    const keep = vi
      .fn<() => Promise<KeepResult>>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue("kept");
    const onKept = vi.fn(() => Promise.resolve());
    await renderWithRouter(
      <Leaving
        view={{ state: "ask", day: "Sat, Oct 4", purgeAfter: PURGE_AFTER }}
        keep={keep}
        logOut={() => Promise.resolve()}
        onKept={onKept}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Keep my account" }));
    expect(await screen.findByText("Still scheduled")).toBeInTheDocument();
    // The one status region says what failed.
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Still scheduled\. /u,
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(onKept).toHaveBeenCalledTimes(1);
    });
  });

  it("shows a band when Log out fails", async () => {
    await renderWithRouter(
      <Leaving
        view={{ state: "ask", day: "Sat, Oct 4", purgeAfter: PURGE_AFTER }}
        keep={() => Promise.resolve("kept")}
        logOut={() => Promise.reject(new Error("down"))}
        onKept={() => Promise.resolve()}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Log out" }));
    expect(await screen.findByText("Still logged in")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Still logged in\. /u,
    );
  });

  it("draws nothing when there is nothing to say", async () => {
    const { rendered } = leaving({ state: "none" });
    await rendered;
    expect(screen.queryByRole("heading")).toBeNull();
    expect(document.querySelector("[data-part='landing']")).toBeNull();
  });
});

describe("DeleteAccount: a lapsed session (Au7, D-155)", () => {
  it("carries settings to log-in", async () => {
    carriedSince();
    const { user, view } = deleteRow();
    await view;
    await openSheet(user);

    expect(carriedSince()).toEqual(["settings"]);
  });
});
