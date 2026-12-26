import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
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
import { useState } from "react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DURATION } from "../../src/ui/motion";

import {
  INVITE_COPY,
  regionBlockedCopy,
  TURNSTILE_REFUSED,
} from "../../src/lib/contracts/access";
import { signUpSchema } from "../../src/lib/contracts";
import { AUTH_COPY, NOT_CREATED } from "../../src/modules/auth/auth-copy";
import {
  AuthCrossLink,
  AuthPage,
  BirthDateField,
  CredentialFields,
  InviteCodeField,
  InviteOnlyLine,
  RequestAccessLink,
  SIGN_UP_LABELS,
  SignUpClosedHere,
  useAuthForm,
} from "../../src/modules/auth/components/auth-page";
import { signUp } from "../../src/modules/auth/credentials";
import { useGoogleSignIn } from "../../src/modules/auth/components/google-button";
import { AccountClosed } from "../../src/modules/safety/runners/components/AccountClosed";
import { fakeAuthClient } from "../auth/fake-auth-client";

/**
 * Au2 in the invite stage (task 126, ACC-5; round 26 #20, round 27 #12),
 * driven the way the sign-up route drives it, with only Better Auth's
 * network client replaced and the Turnstile widget standing in as a slot
 * that has already answered.
 */
const client = { social: vi.fn(), signUp: vi.fn() };

const TOKEN = "turnstile-answer";

function SignUp({
  leave,
  onSignedUp,
  returnedError,
  isInviteOnly = true,
}: Readonly<{
  leave: (url: string) => void;
  onSignedUp: () => void;
  returnedError?: string | undefined;
  isInviteOnly?: boolean;
}>) {
  const [inviteCode, setInviteCode] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const google = useGoogleSignIn({
    callbackURL: "/",
    errorCallbackURL: "/auth/signup",
    returnedError,
    leave,
    admission: () => ({ inviteCode, birthDate, turnstileToken: TOKEN }),
  });
  const { form, cause } = useAuthForm({
    schema: signUpSchema(),
    action: (values) => signUp(values, TOKEN),
    successMessage: "Check your email.",
    labels: SIGN_UP_LABELS,
    onSuccess: async () => {
      onSignedUp();
      await Promise.resolve();
    },
  });
  return (
    <AuthPage
      heading="Create account"
      kicker={NOT_CREATED}
      submitLabel="Create account"
      pendingLabel="Creating account"
      form={form}
      cause={cause}
      google={google}
      closed={<AccountClosed />}
      turnstile={<span data-part="turnstile-slot" />}
      requestLink={<RequestAccessLink isInviteOnly={isInviteOnly} />}
      intro={<InviteOnlyLine isInviteOnly={isInviteOnly} />}
      onSubmit={() => {
        void form.submit({ inviteCode, birthDate, email, password });
      }}
    >
      <InviteCodeField
        form={form}
        value={inviteCode}
        onChange={setInviteCode}
        isInviteOnly={isInviteOnly}
      />
      <BirthDateField form={form} value={birthDate} onChange={setBirthDate} />
      <CredentialFields
        form={form}
        email={email}
        onEmail={setEmail}
        password={password}
        onPassword={setPassword}
        passwordAutoComplete="new-password"
      />
    </AuthPage>
  );
}

async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/auth/signup"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

async function closedPage(isClosed = true) {
  await renderWithRouter(
    <SignUpClosedHere
      heading="Create account"
      isClosed={isClosed}
      crossLink={
        <AuthCrossLink
          prompt="Have an account?"
          to="/auth/login"
          label="Log in"
        />
      }
    >
      <form aria-label="The sign-up form" />
    </SignUpClosedHere>,
  );
}

async function signUpPage(
  overrides: Partial<Parameters<typeof SignUp>[0]> = {},
) {
  const leave = vi.fn();
  const onSignedUp = vi.fn();
  await renderWithRouter(
    <SignUp leave={leave} onSignedUp={onSignedUp} {...overrides} />,
  );
  return { leave, onSignedUp, user: userEvent.setup() };
}

const part = (name: string) =>
  document.querySelector<HTMLElement>(`[data-part='${CSS.escape(name)}']`);

const PASSPHRASE = ["a", "long", "passphrase"].join("-");

