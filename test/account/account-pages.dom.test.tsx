import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

import { EMAIL_UNCONFIRMED_CODE } from "../../src/lib/auth-signal";
import { currentPasswordLimited } from "../../src/lib/contracts";
import type { ViewerZone } from "../../src/lib/dates";
import { ChangeEmail } from "../../src/modules/account/verification/components/ChangeEmail";
import { CheckEmail } from "../../src/modules/account/verification/components/CheckEmail";
import { ConfirmEmailBand } from "../../src/modules/account/verification/components/ConfirmEmailBand";
import {
  ConfirmEmailSheet,
  confirmEmailOnRefusal,
} from "../../src/modules/account/verification/components/ConfirmEmailSheet";
import {
  LinkLanding,
  landingCopy,
} from "../../src/modules/account/verification/components/LinkLanding";
import {
  RESEND_BAND_LINK,
  RESEND_LINK,
  RESEND_PILL,
  ResendLink,
  SENT_FOR_MS,
} from "../../src/modules/account/verification/components/ResendLink";
import type {
  ChangeResult,
  Landing,
  ResendAnswer,
} from "../../src/modules/account/verification/verification";
import { SECONDARY_PILL } from "../../src/ui";
import { CARRIED_EMAIL_KEY } from "../../src/lib/browser/carried-email";
import { UnconfirmedRefusalAnswer } from "../../src/ui/unconfirmed-refusal";
import { carriedSince } from "../ui/carry-spy";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * Round 26 #11's pages, as a runner meets them: Au4, the link landings,
 * the three Resend states, the "Confirm your email first" sheet and the
 * nag, and ACC-8's email change.
 */

const PLACES = [
  "/feed",
  "/auth/login",
  "/auth/signup",
  "/account/check-email",
] as const;

async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute();
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => element,
  });
  const others = PLACES.map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: () => <p>at {path}</p>,
    }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, ...others]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return { router, ...render(<RouterProvider router={router} />) };
}

function resender(...answers: (ResendAnswer | Error)[]) {
  return vi.fn(() => {
    const answer = answers.shift() ?? { status: "sent" };
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer);
  });
}

/**
A signed-in runner whose home zone is still owed: their clock is UTC, marked.
*/
const OWED: ViewerZone = { homeZone: undefined };
const CHICAGO: ViewerZone = { homeZone: "America/Chicago" };
/**
2027-01-15T08:00:00Z: 2:00 AM in Chicago.
*/
const UNTIL = 1_800_000_000;

/**
Stub the zone this device's clock reads in, as `test/lib/dates.test.ts` does.
*/
function deviceReads(timeZone: string): void {
  const resolved = new Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...resolved,
    timeZone,
  });
}

const status = () => screen.getByRole("status");
const resendButton = () => screen.getByRole("button", { name: "Resend link" });

afterEach(() => {
  vi.useRealTimers();
});

/**
How long a submit may take to settle when the whole suite loads the
machine: the default second is not always enough (#1408's key test).
*/
const SETTLED_MS = 5000;

