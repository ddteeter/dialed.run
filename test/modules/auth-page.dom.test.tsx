import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { signInSchema } from "../../src/lib/contracts";
import { AUTH_COPY, AUTH_KICKER } from "../../src/modules/auth/auth-copy";
import {
  AuthCrossLink,
  AuthLegal,
  AuthPage,
  CREDENTIAL_LABELS,
  CredentialFields,
  LoginCrossLink,
  SESSION_NOTICE_IDS,
  SessionNotice,
  TOTALS_LINE,
  useAuthForm,
} from "../../src/modules/auth/components/auth-page";
import { PasswordField } from "../../src/ui/PasswordField";
import { signIn } from "../../src/modules/auth/credentials";
import {
  GoogleButton,
  useGoogleReauth,
  useGoogleSignIn,
} from "../../src/modules/auth/components/google-button";
import { CARRIED_EMAIL_KEY } from "../../src/lib/browser/carried-email";
import { useCarriedEmail } from "../../src/modules/auth/carried-email";
import type { CarriedForm } from "../../src/lib/carried-form";
import { AccountClosed } from "../../src/modules/safety/runners/components/AccountClosed";
import { fakeAuthClient } from "../auth/fake-auth-client";
import { carriedSince } from "../ui/carry-spy";

/**
 * Au1–Au7 (round 22, `design/Auth.dc.html`), through the page both auth
 * routes render — driven the way the log-in route drives it, with only
 * Better Auth's network client replaced.
 */
const client = { email: vi.fn(), social: vi.fn(), signUp: vi.fn() };

async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/auth/login"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

/**
 * The log-in route, minus the router plumbing: the same hooks, the same
 * fields, the same page.
 */
function LogIn({
  carried,
  prefill,
  leave,
  onSignedIn,
  returnedError,
}: Readonly<{
  carried?: CarriedForm | undefined;
  prefill?: true | undefined;
  leave: (url: string) => void;
  onSignedIn: () => void;
  returnedError?: string | undefined;
}>) {
  const [email, setEmail] = useCarriedEmail({ carried, prefill });
  const [password, setPassword] = useState("");
  const google = useGoogleSignIn({
    callbackURL: "/closet",
    errorCallbackURL: "/auth/login?redirect=%2Fcloset",
    returnedError,
    leave,
  });
  const { form, cause } = useAuthForm({
    schema: signInSchema(),
    action: signIn,
    successMessage: "Logged in.",
    labels: CREDENTIAL_LABELS,
    onSuccess: async () => {
      onSignedIn();
      await Promise.resolve();
    },
  });
  return (
    <AuthPage
      heading="Log in"
      kicker={AUTH_KICKER}
      submitLabel="Log in"
      pendingLabel="Logging in"
      form={form}
      cause={cause}
      google={google}
      closed={<AccountClosed />}
      notice={<SessionNotice carried={carried} />}
      crossLink={<LoginCrossLink carried={carried} />}
      legal={<AuthLegal />}
      onSubmit={() => {
        void form.submit({ email, password });
      }}
    >
      <CredentialFields
        form={form}
        email={email}
        onEmail={setEmail}
        password={password}
        onPassword={setPassword}
        passwordAutoComplete="current-password"
        focusPasswordOnArrival={carried !== undefined}
      />
    </AuthPage>
  );
}

/**
 * Delete account's sign-in again (ACC-9), as the account route wires it:
 * Google's button alone, for a runner already logged in.
 */
function Reauth({ leave }: Readonly<{ leave: (url: string) => void }>) {
  const google = useGoogleReauth({
    callbackURL: "/account/data?deleting=true",
    errorCallbackURL: "/account/data?deleting=true",
    returnedError: undefined,
    leave,
  });
  return <GoogleButton google={google} />;
}

/**
Not a secret: a fixture typed into a form that never leaves this process.
*/
const PASSPHRASE = ["a", "long", "passphrase"].join("-");

const part = (name: string) =>
  document.querySelector<HTMLElement>(`[data-part='${CSS.escape(name)}']`);

async function logIn(overrides: Partial<Parameters<typeof LogIn>[0]> = {}) {
  const leave = vi.fn();
  const onSignedIn = vi.fn();
  await renderWithRouter(
    <LogIn leave={leave} onSignedIn={onSignedIn} {...overrides} />,
  );
  return { leave, onSignedIn, user: userEvent.setup() };
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Email"), "dana.k@hey.com");
  await user.type(screen.getByLabelText("Password"), PASSPHRASE);
  await user.click(screen.getByRole("button", { name: "Log in" }));
}

beforeEach(() => {
  fakeAuthClient({
    signIn: { email: client.email, social: client.social },
    signUp: { email: client.signUp },
  });
  client.email.mockReset();
  client.social.mockReset();
});