const BIRTH_DATE = "1990-04-21";

/**
 * The date control is the platform's, which takes no typing in happy-dom;
 * a change event with the value it would produce stands in for the picker.
 */
function pickBirthDate(date: string): void {
  fireEvent.change(screen.getByLabelText("Date of birth"), {
    target: { value: date },
  });
}

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  code: string,
  birthDate = BIRTH_DATE,
): Promise<void> {
  if (code !== "") await user.type(screen.getByLabelText("Invite code"), code);
  if (birthDate !== "") pickBirthDate(birthDate);
  await user.type(screen.getByLabelText("Email"), "maya@example.com");
  await user.type(screen.getByLabelText("Password"), PASSPHRASE);
}

beforeEach(() => {
  fakeAuthClient({
    signIn: { social: client.social },
    signUp: { email: client.signUp },
  });
  client.social.mockReset();
  client.signUp.mockReset();
});

describe("Au2 · invite stage at rest", () => {
  it("asks for the code first, says why, and offers Au5 under Google", async () => {
    await signUpPage();
    // Round 55 · 178: TYPE.small in --quiet, 8 under the title — first in
    // the form's column, pulled up from the panel's 28.
    const why = screen.getByText("dialed.run is invite-only for now.");
    expect(why).toBeVisible();
    expect(why).toHaveClass("text-small", "text-quiet", "-mt-5");
    expect(why).not.toHaveClass("text-body");
    expect(part("form")?.firstElementChild).toBe(why);
    const fields = [...document.querySelectorAll("input")].map(
      (input) => input.name,
    );
    expect(fields.slice(0, 4)).toStrictEqual([
      "inviteCode",
      "birthDate",
      "email",
      "password",
    ]);
    const link = within(part("request-access") ?? document.body).getByRole(
      "link",
      { name: "Request access" },
    );
    expect(link).toHaveAttribute("href", "/account/request-access");
    expect(part("request-access")).toHaveTextContent("No code? Request access");
    // Left, with the legal lines: only the foot's cross-link is centred.
    expect(part("request-access")).not.toHaveClass("text-center");
    expect(part("google-button")?.nextElementSibling).toBe(
      part("request-access"),
    );
  });

  it("puts Turnstile directly above the primary (round 27 #12)", async () => {
    await signUpPage();
    expect(part("turnstile-slot")?.nextElementSibling).toBe(
      screen.getByRole("button", { name: "Create account" }),
    );
  });

  it("drops the field, its line and the link when invite-only is off", async () => {
    await signUpPage({ isInviteOnly: false });
    expect(screen.queryByLabelText("Invite code")).toBeNull();
    expect(screen.queryByText("dialed.run is invite-only for now.")).toBeNull();
    expect(part("request-access")).toBeNull();
  });
});

describe("Au2 · submitting with a code", () => {
  it("sends the code and the Turnstile answer beside the account", async () => {
    client.signUp.mockResolvedValue({ data: {}, error: undefined });
    const { user, onSignedUp } = await signUpPage();
    await fill(user, "dial-7k3p-2qxm");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => {
      expect(onSignedUp).toHaveBeenCalledTimes(1);
    });
    expect(client.signUp).toHaveBeenCalledWith(
      { email: "maya@example.com", password: PASSPHRASE, name: "" },
      {
        headers: {
          "x-invite-code": "DIAL-7K3P-2QXM",
          "x-birth-date": BIRTH_DATE,
          "x-turnstile-token": TOKEN,
        },
      },
    );
  });

  it("says a missing code on the field, before any round trip", async () => {
    const { user } = await signUpPage();
    await fill(user, "");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(INVITE_COPY.missing)).toBeVisible();
    expect(client.signUp).not.toHaveBeenCalled();
  });

  it("lands a refused code on the code field, in the board's words", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "INVITE_INVALID", status: 400 },
    });
    const { user } = await signUpPage();
    await fill(user, "DIAL-7K3P-2QXM");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(INVITE_COPY.invalid)).toBeVisible();
    expect(screen.getByLabelText("Invite code")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(part("failure-band")).toBeNull();
    // Round 71 · 421: the runner was creating an account, so the page's
    // opener is Not created, as its Google refusals say.
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Not created\. One field needs a fix\.$/u,
    );
  });

  it("puts a Turnstile refusal in the band as NOT SENT", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "TURNSTILE_REFUSED", status: 403 },
    });
    const { user } = await signUpPage();
    await fill(user, "DIAL-7K3P-2QXM");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    const band = await waitFor(() => {
      const found = part("failure-band");
      expect(found).not.toBeNull();
      return found;
    });
    expect(band).toHaveTextContent("Not sent");
    expect(band).toHaveTextContent(TURNSTILE_REFUSED);
    expect(band).not.toHaveTextContent("Not logged in");
    expect(screen.getByRole("status")).toHaveTextContent(
      `Not sent. ${TURNSTILE_REFUSED}`,
    );
  });
});