describe("ResendLink", () => {
  it("is the band's text link unless asked for the sheet's pill (round 29 #12)", () => {
    render(
      <ResendLink email="maya@example.com" resend={resender()} viewer={OWED} />,
    );
    expect(resendButton()).toHaveClass(...RESEND_LINK.split(" "));
    expect(resendButton()).not.toHaveClass("rounded-pill");
  });

  it("draws the band's link in --cold-text, 600, underlined (R55·211)", () => {
    render(
      <ResendLink
        email="maya@example.com"
        resend={resender()}
        viewer={OWED}
        look="band"
      />,
    );
    expect(resendButton().className).toBe(`target ${RESEND_BAND_LINK}`);
    expect(RESEND_BAND_LINK.split(" ")).toEqual(
      expect.arrayContaining(["font-semibold", "text-cold-text", "underline"]),
    );
    expect(RESEND_BAND_LINK).not.toContain("text-ink");
  });

  it("sends to the address it was given, says Sent ✓ for a minute, then rests", async () => {
    vi.useFakeTimers();
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });
    const resend = resender({ status: "sent" });
    render(
      <ResendLink email="maya@example.com" resend={resend} viewer={OWED} />,
    );

    await user.click(resendButton());

    expect(resend).toHaveBeenCalledWith({
      data: { email: "maya@example.com" },
    });
    const sent = await screen.findByText(
      "A new link is on its way. The old one no longer works.",
    );
    expect(sent.closest("[data-state]")).toHaveAttribute("data-state", "sent");
    expect(sent.closest("p")).toHaveTextContent(/^Sent ✓ A new link/u);
    // The limit's band only after the limit's answer.
    expect(screen.queryByText("Not sent")).toBeNull();
    expect(status()).toHaveTextContent(
      "Sent. A new link is on its way. The old one no longer works.",
    );

    // Half the minute. The clock moves only when the test (or `findBy`,
    // through dom-setup's `jest`) moves it, so a busy machine cannot fire
    // the minute early.
    act(() => {
      vi.advanceTimersByTime(SENT_FOR_MS / 2);
    });
    expect(screen.getByText(/^Sent ✓/u)).toBeVisible();
    act(() => {
      vi.advanceTimersByTime(SENT_FOR_MS / 2);
    });
    expect(screen.queryByText(/^Sent ✓/u)).toBeNull();
    expect(status()).toHaveTextContent(/^$/u);
    expect(SENT_FOR_MS).toBe(60_000);
  });

  it("brackets the button while it sends, and never disables it", async () => {
    const pending = Promise.withResolvers<ResendAnswer>();
    const resend = vi.fn(() => pending.promise);
    const user = userEvent.setup();
    render(
      <ResendLink email="maya@example.com" resend={resend} viewer={OWED} />,
    );

    await user.click(resendButton());
    const button = screen.getByRole("button", { name: /Resend link|Sending/u });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).not.toHaveAttribute("disabled");
    // A second press while one is in flight is not a second send.
    await user.click(button);
    expect(resend).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ status: "sent" });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(resendButton()).not.toHaveAttribute("aria-busy");
    });
  });

  it("bands NOT SENT when the hour's links are used up, naming when the next can go", async () => {
    const resend = resender(
      { status: "limited", until: UNTIL },
      { status: "sent" },
    );
    const user = userEvent.setup();
    render(
      <ResendLink email="maya@example.com" resend={resend} viewer={CHICAGO} />,
    );

    await user.click(resendButton());

    const message =
      "That's 5 links this hour. You can send another at 2:00 AM.";
    const band = await screen.findByText(message);
    expect(band.closest("[data-part=failure-band]")).toHaveTextContent(
      /Not sent/u,
    );
    expect(status()).toHaveTextContent(`Not sent. ${message}`);
    expect(screen.queryByText(/^Sent ✓/u)).toBeNull();

    // No Try again: inside the limit a press is refused again (R60·60a).
    // Resend itself still sends once the hour allows, and a sent one
    // clears the band.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await user.click(resendButton());
    expect(resend).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(/^Sent ✓/u)).toBeVisible();
    expect(screen.queryByText(message)).toBeNull();
  });

  it("bands NOT SENT with the visitor's own sentence when their Resends are used up (SA-M12)", async () => {
    const resend = resender(
      { status: "visitor-limited", until: UNTIL },
      { status: "limited", until: UNTIL },
    );
    const user = userEvent.setup();
    render(
      <ResendLink email="maya@example.com" resend={resend} viewer={CHICAGO} />,
    );

    await user.click(resendButton());
    const message =
      "Too many links from here this hour. You can send another at 2:00 AM.";
    const band = await screen.findByText(message);
    expect(band.closest("[data-part=failure-band]")).toHaveTextContent(
      /Not sent/u,
    );
    expect(screen.queryByText(/^Sent ✓/u)).toBeNull();

    // The address's own limit after it reads its own sentence.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await user.click(resendButton());
    expect(
      await screen.findByText(
        "That's 5 links this hour. You can send another at 2:00 AM.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(message)).toBeNull();
  });

  it("names the next send on UTC, marked, while a signed-in runner's home zone is owed (R-96 (3))", async () => {
    const user = userEvent.setup();
    render(
      <ResendLink
        email="maya@example.com"
        resend={resender({ status: "limited", until: UNTIL })}
        viewer={OWED}
      />,
    );
    await user.click(resendButton());
    expect(
      await screen.findByText(
        "That's 5 links this hour. You can send another at 8:00 AM UTC.",
      ),
    ).toBeVisible();
  });

  describe("signed out, on the device's clock (Au4; R47·111)", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each([
      ["America/Chicago", "2:00 AM"],
      ["UTC", "8:00 AM UTC"],
    ])("a device on %s reads %s", async (zone, clock) => {
      deviceReads(zone);
      const user = userEvent.setup();
      render(
        <ResendLink
          email="maya@example.com"
          resend={resender({ status: "limited", until: UNTIL })}
          viewer={undefined}
        />,
      );
      await user.click(resendButton());
      expect(
        await screen.findByText(
          `That's 5 links this hour. You can send another at ${clock}.`,
        ),
      ).toBeVisible();
    });
  });

  it("bands a failed send with its cause, and Try again sends again", async () => {
    const resend = resender(new Error("down"), { status: "sent" });
    const user = userEvent.setup();
    render(
      <ResendLink email="maya@example.com" resend={resend} viewer={OWED} />,
    );

    await user.click(resendButton());

    expect(await screen.findByText("Our end failed.")).toBeVisible();
    expect(status()).toHaveTextContent("Not sent. Our end failed.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^Sent ✓/u)).toBeVisible();
    expect(resend).toHaveBeenCalledTimes(2);
  });

  it("does not arm the sixty-second timeout before anything has been sent", () => {
    const timeout = vi.spyOn(globalThis, "setTimeout");
    render(
      <ResendLink email="maya@example.com" resend={resender()} viewer={OWED} />,
    );
    expect(timeout).not.toHaveBeenCalledWith(expect.any(Function), SENT_FOR_MS);
    timeout.mockRestore();
  });

  it("cancels the first minute's timer when a fresh send restarts it", async () => {
    vi.useFakeTimers();
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });
    const resend = resender();
    render(
      <ResendLink email="maya@example.com" resend={resend} viewer={OWED} />,
    );

    await user.click(resendButton());
    await screen.findByText(/^Sent ✓/u);

    // Halfway through the first minute, send again.
    act(() => {
      vi.advanceTimersByTime(SENT_FOR_MS / 2);
    });
    expect(screen.getByText(/^Sent ✓/u)).toBeVisible();
    await user.click(resendButton());
    await waitFor(() => {
      expect(resend).toHaveBeenCalledTimes(2);
    });
    await screen.findByText(/^Sent ✓/u);

    // If the first timer were not cancelled it would still fire here — a
    // full minute after the *first* send, but only half a minute after the
    // second — and wrongly clear "Sent" early.
    act(() => {
      vi.advanceTimersByTime(SENT_FOR_MS / 2 + 5000);
    });
    expect(screen.getByText(/^Sent ✓/u)).toBeVisible();

    act(() => {
      vi.advanceTimersByTime(SENT_FOR_MS);
    });
    expect(screen.queryByText(/^Sent ✓/u)).toBeNull();
  });
});