describe("Au2 · at rest", () => {
  it("is the board's regions in the board's order, with no tab bar", async () => {
    await logIn();

    const panel = part("panel");
    expect(panel?.tagName).toBe("MAIN");
    expect(
      [...(panel?.querySelectorAll<HTMLElement>("[data-part]") ?? [])].map(
        (element) => element.dataset.part,
      ),
    ).toEqual(["header", "form", "or-divider", "google-button", "cross-link"]);
    // "A signed-out page never shows the tab bar."
    expect(document.querySelector("[data-slot='tab-bar']")).toBeNull();
    // The one signed-out frame (R55·176): on the log-in page the bar drops
    // its own Log in and keeps Request access.
    const actions = document.querySelector("[data-part='bar-actions']");
    expect(actions?.querySelector("a[href='/auth/login']")).toBeNull();
    expect(
      actions?.querySelector("a[href='/account/request-access']"),
    ).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Log in" })).toBeVisible();
  });

  it("leaves the wordmark to the bar at every width (R55·176)", async () => {
    await logIn();
    // "The panel drops its own wordmark, so there is one" — the bar's.
    expect(part("panel")?.querySelector("[data-part='wordmark']")).toBeNull();
    expect(document.querySelectorAll("[data-part='wordmark']")).toHaveLength(1);
    expect(
      document.querySelector("[data-part='top-bar'] [data-part='wordmark']"),
    ).not.toBeNull();
  });

  it("says nothing in the status region and marks no state", async () => {
    await logIn();
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
    expect(part("form")).not.toHaveAttribute("data-state");
    expect(document.querySelector("[data-part='failure-band']")).toBeNull();
  });

  it("offers Create an account, and never Sign up", async () => {
    await logIn();
    const link = screen.getByRole("link", { name: "Create an account" });
    expect(link).toHaveAttribute("href", "/auth/signup");
    expect(part("cross-link")).toHaveTextContent(
      /^New here\? Create an account$/u,
    );
    expect(screen.queryByText(/sign up/iu)).toBeNull();
  });

  it("submits through the page's handler, never the browser's", async () => {
    const { user } = await logIn();
    client.email.mockResolvedValue({
      data: {},
      error: undefined,
    });
    // At rest the primary is its own word, read with nothing (#1639 A12).
    expect(screen.getByRole("button", { name: "Log in" })).not.toHaveAttribute(
      "aria-describedby",
    );
    const form = screen.getByRole("button", { name: "Log in" }).closest("form");
    expect(form).toHaveAttribute("novalidate");

    let prevented: boolean | undefined;
    const watch = (event: Event) => {
      prevented = event.defaultPrevented;
    };
    document.addEventListener("submit", watch);
    try {
      await fillAndSubmit(user);
    } finally {
      document.removeEventListener("submit", watch);
    }
    expect(prevented).toBe(true);
    expect(client.email).toHaveBeenCalledWith({
      email: "dana.k@hey.com",
      password: PASSPHRASE,
    });
  });

  it("goes where the page says once signed in", async () => {
    const { user, onSignedIn } = await logIn();
    client.email.mockResolvedValue({
      data: {},
      error: undefined,
    });
    await fillAndSubmit(user);
    await waitFor(() => {
      expect(onSignedIn).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Logged in.");
  });
});

describe("Au3 · wrong password", () => {
  it("marks Password with the one sentence and opens the status with Auth's words", async () => {
    const { user } = await logIn();
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
    });
    await fillAndSubmit(user);

    expect(await screen.findByText(AUTH_COPY.wrongPassword)).toBeVisible();
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    // Only Password: never "email or password" split across two.
    expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
    expect(part("form")).toHaveAttribute("data-state", "field-failure");
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Not logged in\. One field needs a fix\.$/u,
    );
    // A field failure is not a band.
    expect(document.querySelector("[data-part='failure-band']")).toBeNull();
  });
});

describe("Au4 · form failure", () => {
  it("is the band above the primary, opening Not logged in, naming a fault", async () => {
    const { user } = await logIn();
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "INTERNAL", status: 500 },
    });
    await fillAndSubmit(user);

    const band = await waitFor(() => {
      const found = part("failure-band");
      expect(found).not.toBeNull();
      return found;
    });
    expect(band).toHaveTextContent("Not logged in");
    expect(band).toHaveTextContent(AUTH_COPY.server);
    expect(band).not.toHaveTextContent("Nothing saved");
    // Above the primary, inside the form — the primary now Try again.
    expect(band?.nextElementSibling).toBe(
      screen.getByRole("button", { name: "Try again" }),
    );
    expect(part("form")).toHaveAttribute("data-state", "form-failure");
    expect(screen.getByRole("status")).toHaveTextContent(
      `Not logged in. ${AUTH_COPY.server}`,
    );
    // #1123 (owner, 2026-12-03): heard once, through the region. The
    // band's words are hidden while it says them, and come back on the
    // first input, which clears the region's sentence (R-179).
    const [kicker, message] = band?.children ?? [];
    expect(kicker).toHaveAttribute("aria-hidden", "true");
    expect(message).toHaveAttribute("aria-hidden", "true");
    await user.type(screen.getByLabelText("Password"), "x");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(kicker).not.toHaveAttribute("aria-hidden");
    expect(message).not.toHaveAttribute("aria-hidden");
    expect(message).toHaveTextContent(AUTH_COPY.server);
    // No field is marked.
    expect(screen.getByLabelText("Password")).not.toHaveAttribute(
      "aria-invalid",
    );
  });

  it("says a rate limit is one, with no countdown", async () => {
    const { user } = await logIn();
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "TOO_MANY", status: 429 },
    });
    await fillAndSubmit(user);
    expect(await screen.findByText(AUTH_COPY.rateLimited)).toBeVisible();
  });

  it("says the connection dropped when the request never arrived", async () => {
    const { user } = await logIn();
    client.email.mockRejectedValue(new TypeError("Failed to fetch"));
    await fillAndSubmit(user);
    expect(await screen.findByText(AUTH_COPY.network)).toBeVisible();
  });

  // Round 71 · 421: Au2's faults open NOT CREATED; Log in keeps its own.
  it.each([
    [
      "the server's",
      () => {
        client.email.mockResolvedValue({
          data: undefined,
          error: { code: "INTERNAL", status: 500 },
        });
      },
      AUTH_COPY.server,
    ],
    [
      "a rate limit's",
      () => {
        client.email.mockResolvedValue({
          data: undefined,
          error: { code: "TOO_MANY", status: 429 },
        });
      },
      AUTH_COPY.rateLimited,
    ],
    [
      "the connection's",
      () => {
        client.email.mockRejectedValue(new TypeError("Failed to fetch"));
      },
      AUTH_COPY.network,
    ],
  ])("opens %s band Not logged in", async (_, fails, message) => {
    fails();
    const { user } = await logIn();
    await fillAndSubmit(user);

    await waitFor(() => {
      expect(part("failure-band")).toHaveTextContent(
        `${AUTH_KICKER}${message}`,
      );
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      `Not logged in. ${message}`,
    );
  });

  it("tries again with what was typed", async () => {
    const { user, onSignedIn } = await logIn();
    client.email
      .mockResolvedValueOnce({
        data: undefined,
        error: { code: "INTERNAL", status: 500 },
      })
      .mockResolvedValueOnce({ data: {}, error: undefined });
    await fillAndSubmit(user);
    // Round 47 #121: the band has no button of its own. The retry is the
    // primary, relabelled Try again (Au4), and the failure puts focus on it.
    const band = await waitFor(() => {
      const found = part("failure-band");
      expect(found).not.toBeNull();
      return found;
    });
    expect(within(band ?? document.body).queryByRole("button")).toBeNull();
    const primary = screen.getByRole("button", { name: "Try again" });
    expect(screen.queryByRole("button", { name: "Log in" })).toBeNull();
    // Read with what failed, which the band hides while the status region
    // says it (#1639 A12).
    expect(primary).toHaveAttribute("aria-describedby", "auth-band-message");
    expect(primary).toHaveAccessibleDescription(
      band?.querySelector("#auth-band-message")?.textContent ?? "missing",
    );
    await waitFor(() => {
      expect(primary).toHaveFocus();
    });
    await user.click(primary);

    await waitFor(() => {
      expect(onSignedIn).toHaveBeenCalledTimes(1);
    });
    expect(client.email).toHaveBeenLastCalledWith({
      email: "dana.k@hey.com",
      password: PASSPHRASE,
    });
  });
});