/**
 * Round 71 · 421 (owner, 2026-12-09): every refusal band on Au2 opens NOT
 * CREATED, a server or network fault included, since a runner creating an
 * account was never signing in. Log in keeps "Not logged in"
 * (auth-page.dom.test.tsx).
 */
describe("Au2 · a fault opens NOT CREATED (Round 71 · 421)", () => {
  it.each([
    [
      "the server's",
      () => {
        client.signUp.mockResolvedValue({
          data: undefined,
          error: { code: "INTERNAL", status: 500 },
        });
      },
      AUTH_COPY.server,
    ],
    [
      "a rate limit's",
      () => {
        client.signUp.mockResolvedValue({
          data: undefined,
          error: { code: "TOO_MANY", status: 429 },
        });
      },
      AUTH_COPY.rateLimited,
    ],
    [
      "the connection's",
      () => {
        client.signUp.mockRejectedValue(new TypeError("Failed to fetch"));
      },
      AUTH_COPY.network,
    ],
  ])("opens %s band on the form with it", async (_, fails, message) => {
    fails();
    const { user } = await signUpPage();
    await fill(user, "DIAL-7K3P-2QXM");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    const band = await waitFor(() => {
      const found = part("failure-band");
      expect(found).not.toBeNull();
      return found;
    });
    expect(band).toHaveTextContent(`${NOT_CREATED}${message}`);
    expect(band).not.toHaveTextContent("Not logged in");
    expect(screen.getByRole("status")).toHaveTextContent(
      `Not created. ${message}`,
    );
  });

  it.each([
    ["Google's fault", { status: 503 }, AUTH_COPY.google, 1],
    [
      "Google busy",
      { code: "google_busy", status: 429 },
      AUTH_COPY.googleBusy,
      0,
    ],
  ])(
    "opens %s band under Google with it",
    async (_, error, message, retries) => {
      client.social.mockResolvedValue({ data: undefined, error });
      const { user } = await signUpPage();
      await user.click(
        screen.getByRole("button", { name: "Continue with Google" }),
      );

      const band = await waitFor(() => {
        const found = part("control-failure");
        expect(found).toHaveTextContent(message);
        return found;
      });
      expect(band).toHaveTextContent(`${NOT_CREATED}${message}`);
      expect(band).not.toHaveTextContent("Not logged in");
      expect(screen.getByRole("status")).toHaveTextContent(
        `Not created. ${message}`,
      );
      // The kicker alone changes: busy still offers no Try again (round 28 #9).
      expect(
        within(band ?? document.body).queryAllByRole("button", {
          name: "Try again",
        }),
      ).toHaveLength(retries);
    },
  );

  it.each([
    ["a fault", "invalid_code", AUTH_COPY.google],
    ["Google busy", "google_busy", AUTH_COPY.googleBusy],
    [
      "an address with no account",
      "signup_disabled",
      AUTH_COPY.googleNoAccount,
    ],
    [
      "an address Google is not a login of",
      "account_not_linked",
      AUTH_COPY.googleNotLinked,
    ],
  ])(
    "opens %s that Google's round trip brought back with it",
    async (_, returnedError, message) => {
      await signUpPage({ returnedError });
      expect(part("control-failure")).toHaveTextContent(
        `${NOT_CREATED}${message}`,
      );
    },
  );
});