describe("CheckEmail (Au4)", () => {
  it("says where the link went and how long it lasts, whoever signed up", async () => {
    await renderWithRouter(
      <CheckEmail
        email="maya@example.com"
        isSignedIn={false}
        viewer={undefined}
        resend={resender()}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Check your email" }),
    ).toBeVisible();
    expect(
      screen.getByText(/Open it on any device to confirm the address\./u),
    ).toHaveTextContent(
      "We sent a link to maya@example.com. Open it on any device to confirm the address.",
    );
    expect(
      screen.getByText(
        "It works once, for 24 hours. Not there? Check spam, or send it again.",
      ),
    ).toBeVisible();
    expect(resendButton()).toBeVisible();
  });

  it("signed out, offers Start over and log-in — and never says 'You're signed in'", async () => {
    await renderWithRouter(
      <CheckEmail
        email="maya@example.com"
        isSignedIn={false}
        viewer={undefined}
        resend={resender()}
      />,
    );
    const startOver = screen.getByRole("link", { name: "Start over" });
    expect(startOver).toHaveAttribute("href", "/auth/signup");
    expect(startOver).toHaveClass("underline");
    expect(
      within(screen.getByRole("main")).getByRole("link", { name: "Log in" }),
    ).toHaveAttribute("href", "/auth/login");
    expect(
      screen.getByText(/^Wrong address\?/u).closest("p"),
    ).toHaveTextContent("Wrong address? Start over");
    expect(
      screen.getByText(/^Carry on without confirming\?/u).closest("p"),
    ).toHaveTextContent("Carry on without confirming? Log in");
    expect(screen.queryByText(/signed in/u)).toBeNull();
  });

  it("signed in, says so and offers the closet, as round 26 draws it", async () => {
    await renderWithRouter(
      <CheckEmail
        email="maya@example.com"
        isSignedIn
        viewer={OWED}
        resend={resender()}
      />,
    );
    expect(
      screen.getByText(/^You're signed in\./u).closest("p"),
    ).toHaveTextContent("You're signed in. Carry on to your closet ›");
    // The chevron is drawn and not said: the link is the way in already.
    const closet = screen.getByRole("link", {
      name: "Carry on to your closet",
    });
    expect(closet).toHaveAttribute("href", "/");
    expect(within(closet).getByText("›")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.queryByRole("link", { name: "Start over" })).toBeNull();
  });
});

describe("LinkLanding", () => {
  it.each([
    [
      { state: "confirmed", purpose: "verify", email: "m@example.com" },
      "Confirmed",
      "text-dialed-text",
      "Email confirmed",
      "Your runs can go on the feed now.",
      "Open the feed",
      "/feed",
    ],
    [
      { state: "confirmed", purpose: "change", email: "new@example.com" },
      "Confirmed",
      "text-dialed-text",
      "Email changed",
      "Your account's email is now new@example.com.",
      "Open dialed.run",
      "/",
    ],
    [
      { state: "used" },
      "Already confirmed",
      "text-dialed-text",
      "Your email is confirmed",
      "That link was already used, and the address is confirmed. Nothing to do.",
      "Open dialed.run",
      "/",
    ],
    [
      { state: "expired" },
      "Link expired",
      "text-cold-text",
      "That link has run out",
      "Links work for 24 hours. Log in and we'll send a fresh one.",
      "Log in to resend",
      "/auth/login?redirect=%2Faccount%2Fcheck-email",
    ],
  ] as const)(
    "lands %o on its kicker, heading, sentence and way on",
    async (landing, kicker, tone, heading, body, action, href) => {
      const confirm = vi.fn<() => Promise<Landing>>();
      await renderWithRouter(
        <LinkLanding landing={landing} confirm={confirm} isSignedIn />,
      );
      expect(screen.getByText(kicker)).toHaveClass(tone);
      // Opened straight onto it: the heading is the page's, nothing is
      // announced, and nothing is spent.
      expect(status().textContent).toBe("");
      expect(confirm).not.toHaveBeenCalled();
      expect(
        screen.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();
      expect(screen.getByText(body)).toBeVisible();
      const link = screen.getByRole("link", { name: action });
      expect(link).toHaveAttribute("href", href);
      expect(link).toHaveClass("target");
      expect(
        screen.getByText(body).closest("[data-part=landing]"),
      ).toHaveAttribute("data-state", landing.state);
    },
  );

  it.each([
    [
      { state: "ask", purpose: "verify", email: "ma•••@example.com" },
      "Confirm",
      "Confirm your email",
      "This confirms ma•••@example.com for your dialed.run account.",
      "Confirm email",
      { state: "confirmed", purpose: "verify", email: "maya@example.com" },
      "Email confirmed",
    ],
    [
      { state: "ask", purpose: "change", email: "new@example.com" },
      "Change email",
      "Use this address?",
      "Your account's email changes to new@example.com. You'll log in with it from now on.",
      "Use this address",
      { state: "confirmed", purpose: "change", email: "new@example.com" },
      "Email changed",
    ],
  ] as const)(
    "asks %o before spending it, and spends it once on the button",
    async (landing, kicker, heading, body, label, answer, done) => {
      const confirm = vi.fn<() => Promise<Landing>>().mockResolvedValue(answer);
      const user = userEvent.setup();
      await renderWithRouter(
        <LinkLanding landing={landing} confirm={confirm} isSignedIn />,
      );
      expect(screen.getByText(kicker)).toHaveClass("text-quiet");
      expect(
        screen.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();
      expect(screen.getByText(body)).toBeVisible();
      expect(
        screen.getByText(body).closest("[data-part=landing]"),
      ).toHaveAttribute("data-state", "ask");
      // The way on comes with the answer, not the question.
      expect(
        screen.queryByRole("link", {
          name: /^(Open the feed|Open dialed\.run|Log in to resend)$/u,
        }),
      ).toBeNull();
      expect(confirm).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: label }));

      expect(
        await screen.findByRole("heading", { level: 1, name: done }),
      ).toBeVisible();
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(status()).toHaveTextContent(`${done}.`);
      expect(screen.queryByRole("button", { name: label })).toBeNull();
    },
  );

  it("says one sentence for the press, the answer's, and stays on the page", async () => {
    const confirm = vi.fn<() => Promise<Landing>>().mockResolvedValue({
      state: "confirmed",
      purpose: "verify",
      email: "maya@example.com",
    });
    await renderWithRouter(
      <LinkLanding
        landing={{
          state: "ask",
          purpose: "verify",
          email: "ma•••@example.com",
        }}
        confirm={confirm}
        isSignedIn
      />,
    );
    // Every sentence any status region says, in order, across the swap
    // from the question to the answer.
    const said: string[] = [];
    const observer = new MutationObserver(() => {
      for (const region of screen.queryAllByRole("status")) {
        const text = region.textContent;
        if (text !== "" && said.at(-1) !== text) said.push(text);
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });

    const form = screen.getByText(/^This confirms/u).closest("form");
    if (form === null) throw new Error("no form");
    // The submit is the page's: nothing navigates.
    expect(fireEvent.submit(form)).toBe(false);
    await screen.findByRole("heading", { level: 1, name: "Email confirmed" });
    observer.disconnect();

    expect(said).toStrictEqual(["Email confirmed."]);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["verify", "Confirm email", "Confirming"],
    ["change", "Use this address", "Changing"],
  ] as const)(
    "says the %s button is working while it is",
    async (purpose, label, pendingLabel) => {
      const confirm = vi.fn<() => Promise<Landing>>().mockReturnValue(
        new Promise<Landing>(() => {
          // never settles: the press stays in flight
        }),
      );
      const user = userEvent.setup();
      await renderWithRouter(
        <LinkLanding
          landing={{ state: "ask", purpose, email: "a@example.com" }}
          confirm={confirm}
          isSignedIn
        />,
      );
      await user.click(screen.getByRole("button", { name: label }));
      const busy = await screen.findByRole("button", { name: pendingLabel });
      expect(busy).toHaveAttribute("aria-busy", "true");
      await user.click(busy);
      expect(confirm).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ["verify", "Confirm email", "Not confirmed", "Confirm your email"],
    ["change", "Use this address", "Not changed", "Use this address?"],
  ] as const)(
    "keeps the %s question and its band when the button fails, and the button is the retry (R60·324)",
    async (purpose, label, failureKicker, heading) => {
      const confirm = vi
        .fn<() => Promise<Landing>>()
        .mockRejectedValueOnce(new Error("down"))
        .mockResolvedValueOnce({ state: "used" });
      const user = userEvent.setup();
      await renderWithRouter(
        <LinkLanding
          landing={{ state: "ask", purpose, email: "a@example.com" }}
          confirm={confirm}
          isSignedIn
        />,
      );
      expect(screen.queryByText(failureKicker)).toBeNull();
      await user.click(screen.getByRole("button", { name: label }));
      expect(await screen.findByText(failureKicker)).toBeVisible();
      expect(screen.getByText("That didn't go through.")).toBeVisible();
      // No Try again of its own: the question's button is the retry, and
      // focus goes back to it.
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      const retry = screen.getByRole("button", { name: label });
      await waitFor(() => {
        expect(retry).toHaveFocus();
      });
      expect(
        screen.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();

      await user.click(retry);
      // Spent in another tab meanwhile: the answer says so, not "confirmed".
      expect(
        await screen.findByRole("heading", {
          level: 1,
          name: "Your email is confirmed",
        }),
      ).toBeVisible();
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(status()).toHaveTextContent("Your email is confirmed.");
    },
  );

  it("offers a reader with no session Log in, filled, then the feed (Design 381)", async () => {
    const confirm = vi.fn<() => Promise<Landing>>();
    const user = userEvent.setup();
    await renderWithRouter(
      <LinkLanding
        landing={{
          state: "confirmed",
          purpose: "verify",
          email: "maya@example.com",
        }}
        confirm={confirm}
        isSignedIn={false}
      />,
    );
    expect(screen.getByText("Confirmed")).toHaveClass("text-dialed-text");
    expect(
      screen.getByRole("heading", { level: 1, name: "Email confirmed" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Your address is confirmed. Log in and your runs can go on the feed.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("link", { name: "Open the feed" })).toBeNull();
    // The landing's own, beside the frame bar's plain one.
    const landingPart = document.querySelector<HTMLElement>(
      "[data-part=landing]",
    );
    if (landingPart === null) throw new Error("no landing");
    const link = within(landingPart).getByRole("link", { name: "Log in" });
    expect(link).toHaveAttribute(
      "href",
      "/auth/login?redirect=%2Ffeed&prefill=true",
    );
    expect(link).toHaveClass("target");
    expect(sessionStorage.getItem(CARRIED_EMAIL_KEY)).toBeNull();

    await user.click(link);

    // Kept beside the URL for log-in's field, never in it.
    expect(sessionStorage.getItem(CARRIED_EMAIL_KEY)).toBe("maya@example.com");
    sessionStorage.clear();
  });

  it.each([
    [
      { state: "confirmed", purpose: "change", email: "new@example.com" },
      "Open dialed.run",
    ],
    [{ state: "used" }, "Open dialed.run"],
    [{ state: "expired" }, "Log in to resend"],
  ] as const)(
    "lands %o the same way with no session: only Email confirmed chooses",
    async (landing, action) => {
      await renderWithRouter(
        <LinkLanding landing={landing} confirm={vi.fn()} isSignedIn={false} />,
      );
      expect(screen.getByRole("link", { name: action })).toBeVisible();
    },
  );

  it("never promises a queued share (decision D-50)", () => {
    for (const isSignedIn of [true, false]) {
      const copy = landingCopy(
        { state: "confirmed", purpose: "verify", email: "m@example.com" },
        isSignedIn,
      );
      expect(copy.body).not.toMatch(/shared while waiting/u);
    }
  });
});

describe("the confirm-first sheet and the nag", () => {
  it("opens as a sheet naming the address, with Resend and Not now", async () => {
    const onClose = vi.fn();
    const resend = resender();
    const user = userEvent.setup();
    render(
      <ConfirmEmailSheet
        open
        onClose={onClose}
        address={{ email: "maya@example.com", viewer: OWED }}
        resend={resend}
      />,
    );
    const sheet = screen.getByRole("dialog", {
      name: "Confirm your email first",
    });
    expect(
      within(sheet).getByRole("heading", { name: "Confirm your email first" }),
    ).toBeVisible();
    expect(within(sheet).getByText(/We sent a link to/u)).toHaveTextContent(
      /^We sent a link to maya@example\.com\.$/u,
    );
    // R58·270: Resend is the sheet's ink pill, not the band's text link.
    const resendButton = within(sheet).getByRole("button", {
      name: "Resend link",
    });
    expect(resendButton).toHaveClass(...RESEND_PILL.split(" "));
    expect(resendButton).toHaveClass("bg-ink", "text-ground");
    expect(resendButton).not.toHaveClass("underline");
    await user.click(resendButton);
    expect(resend).toHaveBeenCalledWith({
      data: { email: "maya@example.com" },
    });
    // Not now is the hairline pill under it (R58·270, D-186).
    const notNow = within(sheet).getByRole("button", { name: "Not now" });
    expect(notNow.className).toBe(`target ${SECONDARY_PILL}`);
    expect(notNow).toHaveClass("border-hairline");
    expect(notNow).not.toHaveClass("bg-ink");
    await user.click(notNow);
    expect(onClose).toHaveBeenCalled();
  });

  it("lands on Not now, the way out, when it opens (round 27 #17)", async () => {
    const resend = resender();
    const { rerender } = render(
      <ConfirmEmailSheet
        open={false}
        onClose={vi.fn()}
        address={{ email: "maya@example.com", viewer: OWED }}
        resend={resend}
      />,
    );
    // Shut, it takes nothing: the page keeps its own focus.
    expect(document.activeElement).toBe(document.body);

    rerender(
      <ConfirmEmailSheet
        open
        onClose={vi.fn()}
        address={{ email: "maya@example.com", viewer: OWED }}
        resend={resend}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Not now" })).toHaveFocus();
    });
  });

  it.each([
    ["useful", "Marking runs Useful needs a confirmed email."],
    ["report", "Reporting needs a confirmed email."],
    ["correct", "Sending a correction needs a confirmed email."],
    ["follow", "Following runners needs a confirmed email."],
    ["email-change", "Confirm this address before you change it."],
    ["share", "Sharing needs a confirmed email. This run saves private."],
  ] as const)(
    "leads with the one control that was refused, %s, on its own line above the address (round 29 #11)",
    (trigger, lead) => {
      render(
        <ConfirmEmailSheet
          open
          onClose={vi.fn()}
          address={{ email: "maya@example.com", viewer: OWED }}
          resend={resender()}
          trigger={trigger}
        />,
      );
      const leadLine = screen.getByText(lead);
      expect(leadLine.tagName).toBe("P");
      const address = screen.getByText(/We sent a link to/u);
      expect(address).toHaveTextContent(
        /^We sent a link to maya@example\.com\.$/u,
      );
      expect(leadLine.nextElementSibling).toBe(address);
    },
  );

  it("says what waits, and offers no resend, before the address has arrived", () => {
    render(
      <ConfirmEmailSheet
        open
        onClose={vi.fn()}
        address={undefined}
        resend={resender()}
        trigger="report"
      />,
    );
    const sheet = screen.getByRole("dialog", {
      name: "Confirm your email first",
    });
    expect(
      within(sheet).getByText("Reporting needs a confirmed email."),
    ).toBeVisible();
    expect(within(sheet).queryByText(/We sent a link to/u)).toBeNull();
    expect(
      within(sheet).queryByRole("button", { name: "Resend link" }),
    ).toBeNull();
    expect(
      within(sheet).getByRole("button", { name: "Not now" }),
    ).toBeVisible();
  });

  it("says nothing but the heading with neither a sentence nor an address", () => {
    render(
      <ConfirmEmailSheet
        open
        onClose={vi.fn()}
        address={undefined}
        resend={resender()}
      />,
    );
    const sheet = screen.getByRole("dialog", {
      name: "Confirm your email first",
    });
    expect(sheet.querySelector("p")).toBeNull();
  });
});

/**
`account`'s `ownAccountQuery`, answering with the runner's address.
*/
function ownAccount() {
  return vi.fn(() =>
    Promise.resolve({ email: "maya@example.com", viewer: OWED }),
  );
}

describe("the sheet the root opens on a refusal (design 133)", () => {
  it("asks for the address as it opens, leads with the refused control, and resends to it", async () => {
    const resend = resender();
    const account = ownAccount();
    const onClose = vi.fn();
    const user = userEvent.setup();
    const gate = confirmEmailOnRefusal(account, resend);

    render(<>{gate.sheet({ open: true, trigger: "report" }, onClose)}</>);
    const sheet = screen.getByRole("dialog", {
      name: "Confirm your email first",
    });
    expect(
      await within(sheet).findByText(/We sent a link to/u),
    ).toHaveTextContent(/^We sent a link to maya@example\.com\.$/u);
    expect(
      within(sheet).getByText("Reporting needs a confirmed email."),
    ).toBeVisible();
    await user.click(
      within(sheet).getByRole("button", { name: "Resend link" }),
    );
    expect(resend).toHaveBeenCalledWith({
      data: { email: "maya@example.com" },
    });
    await user.click(within(sheet).getByRole("button", { name: "Not now" }));
    expect(onClose).toHaveBeenCalled();
    expect(account).toHaveBeenCalledOnce();
  });

  it("says the Resend limit on the clock the read gave, unmarked for a home zone (R-96 (3))", async () => {
    const account = vi.fn(() =>
      Promise.resolve({ email: "maya@example.com", viewer: CHICAGO }),
    );
    const gate = confirmEmailOnRefusal(
      account,
      resender({ status: "limited", until: UNTIL }),
    );
    const user = userEvent.setup();
    render(<>{gate.sheet({ open: true, trigger: "report" }, vi.fn())}</>);
    const sheet = screen.getByRole("dialog", {
      name: "Confirm your email first",
    });
    await user.click(
      await within(sheet).findByRole("button", { name: "Resend link" }),
    );
    expect(
      await within(sheet).findByText(
        "That's 5 links this hour. You can send another at 2:00 AM.",
      ),
    ).toBeVisible();
  });

  it("asks nothing while shut, and keeps the address once it has it", async () => {
    const account = ownAccount();
    const gate = confirmEmailOnRefusal(account, resender());
    const { rerender } = render(
      <>{gate.sheet({ open: false, trigger: undefined }, vi.fn())}</>,
    );
    expect(document.querySelector("dialog")?.open).toBe(false);
    expect(account).not.toHaveBeenCalled();

    rerender(<>{gate.sheet({ open: true, trigger: "useful" }, vi.fn())}</>);
    expect(await screen.findByText(/We sent a link to/u)).toBeVisible();
    expect(
      screen.getByText("Marking runs Useful needs a confirmed email."),
    ).toBeVisible();
    rerender(<>{gate.sheet({ open: false, trigger: "useful" }, vi.fn())}</>);
    rerender(<>{gate.sheet({ open: true, trigger: "useful" }, vi.fn())}</>);
    expect(account).toHaveBeenCalledOnce();
  });

  it("still says what waits when the address cannot be read, and asks again on the next opening", async () => {
    const account = vi
      .fn<() => Promise<{ email: string; viewer: ViewerZone }>>()
      .mockRejectedValueOnce(new Error("D1 down"))
      .mockResolvedValueOnce({ email: "maya@example.com", viewer: OWED });
    const gate = confirmEmailOnRefusal(account, resender());
    const { rerender } = render(
      <>{gate.sheet({ open: true, trigger: "useful" }, vi.fn())}</>,
    );
    await waitFor(() => {
      expect(account).toHaveBeenCalledOnce();
    });
    expect(
      screen.getByText("Marking runs Useful needs a confirmed email."),
    ).toBeVisible();
    expect(screen.queryByText(/We sent a link to/u)).toBeNull();

    rerender(<>{gate.sheet({ open: false, trigger: "useful" }, vi.fn())}</>);
    rerender(<>{gate.sheet({ open: true, trigger: "useful" }, vi.fn())}</>);
    expect(await screen.findByText(/We sent a link to/u)).toHaveTextContent(
      "maya@example.com",
    );
    expect(account).toHaveBeenCalledTimes(2);
  });

  it("nags an unconfirmed runner once, and says nothing to a confirmed one or nobody", () => {
    const resend = resender();
    const { rerender } = render(
      <ConfirmEmailBand
        account={{
          email: "maya@example.com",
          isVerified: false,
          viewer: OWED,
        }}
        resend={resend}
      />,
    );
    const band = screen.getByRole("complementary", {
      name: "Confirm your email",
    });
    expect(band).toHaveTextContent(
      /^Confirm your email to share runs with other runners\./u,
    );
    expect(
      within(band).getByRole("button", { name: "Resend link" }),
    ).toBeVisible();
    // No dismiss: it goes once the address is confirmed.
    expect(
      within(band).queryByRole("button", { name: /dismiss|close/iu }),
    ).toBeNull();
    // R55·211, R29: a flush band, not a card, with one hairline below and
    // Resend link in --cold-text on the sentence's line.
    expect(band).toHaveClass(
      "flex",
      "flex-wrap",
      "items-baseline",
      "border-b",
      "border-hairline",
      "py-3",
      "text-small",
    );
    expect(band).not.toHaveClass("border", "p-4", "flex-col");
    expect(
      within(band).getByRole("button", { name: "Resend link" }),
    ).toHaveClass(...RESEND_BAND_LINK.split(" "));

    rerender(
      <ConfirmEmailBand
        account={{
          email: "maya@example.com",
          isVerified: true,
          viewer: OWED,
        }}
        resend={resend}
      />,
    );
    expect(screen.queryByRole("complementary")).toBeNull();
    rerender(<ConfirmEmailBand account={undefined} resend={resend} />);
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});

function renderChange(
  options: Readonly<{
    answer?: ChangeResult;
  }> = {},
) {
  const request = vi.fn<(input: { data: ChangeSent }) => Promise<ChangeResult>>(
    () => Promise.resolve(options.answer ?? ({ status: "sent" } as const)),
  );
  render(
    <ChangeEmail current="old@example.com" request={request} viewer={OWED} />,
  );
  return { request, user: userEvent.setup() };
}

/**
What ChangeEmail sends: the fields, and the press's key (law 8b).
*/
interface ChangeSent {
  email: string;
  currentPassword: string;
  idempotencyKey: string;
}

/**
The key each request carried, in order.
*/
function keysSent(request: Mock<(input: { data: ChangeSent }) => unknown>) {
  return request.mock.calls.map(([input]) => input.data.idempotencyKey);
}

const newEmailField = () => screen.getByRole("textbox", { name: "New email" });
const currentPasswordField = () => screen.getByLabelText("Current password");
/**
Not a secret: typed into a form whose request is a mock.
*/
const PASSWORD = ["the", "current", "one"].join("-");

async function fillChange(
  user: ReturnType<typeof userEvent.setup>,
  email: string,
): Promise<void> {
  await user.type(newEmailField(), email);
  await user.type(currentPasswordField(), PASSWORD);
}
const sendLink = () => screen.getByRole("button", { name: "Send link" });

describe("ChangeEmail (ACC-8)", () => {
  it("lists both fields in the summary when both are missing, as Change password does (P1-01)", async () => {
    const { request, user } = renderChange();
    // R54·167.1: this surface's primary is the ink pill, never pink caps.
    expect(sendLink()).toHaveClass("rounded-pill", "bg-ink", "text-ground");
    expect(sendLink()).not.toHaveClass("bg-action");
    await user.click(sendLink());
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "2 fields need a fix.",
      );
    });
    // The summary names each by its label, as a way to it.
    expect(screen.getByRole("button", { name: /New email/u })).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Current password/u }),
    ).toBeVisible();
    // One spacing with Change password's form.
    expect(newEmailField().closest("form")).toHaveClass("gap-4");
    expect(request).not.toHaveBeenCalled();
  });

  it("sends the link to the new address and says nothing moves until it is opened", async () => {
    const { request, user } = renderChange();
    expect(screen.getByText(/^Now /u)).toHaveTextContent(
      "Now old@example.com. We'll send a link to the new address, and the account moves when you open it.",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await fillChange(user, "new@example.com");
    await user.click(sendLink());

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0].data).toMatchObject({
      email: "new@example.com",
      currentPassword: PASSWORD,
    });
    // With the press's key, minted when the form mounted (law 8b).
    expect(keysSent(request)[0]).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
    const sent = await screen.findByText(/^Sent ✓/u);
    expect(sent.closest("p")).toHaveTextContent(
      "Sent ✓ Open the link we sent to the new address. Your email stays old@example.com until you do.",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Link sent.");
    // A "sent" answer opens no confirm-first sheet.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prevents the browser's own submit, so the SPA's own handler is the only one", async () => {
    const { user } = renderChange();
    let submitEvent: Event | undefined;
    document.addEventListener("submit", (event) => {
      submitEvent = event;
    });
    await fillChange(user, "new@example.com");
    await user.click(sendLink());
    expect(submitEvent?.defaultPrevented).toBe(true);
  });

  it("refuses a malformed address in the field, before the round trip", async () => {
    const { request, user } = renderChange();
    await fillChange(user, "not-an-address");
    await user.click(sendLink());
    expect(
      await screen.findByText("That does not look like an email address."),
    ).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("bands the hour's limit", async () => {
    const { request, user } = renderChange({
      answer: { status: "limited", until: UNTIL },
    });
    await fillChange(user, "new@example.com");
    await user.click(sendLink());
    expect(
      await screen.findByText(
        "That's 5 links this hour. You can send another at 8:00 AM UTC.",
      ),
    ).toBeVisible();
    // Nothing went, so nothing says it did (task 126 PR B).
    expect(screen.queryByText("Link sent.")).toBeNull();
    // A refusal with nothing of its own to say leaves the region empty.
    expect(status().textContent).toBe("");
    // The confirm-first sheet never opens for the hour's limit.
    expect(
      screen.queryByRole("dialog", { name: "Confirm your email first" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("resends a press's key on Try again, and sends a new one once a link has gone (#1408)", async () => {
    const { request, user } = renderChange({
      answer: { status: "limited", until: UNTIL },
    });
    await fillChange(user, "new@example.com");
    await user.click(sendLink());
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    request.mockResolvedValue({ status: "sent" });
    await user.click(sendLink());
    await screen.findByText(/^Sent ✓/u);
    await user.click(sendLink());

    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(4);
    });
    const [first, retried, sent, next] = keysSent(request);
    expect(retried).toBe(first);
    expect(sent).toBe(first);
    expect(next).not.toBe(sent);
  });

  it("sends a fresh key once the address is edited after a failure (#1408)", async () => {
    const { request, user } = renderChange();
    request.mockRejectedValueOnce(new Error("down"));
    await fillChange(user, "mistyped@example.com");
    await user.click(sendLink());
    const again = await screen.findByRole(
      "button",
      { name: "Try again" },
      {
        timeout: SETTLED_MS,
      },
    );
    // The failure moves focus to Try again a beat after the band shows
    // (use-form-submit's `DURATION.instant`), so a key typed before then
    // loses every key after it to the button. On a loaded machine the
    // typing outlasts the beat, the address goes out cut short, and the
    // schema stops the second send (#1569).
    await waitFor(
      () => {
        expect(again).toHaveFocus();
      },
      { timeout: SETTLED_MS },
    );
    await user.clear(newEmailField());
    await user.type(newEmailField(), "meant@example.com");
    await user.click(sendLink());

    await waitFor(
      () => {
        expect(request).toHaveBeenCalledTimes(2);
      },
      { timeout: SETTLED_MS },
    );
    // The first may have landed with its answer lost: its key would
    // answer the corrected address as sent, and send it nothing.
    const [first, corrected] = keysSent(request);
    expect(corrected).not.toBe(first);
  });

  it("bands the runner's own hourly count of address changes", async () => {
    const { request, user } = renderChange({
      answer: { status: "runner-limited", until: UNTIL },
    });
    await fillChange(user, "new@example.com");
    await user.click(sendLink());
    const band = await screen.findByText(
      "That's 5 address changes this hour. You can try again at 8:00 AM UTC.",
    );
    expect(band).toBeVisible();
    expect(screen.getByText("Not sent")).toBeVisible();
    expect(screen.queryByText(/links this hour/u)).toBeNull();
    expect(screen.queryByText("Link sent.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("opens the root's sheet, with the email change's own lead, when the server says the address is not confirmed", async () => {
    // What the gate throws, as it arrives: a plain object, cloned (D-113).
    const request = vi.fn(() =>
      Promise.reject(
        Object.assign(new Error("Confirm your email first."), {
          code: EMAIL_UNCONFIRMED_CODE,
        }),
      ),
    );
    const ownAccount = vi.fn(() =>
      Promise.resolve({ email: "old@example.com", viewer: OWED }),
    );
    render(
      <UnconfirmedRefusalAnswer
        gate={confirmEmailOnRefusal(ownAccount, resender())}
      >
        <ChangeEmail
          current="old@example.com"
          request={request}
          viewer={OWED}
        />
      </UnconfirmedRefusalAnswer>,
    );
    const user = userEvent.setup();
    await fillChange(user, "new@example.com");
    await user.click(sendLink());
    const sheet = await screen.findByRole("dialog", {
      name: "Confirm your email first",
    });
    // Round 29 #11: the email change's own lead, then the address.
    expect(
      await within(sheet).findByText(/We sent a link to/u),
    ).toHaveTextContent(/^We sent a link to old@example\.com\.$/u);
    expect(
      within(sheet).getByText("Confirm this address before you change it."),
    ).toBeVisible();
    expect(screen.queryByText(/^Sent ✓/u)).toBeNull();
    // A refusal, not a send and not a failure: nothing is announced, and
    // there is no band. (The sheet's Resend carries a region of its own.)
    for (const region of screen.getAllByRole("status")) {
      expect(region).toHaveTextContent("");
    }
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("lets the current password be shown, as every password field does (P1-02)", async () => {
    const { user } = renderChange();
    expect(currentPasswordField()).toHaveAttribute("type", "password");
    expect(currentPasswordField()).toHaveAttribute(
      "autocomplete",
      "current-password",
    );
    await user.click(screen.getByRole("button", { name: "Show" }));
    expect(currentPasswordField()).toHaveAttribute("type", "text");
  });

  it("asks for the current password before the round trip", async () => {
    const { request, user } = renderChange();
    await user.type(newEmailField(), "new@example.com");
    await user.click(sendLink());
    expect(
      await screen.findByText("Enter your current password."),
    ).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("lands used-up tries at the password on its field, with when to try again", async () => {
    const { user } = renderChange({
      answer: { status: "password-limited", until: UNTIL },
    });
    await fillChange(user, "new@example.com");
    await user.click(sendLink());
    expect(
      await screen.findByText(currentPasswordLimited("8:00 AM UTC")),
    ).toBeVisible();
    expect(currentPasswordField()).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(/^Sent ✓/u)).toBeNull();
  });

  it("says both limits on the runner's home clock, unmarked (R-96 (3))", async () => {
    const request = vi
      .fn<() => Promise<ChangeResult>>()
      .mockResolvedValueOnce({ status: "password-limited", until: UNTIL })
      .mockResolvedValueOnce({ status: "limited", until: UNTIL });
    render(
      <ChangeEmail
        current="old@example.com"
        request={request}
        viewer={CHICAGO}
      />,
    );
    const user = userEvent.setup();
    await fillChange(user, "new@example.com");
    await user.click(sendLink());
    expect(
      await screen.findByText(currentPasswordLimited("2:00 AM")),
    ).toBeVisible();
    await user.click(sendLink());
    expect(
      await screen.findByText(
        "That's 5 links this hour. You can send another at 2:00 AM.",
      ),
    ).toBeVisible();
  });

  it("lands a wrong current password on its field, and says nothing was sent", async () => {
    const { user } = renderChange({ answer: { status: "wrong-password" } });
    await fillChange(user, "new@example.com");
    await user.click(sendLink());
    expect(
      await screen.findByText("That's not your current password."),
    ).toBeVisible();
    expect(currentPasswordField()).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(/^Sent ✓/u)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("ChangeEmail: a lapsed session (Au7, D-155)", () => {
  it("carries settings to log-in", () => {
    carriedSince();
    renderChange();

    expect(carriedSince()).toEqual(["settings"]);
  });
});