describe("Au5 · Google in flight", () => {
  it("breathes, stays a live control, and goes to Google with the answer", async () => {
    const { user, leave } = await logIn();
    // At rest Google's own full-colour "G" leads the label — the official
    // asset, as Google's branding guidelines require (PR #104) — and it is
    // decoration: the words are the button's name.
    const mark = part("google-button")?.querySelector("img");
    expect(mark).toHaveAttribute("src", "/brand/google-g.png");
    expect(mark).toHaveAttribute("alt", "");
    expect(mark).toHaveAttribute("width", "20");
    expect(mark).toHaveAttribute("height", "20");
    expect(mark).toHaveClass("size-5");
    // Round 26 #13: Google's light spec in our pill, 48 high, and the dark
    // set keyed on the theme — its colours, not T1's.
    expect(part("google-button")).toHaveClass(
      "target",
      "h-12",
      "w-full",
      "rounded-pill",
      "border",
      "font-semibold",
      "border-[#747775]",
      "bg-[#FFFFFF]",
      "text-[#1F1F1F]",
      "dark:border-[#8E918F]",
      "dark:bg-[#131314]",
      "dark:text-[#E3E3E3]",
    );
    const answer = Promise.withResolvers<unknown>();
    client.social.mockReturnValue(answer.promise);
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );

    const google = part("google-button");
    expect(google).toHaveAttribute("data-state", "pending");
    expect(google).toHaveAttribute("aria-busy", "true");
    expect(google).not.toHaveAttribute("disabled");
    expect(google?.querySelectorAll(".breathe")).toHaveLength(2);
    expect(google).toHaveTextContent("Opening Google");
    expect(client.social).toHaveBeenCalledWith(
      {
        provider: "google",
        callbackURL: "/closet",
        errorCallbackURL: "/auth/login?redirect=%2Fcloset",
        disableRedirect: true,
      },
      {},
    );

    await act(async () => {
      answer.resolve({
        data: { url: "https://accounts.example/consent" },
        error: undefined,
      });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(leave).toHaveBeenCalledWith("https://accounts.example/consent");
    });
    expect(part("google-button")).not.toHaveAttribute("data-state");
  });

  it("is cancelled by Log in: the late answer is dropped, not followed", async () => {
    const { user, leave } = await logIn();
    const answer = Promise.withResolvers<unknown>();
    client.social.mockReturnValue(answer.promise);
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
    });
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await fillAndSubmit(user);

    // At rest at once, not when the abandoned answer eventually lands.
    expect(part("google-button")).not.toHaveAttribute("data-state");
    expect(part("google-button")).not.toHaveAttribute("aria-busy");
    expect(part("google-button")).toHaveTextContent("Continue with Google");

    await act(async () => {
      answer.resolve({
        data: { url: "https://accounts.example/consent" },
        error: undefined,
      });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(part("google-button")).not.toHaveAttribute("data-state");
    });
    expect(leave).not.toHaveBeenCalled();
  });

  it("says nothing when a cancelled attempt fails after all", async () => {
    const { user } = await logIn();
    const answer = Promise.withResolvers<unknown>();
    client.social.mockReturnValue(answer.promise);
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
    });
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await fillAndSubmit(user);
    await screen.findByText(AUTH_COPY.wrongPassword);

    await act(async () => {
      answer.resolve({ data: undefined, error: { status: 502 } });
      await Promise.resolve();
    });

    // The runner moved on to Log in; a band for the button they abandoned
    // would sit over the form they are using.
    await waitFor(() => {
      expect(client.social).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText(AUTH_COPY.google)).toBeNull();
    expect(part("control-failure")).toBeNull();
  });
});

/**
 * #696: Google, then Log in (which cancels it), then Google again while
 * the first answer is still out. The second press is a fresh attempt, and
 * only its answer counts.
 */
async function pressGoogleAgainAfterLogIn() {
  const session = await logIn();
  const first = Promise.withResolvers<unknown>();
  const second = Promise.withResolvers<unknown>();
  client.social
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  client.email.mockResolvedValue({
    data: undefined,
    error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
  });
  const google = () =>
    screen.getByRole("button", { name: "Continue with Google" });
  await session.user.click(google());
  await fillAndSubmit(session.user);
  await screen.findByText(AUTH_COPY.wrongPassword);
  await session.user.click(google());
  return { ...session, first, second };
}

/**
Lets every answer already given run its course.
*/
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const CONSENT = (n: string) => ({
  data: { url: `https://accounts.example/consent-${n}` },
  error: undefined,
});