describe("one band at a time (Round 55 · 177)", () => {
  it("replaces the form's band with Google's when Google fails next, and Google's with the form's when the form is pressed again", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "TURNSTILE_REFUSED", status: 403 },
    });
    client.social.mockResolvedValue({
      data: undefined,
      error: { status: 503 },
    });
    const { user } = await signUpPage();
    await fill(user, "DIAL-7K3P-2QXM");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => {
      expect(part("failure-band")).not.toBeNull();
    });

    // Google fails next: its band, under its button, and the form's goes.
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await waitFor(() => {
      expect(part("control-failure")).toHaveTextContent(AUTH_COPY.google);
    });
    expect(part("failure-band")).toBeNull();
    expect(screen.getByRole("status")).not.toHaveTextContent(TURNSTILE_REFUSED);
    // The form's primary is itself again, not the form band's Try again.
    expect(
      screen.getByRole("button", { name: "Create account" }),
    ).toBeInTheDocument();

    // Pressing the form again clears Google's band.
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => {
      expect(part("failure-band")).toHaveTextContent(TURNSTILE_REFUSED);
    });
    expect(part("control-failure")).toBeNull();
  });
});

describe("Au2 · Google in the invite stage", () => {
  it("asks to sign up with the code and the Turnstile answer", async () => {
    client.social.mockResolvedValue({
      data: { url: "https://accounts.example/consent" },
      error: undefined,
    });
    const { user, leave } = await signUpPage();
    await user.type(screen.getByLabelText("Invite code"), "DIAL-7K3P-2QXM");
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await waitFor(() => {
      expect(leave).toHaveBeenCalledWith("https://accounts.example/consent");
    });
    expect(client.social).toHaveBeenCalledWith(
      expect.objectContaining({ requestSignUp: true }),
      {
        headers: {
          "x-invite-code": "DIAL-7K3P-2QXM",
          "x-birth-date": "",
          "x-turnstile-token": TOKEN,
        },
      },
    );
  });

  it("says a refused code in Google's band under it, with no link and no retry, and Au6's words again for a later fault (round 28 #9, R55·177)", async () => {
    client.social.mockResolvedValueOnce({
      data: undefined,
      error: { code: "INVITE_INVALID", status: 400 },
    });
    const { user, leave } = await signUpPage();
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    const band = await waitFor(() => {
      const found = part("control-failure");
      expect(found).toHaveTextContent(INVITE_COPY.invalid);
      return found;
    });
    expect(band).toHaveTextContent("Not created");
    expect(band).toHaveAttribute("data-state", "refused");
    expect(band?.previousElementSibling).toBe(part("google-button"));
    // R55·177: the band never repeats a line the page shows, and "No
    // code? Request access" sits right under it.
    expect(within(band ?? document.body).queryByRole("link")).toBeNull();
    expect(band?.nextElementSibling).toBe(part("request-access"));
    // Pressing again cannot fix a refused code, so there is no Try again.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(leave).not.toHaveBeenCalled();

    client.social.mockResolvedValueOnce({
      data: undefined,
      error: { status: 503 },
    });
    await act(async () => {
      await user.click(
        screen.getByRole("button", { name: "Continue with Google" }),
      );
    });
    await waitFor(() => {
      expect(part("control-failure")).toHaveTextContent(AUTH_COPY.google);
    });
    expect(part("control-failure")).not.toHaveTextContent(INVITE_COPY.invalid);
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });

  it("keeps a Turnstile refusal under Google as NOT SENT, not the page's Not created", async () => {
    client.social.mockResolvedValue({
      data: undefined,
      error: { code: "TURNSTILE_REFUSED", status: 403 },
    });
    const { user, leave } = await signUpPage();
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    const band = await waitFor(() => {
      const found = part("control-failure");
      expect(found).toHaveTextContent(TURNSTILE_REFUSED);
      return found;
    });
    // A refusal with words of its own keeps them: only a band that would
    // open "Not logged in" opens Not created on Au2.
    expect(band).toHaveTextContent(/^Not sent/u);
    expect(band).not.toHaveTextContent("Not created");
    expect(leave).not.toHaveBeenCalled();
  });

  it("puts item 23's notice over the form when Google signed in a closed account from Au2", async () => {
    await signUpPage({ returnedError: "ACCOUNT_CLOSED" });
    expect(part("account-closed")).toHaveTextContent(
      "This account was closed for breaking the community rules.",
    );
    expect(part("control-failure")).toBeNull();
  });

  it("tells a Google address with no account where accounts are made, as NOT CREATED (round 28 #9, Design 421)", async () => {
    await signUpPage({ returnedError: "signup_disabled" });
    const band = part("control-failure");
    expect(band).toHaveTextContent(/^Not created/u);
    expect(band).toHaveTextContent(AUTH_COPY.googleNoAccount);
    // R55·177: the page's own cross-link is the way, never the band's.
    expect(within(band ?? document.body).queryByRole("link")).toBeNull();
    expect(AUTH_COPY.googleNoAccount).toBe(
      "No account uses that Google address. Create one first.",
    );
  });

  it("sends a Google address whose account has a password to that password, as NOT CREATED on Au2 (R60·324)", async () => {
    await signUpPage({ returnedError: "account_not_linked" });
    const band = part("control-failure");
    // The kicker follows the page: the press was to make an account.
    expect(band).toHaveTextContent(/^Not created/u);
    expect(band).toHaveTextContent(
      "That address already has an account. Log in with your password, or reset it.",
    );
    expect(within(band ?? document.body).queryByRole("link")).toBeNull();
  });

  it.each([
    ["INVITE_MISSING", AUTH_COPY.googleNoCode],
    ["INVITE_INVALID", INVITE_COPY.invalid],
    [
      "REGION_BLOCKED",
      "dialed.run isn't open to new sign-ups from Mississippi or Tennessee. State laws there require ID age checks for every new account, which we don't do.",
    ],
  ])(
    "says a new Google account's %s from the round trip as round 28 #9 draws it",
    async (error, message) => {
      await signUpPage({ returnedError: error });
      const band = part("control-failure");
      expect(band).toHaveTextContent(`Not created${message}`);
      expect(within(band ?? document.body).queryByRole("link")).toBeNull();
      expect(AUTH_COPY.googleNoCode).toBe(
        "Enter your invite code above, then continue with Google.",
      );
    },
  );
});

describe("Au2 · date of birth (design 134)", () => {
  it("asks with the platform's date control, invite-only or not", async () => {
    await signUpPage({ isInviteOnly: false });
    const field = screen.getByLabelText("Date of birth");
    expect(field).toHaveAttribute("type", "date");
    expect(field).toHaveAttribute("autocomplete", "bday");
  });

  it("says a missing date on the field, before any round trip", async () => {
    const { user } = await signUpPage();
    await fill(user, "DIAL-7K3P-2QXM", "");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Enter your date of birth.")).toBeVisible();
    expect(screen.getByLabelText("Date of birth")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(client.signUp).not.toHaveBeenCalled();
  });

  it("puts the server's age refusal in the band as NOT CREATED", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "AGE_REFUSED", status: 403 },
    });
    const { user } = await signUpPage();
    await fill(user, "DIAL-7K3P-2QXM");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    const band = await waitFor(() => {
      const found = part("failure-band");
      expect(found).not.toBeNull();
      return found;
    });
    expect(band).toHaveTextContent("Not created");
    expect(band).toHaveTextContent("dialed.run is for runners 18 and over.");
    expect(band).not.toHaveTextContent("Not logged in");
    // Round 35 #56c: a retry is refused for a day, so the band offers
    // nothing to press.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("leaves focus where it was for a refusal no retry can change, and moves it to the primary for one it can (round 47 #121)", async () => {
    client.signUp
      .mockResolvedValueOnce({
        data: undefined,
        error: { code: "AGE_REFUSED", status: 403 },
      })
      .mockResolvedValueOnce({
        data: undefined,
        error: { code: "INTERNAL", status: 500 },
      });
    const { user } = await signUpPage();
    await fill(user, "DIAL-7K3P-2QXM");
    const password = screen.getByLabelText("Password");
    const primary = screen.getByRole("button", { name: "Create account" });

    // Sent from the keyboard, so focus starts in the field.
    await user.type(password, "{Enter}");
    await screen.findByText("dialed.run is for runners 18 and over.");
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, DURATION.instant * 2);
      });
    });
    // Pressing it again cannot help, so the primary keeps its own name and
    // does not ask to be pressed.
    expect(primary).not.toHaveFocus();
    expect(primary).toHaveAccessibleName("Create account");

    await user.type(password, "{Enter}");
    await waitFor(() => {
      expect(primary).toHaveFocus();
    });
    // The band has no button of its own: the primary is the retry (Au4).
    expect(primary).toHaveAccessibleName("Try again");
    expect(
      within(part("failure-band") ?? document.body).queryByRole("button"),
    ).toBeNull();
    expect(primary).toHaveClass("rounded-pill", "bg-ink", "text-ground");
    expect(primary).not.toHaveClass("bg-action");
  });

  it("puts a blocked state's refusal in the band as NOT CREATED, with nothing to press", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "REGION_BLOCKED", status: 403 },
    });
    const { user } = await signUpPage();
    await fill(user, "DIAL-7K3P-2QXM");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    const band = await waitFor(() => {
      const found = part("failure-band");
      expect(found).not.toBeNull();
      return found;
    });
    expect(band).toHaveTextContent(`Not created${regionBlockedCopy()}`);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      `Not created. ${regionBlockedCopy()}`,
    );
  });

  it("carries the date with Google", async () => {
    client.social.mockResolvedValue({
      data: { url: "https://accounts.example/consent" },
      error: undefined,
    });
    const { user, leave } = await signUpPage();
    pickBirthDate(BIRTH_DATE);
    await user.click(
      screen.getByRole("button", { name: "Continue with Google" }),
    );
    await waitFor(() => {
      expect(leave).toHaveBeenCalled();
    });
    expect(client.social).toHaveBeenCalledWith(expect.anything(), {
      headers: {
        "x-invite-code": "",
        "x-birth-date": BIRTH_DATE,
        "x-turnstile-token": TOKEN,
      },
    });
  });

  it("says a new Google account's missing date from the round trip, above Google", async () => {
    await signUpPage({ returnedError: "AGE_MISSING" });
    const band = part("control-failure");
    expect(band).toHaveTextContent(
      "Not createdEnter your date of birth above, then continue with Google.",
    );
    expect(within(band ?? document.body).queryByRole("link")).toBeNull();
  });
});