describe("Au5 · Google pressed again after Log in cancelled it (#696)", () => {
  it("reaches Google afresh rather than waiting on the cancelled attempt", async () => {
    await pressGoogleAgainAfterLogIn();

    expect(client.social).toHaveBeenCalledTimes(2);
    expect(part("google-button")).toHaveAttribute("data-state", "pending");
    expect(part("google-button")).toHaveTextContent("Opening Google");
  });

  it("shows no band for the cancelled attempt's late failure, pending or after", async () => {
    const { first, second, leave } = await pressGoogleAgainAfterLogIn();

    first.resolve({ data: undefined, error: { status: 502 } });
    await settle();
    expect(part("control-failure")).toBeNull();
    expect(screen.queryByText(AUTH_COPY.google)).toBeNull();
    expect(part("google-button")).toHaveAttribute("data-state", "pending");

    second.resolve(CONSENT("second"));
    await settle();
    expect(leave).toHaveBeenCalledExactlyOnceWith(
      "https://accounts.example/consent-second",
    );
    expect(part("control-failure")).toBeNull();
    expect(screen.queryByText(AUTH_COPY.google)).toBeNull();
  });

  it("follows the new attempt's answer, never the cancelled one's", async () => {
    const { first, second, leave } = await pressGoogleAgainAfterLogIn();

    first.resolve(CONSENT("first"));
    await settle();
    expect(leave).not.toHaveBeenCalled();
    expect(part("google-button")).toHaveAttribute("data-state", "pending");

    second.resolve(CONSENT("second"));
    await settle();
    expect(leave).toHaveBeenCalledExactlyOnceWith(
      "https://accounts.example/consent-second",
    );
  });

  it("puts Google's band under it when the new attempt fails", async () => {
    const { first, second, leave } = await pressGoogleAgainAfterLogIn();

    second.resolve({ data: undefined, error: { status: 502 } });
    await settle();
    expect(part("control-failure")).toHaveTextContent(AUTH_COPY.google);
    expect(screen.getByRole("status")).toHaveTextContent(AUTH_COPY.google);
    expect(part("google-button")).not.toHaveAttribute("data-state");

    // The cancelled attempt answering afterwards changes nothing.
    first.resolve(CONSENT("first"));
    await settle();
    expect(leave).not.toHaveBeenCalled();
    expect(part("control-failure")).toHaveTextContent(AUTH_COPY.google);
  });
});

describe("Au6 · a refusal Google's round trip brought back", () => {
  it("says a password account's address as NOT LOGGED IN on Au1, with no retry (R60·324)", async () => {
    await logIn({ returnedError: "account_not_linked" });
    const band = part("control-failure");
    expect(band).toHaveTextContent(
      "Not logged inThat address already has an account. Log in with your password, or reset it.",
    );
    expect(
      within(band ?? document.body).queryByRole("button", {
        name: "Try again",
      }),
    ).toBeNull();
  });

  it("says an address with no account as NOT LOGGED IN on Au1, where Au2 says NOT CREATED (round 28 #9, Design 421)", async () => {
    await logIn({ returnedError: "signup_disabled" });
    expect(part("control-failure")).toHaveTextContent(
      "Not logged inNo account uses that Google address. Create one first.",
    );
  });

  it("shows the band for any code but the runner's own cancel", async () => {
    await logIn({ returnedError: "invalid_code" });
    const band = part("control-failure");
    expect(band).toHaveTextContent("Not logged in");
    expect(band).toHaveTextContent(AUTH_COPY.google);
    // Under the button, as every band Google owns is (round 29 #13).
    expect(band?.previousElementSibling).toBe(part("google-button"));
  });

  it("returns to rest, silently, when consent was cancelled", async () => {
    await logIn({ returnedError: "access_denied" });
    expect(part("control-failure")).toBeNull();
    expect(screen.queryByText(AUTH_COPY.google)).toBeNull();
  });

  it("tries Google afresh from that band, and the band goes", async () => {
    const { user, leave } = await logIn({ returnedError: "invalid_code" });
    client.social.mockResolvedValue({
      data: { url: "https://accounts.example/consent" },
      error: undefined,
    });

    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(leave).toHaveBeenCalledWith("https://accounts.example/consent");
    });
    expect(client.social).toHaveBeenCalledTimes(1);
    expect(part("control-failure")).toBeNull();
  });
});

/**
 * #1547 (D-221): the region says the closed notice's kicker, so the notice
 * draws it for the eye only. Nothing else in it says "Account closed".
 */
function expectKickerHeardOnce(): void {
  const kickers = [
    ...document.querySelectorAll("[data-part='account-closed'] *"),
  ].filter((element) => element.textContent === "Account closed");
  expect(kickers).toHaveLength(1);
  expect(kickers[0]?.closest("[aria-hidden='true']")).not.toBeNull();
}

/**
 * Design-deltas item 23 (round 27, "Au1 account closed Google"): *"D4's
 * band on Au1, over the empty form, no case line. Same for a password
 * log-in."* Shown only once the password checks out, so it does confirm
 * the password — accepted by the owner, as the account cannot be used.
 */