describe("Au2 · on load in a closed state (round 39 #69)", () => {
  it("says sign-up is closed here, in the refusal's own sentence", async () => {
    await closedPage();

    expect(
      screen.getByRole("heading", { level: 1, name: "Create account" }),
    ).toBeVisible();
    const band = part("failure-band");
    expect(band).toHaveAttribute("data-state", "region-closed");
    expect(band).toHaveTextContent(`Sign-up closed here${regionBlockedCopy()}`);
    expect(band?.closest("[data-part='region-closed']")).not.toBeNull();
    // Nothing to retry: the place is the reason.
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers Ask for access, to Au5, as the one action, then Log in", async () => {
    await closedPage();

    const ask = screen.getByRole("link", { name: "Ask for access" });
    expect(ask).toHaveAttribute("href", "/account/request-access");
    expect(ask).toHaveClass("target", "bg-ink", "text-ground", "rounded-pill");
    const logIn = within(screen.getByRole("main")).getByRole("link", {
      name: "Log in",
    });
    expect(logIn).toHaveAttribute("href", "/auth/login");
    expect(logIn.closest("p")).toHaveTextContent("Have an account? Log in");
    // The band, then Ask for access, then Log in.
    const band = screen.getByText(regionBlockedCopy());
    expect(
      band.compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      ask.compareDocumentPosition(logIn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The panel's only two ways on (the layout's own links are outside it).
    expect(within(screen.getByRole("main")).getAllByRole("link")).toEqual([
      ask,
      logIn,
    ]);
  });

  it("is the form, untouched, anywhere sign-up is open", async () => {
    await closedPage(false);

    expect(
      screen.getByRole("form", { name: "The sign-up form" }),
    ).toBeVisible();
    expect(part("region-closed")).toBeNull();
    expect(screen.queryByText(regionBlockedCopy())).toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("draws no form, no Google and no Turnstile", async () => {
    await closedPage();

    expect(document.querySelector("form")).toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByLabelText("Date of birth")).toBeNull();
    expect(part("google")).toBeNull();
    expect(part("or-divider")).toBeNull();
    expect(part("turnstile-slot")).toBeNull();
    expect(part("request-access")).toBeNull();
  });
});