describe("item 23 · a closed account", () => {
  // The kicker alone: the band carries the sentences, and browse mode
  // reads the band, so the region saying them all again was heard twice.
  const CLOSED_STATUS = "Account closed.";

  it("draws the notice over the form when the ban gate refuses a password log-in", async () => {
    const { user, onSignedIn } = await logIn();
    expect(part("account-closed")).toBeNull();
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "ACCOUNT_CLOSED", status: 403, message: "spam" },
    });
    await fillAndSubmit(user);

    const notice = await waitFor(() => {
      const found = part("account-closed");
      expect(found).not.toBeNull();
      return found;
    });
    // Over the form: the first thing in the form's region.
    expect(part("form")?.firstElementChild).toBe(notice);
    expect(notice).toHaveTextContent(
      "Think we got it wrong? Reply to the email we sent you.",
    );
    // Not Au4's band, not Au3's field, and not the operator's reason.
    expect(part("failure-band")).toBeNull();
    expect(part("form")).not.toHaveAttribute("data-state");
    expect(screen.getByLabelText("Password")).not.toHaveAttribute(
      "aria-invalid",
    );
    expect(document.body).not.toHaveTextContent("spam");
    expect(screen.getByRole("status").textContent).toBe(CLOSED_STATUS);
    expectKickerHeardOnce();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("goes when the next log-in is refused for another reason", async () => {
    const { user } = await logIn();
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "ACCOUNT_CLOSED", status: 403 },
    });
    await fillAndSubmit(user);
    await screen.findByText(
      "This account was closed for breaking the community rules.",
    );

    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "INTERNAL", status: 500 },
    });
    await user.click(screen.getByRole("button", { name: "Log in" }));

    await waitFor(() => {
      expect(part("failure-band")).not.toBeNull();
    });
    expect(part("account-closed")).toBeNull();
  });

  it("goes when Google is pressed after it, and Google's failure is heard (#2243)", async () => {
    const { user } = await logIn();
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "ACCOUNT_CLOSED", status: 403 },
    });
    await fillAndSubmit(user);
    await waitFor(() => {
      expect(part("account-closed")).not.toBeNull();
    });

    client.social.mockResolvedValue({
      data: undefined,
      error: { status: 502 },
    });
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await waitFor(() => {
      expect(part("control-failure")).not.toBeNull();
    });
    expect(part("account-closed")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(AUTH_COPY.google);
  });

  it("draws the notice, and no Au6 band, when Google's round trip comes back closed", async () => {
    await logIn({ returnedError: "ACCOUNT_CLOSED" });
    const notice = part("account-closed");
    expect(notice).toHaveTextContent(
      "Account closedThis account was closed for breaking the community rules.",
    );
    expect(part("form")?.firstElementChild).toBe(notice);
    expect(part("control-failure")).toBeNull();
    expect(screen.queryByText(AUTH_COPY.google)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(CLOSED_STATUS);
    expectKickerHeardOnce();
  });

  it("clears when the password form is submitted, so a wrong password shows Au3 alone", async () => {
    const { user } = await logIn({ returnedError: "ACCOUNT_CLOSED" });
    expect(part("account-closed")).not.toBeNull();
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
    });
    await fillAndSubmit(user);

    expect(await screen.findByText(AUTH_COPY.wrongPassword)).toBeVisible();
    expect(part("account-closed")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Not logged in\. One field needs a fix\.$/u,
    );
  });

  it("clears on a submit even before the form's answer is back", async () => {
    const { user } = await logIn({ returnedError: "ACCOUNT_CLOSED" });
    client.email.mockReturnValue(
      new Promise(() => {
        // Never answers: only the press is under test.
      }),
    );
    await fillAndSubmit(user);
    await waitFor(() => {
      expect(part("account-closed")).toBeNull();
    });
  });

  it("clears once the runner tries Google again", async () => {
    const { user } = await logIn({ returnedError: "ACCOUNT_CLOSED" });
    client.social.mockResolvedValue({
      data: { url: "https://accounts.example/consent" },
      error: undefined,
    });
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await waitFor(() => {
      expect(part("account-closed")).toBeNull();
    });
  });
});

describe("Au6 · Google failed", () => {
  it("puts the band under Google, not above Log in, and says so once", async () => {
    const { user, leave } = await logIn();
    client.social.mockResolvedValue({
      data: undefined,
      error: { status: 502 },
    });
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );

    const band = await waitFor(() => {
      const found = part("control-failure");
      expect(found).not.toBeNull();
      return found;
    });
    expect(band).toHaveTextContent("Not logged in");
    expect(band).toHaveTextContent(AUTH_COPY.google);
    // Au6 as round 33 draws it: a control failure, not the form's band
    // (R-128), with Try again as its one filled thing.
    expect(band).toHaveAttribute("data-state", "google-failed");
    expect(part("failure-band")).toBeNull();
    expect(
      within(band ?? document.body).getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
    // The band belongs to the button that failed, directly under it
    // (round 29 #13), and nothing of Google's sits above the button.
    expect(band?.previousElementSibling).toBe(part("google-button"));
    expect(part("google-button")?.previousElementSibling).not.toHaveAttribute(
      "data-part",
      "control-failure",
    );
    expect(band?.closest("form")).toBeNull();
    // One status region on the screen (Accessibility Contract rule 08):
    // the band is not a second one, and the page's region speaks for it.
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      `Not logged in. ${AUTH_COPY.google}`,
    );
    // #1123: heard once, so the band's words are hidden while the region
    // says them; Try again never is.
    const [kicker, message] = band?.children ?? [];
    expect(kicker).toHaveAttribute("aria-hidden", "true");
    expect(message).toHaveAttribute("aria-hidden", "true");
    expect(message).toHaveTextContent(AUTH_COPY.google);
    expect(leave).not.toHaveBeenCalled();
  });

  it.each([
    ["in the page", () => logIn(), true],
    [
      "from the round trip",
      () => logIn({ returnedError: "google_busy" }),
      false,
    ],
  ])(
    "says Google busy Not logged in on Au1, %s (Round 71 · 421)",
    async (_, render, isPressed) => {
      client.social.mockResolvedValue({
        data: undefined,
        error: { code: "google_busy", status: 429 },
      });
      const { user } = await render();
      if (isPressed) {
        await user.click(
          screen.getByRole("button", { name: "Continue with Google" }),
        );
      }
      await waitFor(() => {
        expect(part("control-failure")).toHaveTextContent(
          `${AUTH_KICKER}${AUTH_COPY.googleBusy}`,
        );
      });
    },
  );

  it("tries Google again from the band", async () => {
    const { user, leave } = await logIn();
    client.social
      .mockResolvedValueOnce({ data: undefined, error: { status: 502 } })
      .mockResolvedValueOnce({
        data: { url: "https://accounts.example/consent" },
        error: undefined,
      });
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(leave).toHaveBeenCalledWith("https://accounts.example/consent");
    });
    expect(part("control-failure")).toBeNull();
  });

  it("lets the form's own band speak first when both failed", async () => {
    const { user } = await logIn();
    client.social.mockResolvedValue({
      data: undefined,
      error: { status: 502 },
    });
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "INTERNAL", status: 500 },
    });
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await screen.findByText(AUTH_COPY.google);
    await fillAndSubmit(user);

    await screen.findByText(AUTH_COPY.server);
    expect(screen.getByRole("status")).toHaveTextContent(
      `Not logged in. ${AUTH_COPY.server}`,
    );
  });
});

describe("Au7 · signed out arrival", () => {
  beforeEach(() => {
    sessionStorage.setItem(CARRIED_EMAIL_KEY, "dana.k@hey.com");
  });
  afterEach(() => {
    sessionStorage.clear();
  });

  it("names the carried form in an ink notice above the heading, with no cross-link", async () => {
    await logIn({ carried: "garment" });

    const notice = part("session-notice");
    expect(notice).toHaveAttribute("data-state", "session-expired");
    // An ink block: a statement, not an error — no band, no yellow.
    expect(notice).toHaveAttribute("data-ground", "ink");
    expect(notice).toHaveTextContent("You were logged out");
    expect(notice).toHaveTextContent(
      /^You were logged outLog in and you're back on your garment\. What you typed wasn't kept\.$/u,
    );
    expect(notice?.nextElementSibling).toBe(
      screen.getByRole("heading", { name: "Log in" }),
    );
    expect(part("cross-link")).toBeNull();
  });

  it.each([
    ["run", "Log in and you're back on your run. What you typed wasn't kept."],
    [
      "settings",
      "Log in and you're back on your settings. What you typed wasn't kept.",
    ],
    // Every other signed-in form (D-155): no noun invented per form.
    [
      "page",
      "Log in and you're back where you were. What you typed wasn't kept.",
    ],
  ] as const)(
    "says where Log in returns for %s, and that nothing typed was kept (D-155)",
    async (carried, sentence) => {
      await logIn({ carried });
      expect(part("session-notice")?.lastElementChild?.textContent).toBe(
        sentence,
      );
    },
  );

  it("prefills the email from session storage, never from the URL", async () => {
    await logIn({ carried: "run" });
    await waitFor(() => {
      expect(screen.getByLabelText("Email")).toHaveValue("dana.k@hey.com");
    });
  });

  it("prefills nothing from storage that is not an email", async () => {
    sessionStorage.setItem(CARRIED_EMAIL_KEY, "<script>");
    await logIn({ carried: "run" });
    await waitFor(() => {
      expect(screen.getByLabelText("Password")).toHaveFocus();
    });
    expect(screen.getByLabelText("Email")).toHaveValue("");
  });

  it("prefills nothing when storage refuses to be read", async () => {
    // What a browser with site data blocked does: touching the property
    // at all throws.
    const refused = vi
      .spyOn(globalThis, "sessionStorage", "get")
      .mockImplementation(() => {
        throw new DOMException("blocked", "SecurityError");
      });
    await logIn({ carried: "run" });
    await waitFor(() => {
      expect(screen.getByLabelText("Password")).toHaveFocus();
    });
    expect(screen.getByLabelText("Email")).toHaveValue("");
    refused.mockRestore();
  });

  it("reads the key the session-expiry carry writes", () => {
    // The wire name between this reader and its writer (the carry in
    // `ui/session-lapse`, and the e2e specs): changing it on one side
    // alone silently loses every prefilled email.
    expect(CARRIED_EMAIL_KEY).toBe("dialed.carried-email");
  });

  it("prefills when a form is carried after the page has mounted", async () => {
    const leave = vi.fn();
    const onSignedIn = vi.fn();
    const rootRoute = createRootRoute({ component: () => <Outlet /> });
    const page = createRoute({
      getParentRoute: () => rootRoute,
      path: "/auth/login",
      validateSearch: (search: Record<string, unknown>) => ({
        carried: search.carried === "run" ? ("run" as const) : undefined,
      }),
      component: function Page() {
        const { carried } = page.useSearch();
        return (
          <LogIn carried={carried} leave={leave} onSignedIn={onSignedIn} />
        );
      },
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([page]),
      history: createMemoryHistory({ initialEntries: ["/auth/login"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
    await screen.findByLabelText("Email");
    expect(screen.getByLabelText("Email")).toHaveValue("");
    expect(screen.getByLabelText("Password")).not.toHaveFocus();

    await act(async () => {
      await router.navigate({ to: "/auth/login", search: { carried: "run" } });
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Email")).toHaveValue("dana.k@hey.com");
    });
    expect(screen.getByLabelText("Password")).toHaveFocus();
  });

  it("puts focus in Password, the one thing left to type", async () => {
    await logIn({ carried: "run" });
    await waitFor(() => {
      expect(screen.getByLabelText("Password")).toHaveFocus();
    });
  });

  it("reads Password with the notice that its arrival focus skips, kicker first (#1637 A49)", async () => {
    await logIn({ carried: "run" });
    const password = screen.getByLabelText("Password");
    expect(password).toHaveAccessibleDescription(
      "You were logged out Log in and you're back on your run. What you typed wasn't kept.",
    );
    expect(password).toHaveAttribute(
      "aria-describedby",
      "session-notice-kicker session-notice",
    );
    expect(document.querySelector(`#${SESSION_NOTICE_IDS.sentence}`)).toBe(
      part("session-notice")?.lastElementChild,
    );
    expect(document.querySelector(`#${SESSION_NOTICE_IDS.kicker}`)).toBe(
      part("session-notice")?.firstElementChild,
    );
  });

  it("takes focus once: typing in Email after arrival stays in Email", async () => {
    const { user } = await logIn({ carried: "run" });
    await waitFor(() => {
      expect(screen.getByLabelText("Email")).toHaveValue("dana.k@hey.com");
    });
    const emailField = screen.getByLabelText("Email");

    await user.clear(emailField);
    await user.type(emailField, "dana@hey.com");

    expect(emailField).toHaveFocus();
    expect(emailField).toHaveValue("dana@hey.com");
    expect(screen.getByLabelText("Password")).toHaveValue("");
  });

  it("is plain Au2 when nothing was carried, and reads no stored email", async () => {
    await logIn();
    expect(part("session-notice")).toBeNull();
    expect(screen.getByLabelText("Password")).not.toHaveFocus();
    expect(screen.getByLabelText("Password")).not.toHaveAttribute(
      "aria-describedby",
    );
    expect(part("cross-link")).not.toBeNull();
    expect(screen.getByLabelText("Email")).toHaveValue("");
  });
});

describe("Au2 from Email confirmed's Log in (Design 381)", () => {
  beforeEach(() => {
    sessionStorage.setItem(CARRIED_EMAIL_KEY, "dana.k@hey.com");
  });
  afterEach(() => {
    sessionStorage.clear();
  });

  it("fills the address kept beside the URL, and is otherwise plain Au2", async () => {
    await logIn({ prefill: true });
    await waitFor(() => {
      expect(screen.getByLabelText("Email")).toHaveValue("dana.k@hey.com");
    });
    // Nobody was signed out: no notice, and the cross-link stays.
    expect(part("session-notice")).toBeNull();
    expect(part("cross-link")).not.toBeNull();
  });

  it("fills nothing without prefill, whatever is kept", async () => {
    await logIn();
    await screen.findByLabelText("Email");
    // Give the mount's effect its turn before looking.
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByLabelText("Email")).toHaveValue("");
  });
});

/**
A bare PasswordField, arriving or not.
*/
function ArrivingPassword({ isArrival }: Readonly<{ isArrival: boolean }>) {
  return (
    <PasswordField
      label="Password"
      autoComplete="current-password"
      value=""
      onChange={() => {
        // not typed into
      }}
      field={(name) => ({
        name,
        readOnly: false,
        "aria-invalid": undefined,
        "aria-describedby": undefined,
        onInput: () => {
          // nothing to clear
        },
      })}
      focusOnArrival={isArrival}
    />
  );
}

describe("PasswordField", () => {
  it("shows and hides what was typed, from inside the field's box", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <PasswordField
        label="Password"
        autoComplete="new-password"
        value="hunter2hunter2"
        onChange={() => {
          // read-only in this case
        }}
        field={(name) => ({
          name,
          readOnly: false,
          "aria-invalid": undefined,
          "aria-describedby": undefined,
          onInput: () => {
            // nothing to clear
          },
        })}
        hint="At least 10 characters."
      />,
    );
    const input = screen.getByLabelText("Password");
    // Only Au7's arrival takes focus; an ordinary form leaves it alone.
    expect(input).not.toHaveFocus();
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "new-password");
    expect(input).toHaveAttribute("name", "password");
    expect(screen.getByText("At least 10 characters.")).toBeVisible();

    // The name is the drawn word and nothing more (R57·255).
    const toggle = screen.getByRole("button", { name: "Show" });
    expect(toggle).toHaveTextContent(/^Show$/u);
    expect(toggle.querySelector(".sr-only")).toBeNull();
    expect(toggle).toHaveAttribute("type", "button");
    expect(toggle).toHaveAttribute("aria-controls", "password");
    // Said with the field it shows, "Show, Password", in a buttons list
    // where aria-controls is not spoken (#1637 A18).
    expect(toggle).toHaveAccessibleDescription("Password");
    expect(screen.getByText("Password").closest("label")).toHaveAttribute(
      "id",
      "password-label",
    );
    await user.click(toggle);
    expect(input).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: "Hide" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("is a text field's height: the toggle's 44px target fills the box rather than growing it", () => {
    // happy-dom lays nothing out, so this pins the class contract that
    // makes the heights equal; the auth demo measures them in a browser.
    // The box is 50 (`min-h-field`) with no vertical padding, and `target`
    // is 44 — so the toggle stretches to the box's 48 inside its border
    // and nothing grows it.
    render(<ArrivingPassword isArrival={false} />);
    const toggle = screen.getByRole("button", { name: "Show" });
    const box = toggle.parentElement;
    expect(box).toHaveClass("field-box", "min-h-field");
    expect(box).not.toHaveClass("py-3");
    expect(toggle).toHaveClass("target", "self-stretch");
    expect(toggle).not.toHaveClass("-my-3");
  });

  it.each([
    // No sentence of its own and none from the page: no attribute at all.
    [{}, undefined, "", ""],
    [
      { hint: "At least 10 characters." },
      undefined,
      "password-hint",
      "At least 10 characters.",
    ],
    [
      { hint: "At least 10 characters.", error: "Too short." },
      undefined,
      "password-message",
      "Too short.",
    ],
    [{}, "notice", "notice", "Signed out."],
    [
      { hint: "At least 10 characters." },
      "notice",
      "password-hint notice",
      "At least 10 characters. Signed out.",
    ],
  ] as const)(
    "is described by its own sentence (%o) and then the page's (%s)",
    (sentences, page, ids, heard) => {
      render(
        <>
          <span id="notice">Signed out.</span>
          <PasswordField
            label="Password"
            autoComplete="current-password"
            value=""
            onChange={vi.fn()}
            field={(name) => ({
              name,
              readOnly: false,
              "aria-invalid": undefined,
              "aria-describedby": "from-the-form",
              onInput: vi.fn(),
            })}
            {...sentences}
            describedBy={page}
          />
        </>,
      );
      const input = screen.getByLabelText("Password");
      expect(input.getAttribute("aria-describedby") ?? "").toBe(ids);
      expect(input).toHaveAccessibleDescription(heard);
    },
  );

  it("focuses when arrival is decided after it has mounted", () => {
    const { rerender } = render(<ArrivingPassword isArrival={false} />);
    expect(screen.getByLabelText("Password")).not.toHaveFocus();

    rerender(<ArrivingPassword isArrival />);

    expect(screen.getByLabelText("Password")).toHaveFocus();
  });

  it("survives being unmounted after focusing on arrival", async () => {
    const { unmount } = await renderWithRouter(
      <PasswordField
        label="Password"
        autoComplete="current-password"
        value=""
        onChange={() => {
          // not typed into
        }}
        field={(name) => ({
          name,
          readOnly: false,
          "aria-invalid": undefined,
          "aria-describedby": undefined,
          onInput: () => {
            // nothing to clear
          },
        })}
        focusOnArrival
      />,
    );
    expect(screen.getByLabelText("Password")).toHaveFocus();
    // React hands a callback ref `null` on the way out.
    expect(() => {
      unmount();
    }).not.toThrow();
  });
});

describe("AuthCrossLink and AuthLegal", () => {
  it("carries a deep link's way back across to the other form", async () => {
    await renderWithRouter(
      <LoginCrossLink carried={undefined} redirect="/feed/entry/01ENTRY" />,
    );
    expect(
      screen.getByRole("link", { name: "Create an account" }),
    ).toHaveAttribute(
      "href",
      "/auth/signup?redirect=%2Ffeed%2Fentry%2F01ENTRY",
    );
  });

  it("carries the way back from sign-up to log-in too", async () => {
    await renderWithRouter(
      <AuthCrossLink
        prompt="Have an account?"
        to="/auth/login"
        label="Log in"
        redirect="/@ravi_k"
      />,
    );
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute(
      "href",
      "/auth/login?redirect=%2F%40ravi_k",
    );
  });

  it("reads as one sentence with an ink link, never pink", async () => {
    await renderWithRouter(
      <AuthCrossLink
        prompt="Have an account?"
        to="/auth/login"
        label="Log in"
      />,
    );
    const link = screen.getByRole("link", { name: "Log in" });
    expect(link).toHaveAttribute("href", "/auth/login");
    expect(link).toHaveClass("text-ink", "font-bold", "underline");
    expect(link).not.toHaveClass("text-cold-text");
    expect(part("cross-link")).toHaveTextContent(/^Have an account\? Log in$/u);
  });

  it("carries Au2's terms and age lines at micro (round 27 #12; D-52, D-71)", async () => {
    await renderWithRouter(<AuthLegal />);
    const legal = screen.getByText(
      "dialed.run is for runners 18 and over.",
    ).parentElement;
    expect(legal).toHaveClass("text-micro", "text-muted");
    expect(legal).toHaveTextContent(
      /^By creating an account you agree to the Terms and have read the Privacy policy\. Your runs count, without your name, in anonymous totals like the weather guides\. You can turn that off in Settings\.dialed\.run is for runners 18 and over\.$/u,
    );
    // D-108 E, round 32 frame 2b: one sentence, verbatim, and no checkbox.
    expect(TOTALS_LINE).toBe(
      "Your runs count, without your name, in anonymous totals like the weather guides. You can turn that off in Settings.",
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    const terms = screen.getByRole("link", { name: "Terms" });
    expect(terms).toHaveAttribute("href", "/terms");
    expect(terms).toHaveClass("text-ink", "underline", "underline-offset-4");
    const policy = screen.getByRole("link", { name: "Privacy policy" });
    expect(policy).toHaveAttribute("href", "/privacy");
    expect(policy).toHaveClass("text-ink", "underline", "underline-offset-4");
  });
});

describe("CredentialFields (round 26 #7, #18)", () => {
  const form = {
    field: (name: string) => ({
      name,
      readOnly: false,
      "aria-invalid": undefined,
      "aria-describedby": undefined,
      onInput: () => {
        // nothing to clear
      },
    }),
    fieldErrors: { email: "Enter your email address." },
  };

  it("is email then password, wired for sign-up's hint and autocomplete", () => {
    render(
      <CredentialFields
        form={form}
        email="dana.k@hey.com"
        onEmail={vi.fn()}
        password=""
        onPassword={vi.fn()}
        passwordAutoComplete="new-password"
        passwordHint="At least 10 characters."
      />,
    );
    const email = screen.getByLabelText(CREDENTIAL_LABELS.email);
    expect(CREDENTIAL_LABELS).toStrictEqual({
      email: "Email",
      password: "Password",
    });
    expect(email).toHaveAttribute("type", "email");
    expect(email).toHaveAttribute("autocomplete", "email");
    expect(email).toHaveAttribute("name", "email");
    expect(email).toHaveValue("dana.k@hey.com");
    expect(screen.getByText("Enter your email address.")).toBeVisible();
    const password = screen.getByLabelText(CREDENTIAL_LABELS.password);
    expect(password).toHaveAttribute("autocomplete", "new-password");
    expect(password).not.toHaveFocus();
    // No arrival, so no notice to be read with: the hint alone.
    expect(password).toHaveAttribute("aria-describedby", "password-hint");
    expect(screen.getByText("At least 10 characters.")).toBeVisible();
    expect(email.compareDocumentPosition(password)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("carries log-in's autocomplete, no hint, and Au7's focus", () => {
    render(
      <CredentialFields
        form={{ ...form, fieldErrors: {} }}
        email=""
        onEmail={vi.fn()}
        password=""
        onPassword={vi.fn()}
        passwordAutoComplete="current-password"
        focusPasswordOnArrival
      />,
    );
    const password = screen.getByLabelText(CREDENTIAL_LABELS.password);
    expect(password).toHaveAttribute("autocomplete", "current-password");
    expect(password).toHaveFocus();
    // Arrival focus skips Au7's notice, so the field points at it.
    expect(password).toHaveAttribute(
      "aria-describedby",
      "session-notice-kicker session-notice",
    );
    expect(screen.queryByText(/characters/u)).toBeNull();
  });
});

describe("Au1 and Au2, signed-out forms: a lapsed session (Au7, D-155)", () => {
  it("carries nothing to log-in", async () => {
    carriedSince();
    await logIn();

    expect(carriedSince()).toEqual([undefined]);
  });
});

describe("Delete account's sign-in again (ACC-9)", () => {
  it.each([
    [
      "Google didn't answer",
      { status: 502 },
      "Not confirmedGoogle didn't answer. Try again.Try again",
    ],
    [
      "the hour's Google sign-ins are taken",
      { code: "google_busy", status: 429 },
      "Not confirmedLots of people are using Google sign-in right now. Try again in a few minutes.",
    ],
  ])(
    "says Not confirmed when %s, with no email to use instead",
    async (_, error, band) => {
      client.social.mockResolvedValue({ data: undefined, error });
      render(<Reauth leave={vi.fn()} />);

      await userEvent
        .setup()
        .click(screen.getByRole("button", { name: "Continue with Google" }));

      await waitFor(() => {
        expect(part("control-failure")?.textContent).toBe(band);
      });
    },
  );
});
