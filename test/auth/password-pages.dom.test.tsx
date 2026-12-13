import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { CredentialFields } from "../../src/modules/auth/components/auth-page";
import type { FieldProps } from "../../src/ui";
import type { ViewerZone } from "../../src/lib/dates";
import { AUTH_COPY } from "../../src/modules/auth/auth-copy";
import type { PasswordChange } from "../../src/modules/auth/change-password";
import { ChangePassword } from "../../src/modules/auth/components/ChangePassword";
import { ForgotPassword } from "../../src/modules/auth/components/ForgotPassword";
import { ResetPassword } from "../../src/modules/auth/components/ResetPassword";
import { SignOutButton } from "../../src/modules/auth/components/SignOutButton";
import {
  AuthFieldError,
  ResetLinkExpired,
} from "../../src/modules/auth/credentials";
import { carriedSince } from "../ui/carry-spy";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * ACC-4 and ACC-7 as a runner meets them: forgot, reset, change, and
 * signing out everywhere.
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

/**
Not secrets: fixtures typed into a form under test.
*/
const LONG = ["a", "long", "passphrase"].join("-");
const OTHER = ["another", "long", "one"].join("-");

/**
A form's `field()` at rest: named, editable, nothing wrong.
*/
function atRest(name: string): FieldProps {
  return {
    name,
    readOnly: false,
    "aria-invalid": undefined,
    "aria-describedby": undefined,
    onInput: typing,
  };
}

function typing(): void {
  // a resting field has no error for input to clear
}

const RESTING_FORM = { field: atRest, fieldErrors: {} };

const passwordField = () => screen.getByLabelText("New password");
const current = () => screen.getByLabelText("Current password");
const next = passwordField;

/**
`changeCredentialFn` as the route hands it down, answering with `result`.
*/
function answering(result: PasswordChange) {
  return vi.fn<ComponentProps<typeof ChangePassword>["change"]>(() =>
    Promise.resolve(result),
  );
}

describe("Au1's Forgot it?", () => {
  it("sits on the Password label row on log-in only, named by its words, and opens the request (A-06, D-187)", async () => {
    const { rerender } = await renderWithRouter(
      <CredentialFields
        form={RESTING_FORM}
        email=""
        onEmail={vi.fn()}
        password=""
        onPassword={vi.fn()}
        passwordAutoComplete="current-password"
        hasForgotLink
      />,
    );
    // R57·255: the name is the visible words, nothing added.
    const link = screen.getByRole("link", { name: "Forgot it?" });
    expect(link).toHaveTextContent(/^Forgot it\?$/u);
    expect(link).toHaveAttribute("href", "/account/forgot");
    // Read with the label it sits beside: "Forgot it?, Password" (#1637 A18).
    expect(link).toHaveAccessibleDescription("Password");
    expect(link).toHaveAttribute("aria-describedby", "password-label");
    expect(link).toHaveClass("target");
    // A-06: right of the PASSWORD label, on its row, not under the field.
    const row = link.parentElement;
    expect(row).toHaveAttribute("data-slot", "label-row");
    expect(row).toHaveClass("flex", "items-center", "justify-between");
    expect(row?.firstElementChild).toHaveTextContent("Password");
    expect(row?.firstElementChild?.tagName).toBe("LABEL");
    expect(row?.lastElementChild).toBe(link);
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    rerender(<></>);
  });

  it("is absent from sign-up", async () => {
    await renderWithRouter(
      <CredentialFields
        form={RESTING_FORM}
        email=""
        onEmail={vi.fn()}
        password=""
        onPassword={vi.fn()}
        passwordAutoComplete="new-password"
      />,
    );
    expect(screen.queryByRole("link", { name: /^Forgot it\?/u })).toBeNull();
    // No link, so the label stands alone, as every other field's does.
    expect(document.querySelector("[data-slot='label-row']")).toBeNull();
  });
});

describe("ForgotPassword", () => {
  it("asks for the address, then answers the same whatever it was", async () => {
    const request = vi.fn(() => Promise.resolve());
    const user = userEvent.setup();
    await renderWithRouter(<ForgotPassword request={request} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Forgot your password?" }),
    ).toBeVisible();
    expect(
      screen.getByText("We'll email you a link to set a new one."),
    ).toBeVisible();
    const remembered = screen.getByText(/^Remembered it\?/u);
    expect(remembered.closest("p")).toHaveTextContent("Remembered it? Log in");
    const login = within(screen.getByRole("main")).getByRole("link", {
      name: "Log in",
    });
    expect(login).toHaveAttribute("href", "/auth/login");
    expect(login).toHaveClass("underline");
    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "maya@example.com",
    );
    // R54·167.1: this surface's primary is the ink pill, never pink caps.
    expect(screen.getByRole("button", { name: "Send link" })).toHaveClass(
      "rounded-pill",
      "bg-ink",
      "text-ground",
    );
    expect(screen.getByRole("button", { name: "Send link" })).not.toHaveClass(
      "bg-action",
    );
    await user.click(screen.getByRole("button", { name: "Send link" }));

    expect(request).toHaveBeenCalledWith({ email: "maya@example.com" });
    expect(
      await screen.findByRole("heading", { name: "Check your inbox" }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Reset link requested.",
    );
    expect(screen.getByText(/has a dialed\.run account/u)).toHaveTextContent(
      "If maya@example.com has a dialed.run account, a link to set a new password is on its way.",
    );
    expect(
      screen.getByText("It works once, for 1 hour. Not there? Check spam."),
    ).toBeVisible();
    const back = screen.getByRole("link", { name: "Back to log in" });
    expect(back).toHaveAttribute("href", "/auth/login");
    expect(back).toHaveClass("target");
  });

  it("checks the address in the field before sending", async () => {
    const request = vi.fn(() => Promise.resolve());
    const user = userEvent.setup();
    await renderWithRouter(<ForgotPassword request={request} />);
    await user.click(screen.getByRole("button", { name: "Send link" }));
    expect(await screen.findByText("Enter your email address.")).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("prevents the browser's own submit on ShellForm, so the SPA's handler is the only one", async () => {
    const request = vi.fn(() => Promise.resolve());
    const user = userEvent.setup();
    await renderWithRouter(<ForgotPassword request={request} />);
    let submitEvent: Event | undefined;
    document.addEventListener("submit", (event) => {
      submitEvent = event;
    });
    await user.click(screen.getByRole("button", { name: "Send link" }));
    expect(submitEvent?.defaultPrevented).toBe(true);
  });

  it("bands a failed request as Not sent, and keeps the form", async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    await renderWithRouter(<ForgotPassword request={request} />);
    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "maya@example.com",
    );
    await user.click(screen.getByRole("button", { name: "Send link" }));

    const band = await screen.findByText("Our end failed. Nothing changed.");
    expect(band.closest("[data-part=failure-band]")).toHaveTextContent(
      /^Not sent/u,
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "Check your inbox" }),
    ).toBeVisible();
  });
});

describe("ResetPassword", () => {
  it("sets the new password with the link's token, then offers log-in", async () => {
    const reset = vi.fn(() => Promise.resolve());
    const user = userEvent.setup();
    await renderWithRouter(<ResetPassword token="tok" reset={reset} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Set a new password" }),
    ).toBeVisible();
    expect(screen.getByText("At least 10 characters.")).toBeVisible();
    expect(passwordField()).toHaveAttribute("autocomplete", "new-password");
    await user.type(passwordField(), LONG);
    // R54·167.1: this surface's primary is the ink pill, never pink caps.
    expect(screen.getByRole("button", { name: "Set password" })).toHaveClass(
      "rounded-pill",
      "bg-ink",
      "text-ground",
    );
    expect(
      screen.getByRole("button", { name: "Set password" }),
    ).not.toHaveClass("bg-action");
    await user.click(screen.getByRole("button", { name: "Set password" }));

    expect(reset).toHaveBeenCalledWith("tok", { password: LONG });
    expect(
      await screen.findByRole("heading", { name: "Password set" }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Password set.");
    // A receipt: RESET in MONO.xs over the title (R57·258, #676).
    const kicker = screen.getByText("Reset");
    expect(kicker).toHaveClass("font-mono", "text-mono-xs", "uppercase");
    expect(
      kicker.closest("[data-part='header']")?.querySelector("h1"),
    ).toHaveTextContent("Password set");
    expect(
      screen.getByRole("main").querySelector("[data-part='receipt']"),
    ).not.toBeNull();
    expect(
      screen.getByText("Log in with it. Every other device was signed out."),
    ).toBeVisible();
    const login = within(screen.getByRole("main")).getByRole("link", {
      name: "Log in",
    });
    expect(login).toHaveAttribute("href", "/auth/login");
    expect(login).toHaveClass("bg-ink");
    // A reset revokes no read token: the page says so, and links to API
    // tokens through log-in (design 346; a placeholder, #1655).
    const tokens = within(screen.getByRole("main")).getByRole("link", {
      name: "Settings › Account › API tokens",
    });
    expect(tokens).toHaveAttribute(
      "href",
      `/auth/login?redirect=${encodeURIComponent("/account/tokens")}`,
    );
    expect(tokens.closest("p")).toHaveTextContent(
      "Any read tokens you made still work. Revoke ones you don’t know in Settings › Account › API tokens.",
    );
  });

  it("holds a short password to sign-up's floor, in the field", async () => {
    const reset = vi.fn(() => Promise.resolve());
    const user = userEvent.setup();
    await renderWithRouter(<ResetPassword token="tok" reset={reset} />);
    await user.type(passwordField(), "short");
    await user.click(screen.getByRole("button", { name: "Set password" }));
    expect(
      await screen.findByText("Use at least 10 characters."),
    ).toBeVisible();
    expect(reset).not.toHaveBeenCalled();
  });

  it("says a spent or old link has run out, and offers another", async () => {
    const reset = vi.fn(() => Promise.reject(new ResetLinkExpired()));
    const user = userEvent.setup();
    await renderWithRouter(<ResetPassword token="tok" reset={reset} />);
    await user.type(passwordField(), LONG);
    await user.click(screen.getByRole("button", { name: "Set password" }));

    expect(
      await screen.findByRole("heading", { name: "That link has run out" }),
    ).toBeVisible();
    expect(
      screen.getByText("Reset links work once, for 1 hour. Ask for another."),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Send another" })).toHaveAttribute(
      "href",
      "/account/forgot",
    );
  });

  it("says so at once for a link with no token", async () => {
    await renderWithRouter(<ResetPassword token={undefined} reset={vi.fn()} />);
    expect(
      screen.getByRole("heading", { name: "That link has run out" }),
    ).toBeVisible();
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("lands a breached password on its field, and a fault on the band", async () => {
    const reset = vi
      .fn()
      .mockRejectedValueOnce(
        new AuthFieldError("password", AUTH_COPY.passwordBreached),
      )
      .mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    await renderWithRouter(<ResetPassword token="tok" reset={reset} />);
    await user.type(passwordField(), LONG);
    await user.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByText(AUTH_COPY.passwordBreached)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Set password" }));
    const band = await screen.findByText("Our end failed. Nothing changed.");
    expect(band.closest("[data-part=failure-band]")).toHaveTextContent(
      /^Nothing saved/u,
    );
  });
});

/**
A runner whose home zone is still owed: their clock is UTC, marked.
*/
const OWED: ViewerZone = { homeZone: undefined };

/**
What the route shows once the password is changed: the tokens' list.
*/
const AFTER = <p>Tokens that still work</p>;

/**
A page re-read that succeeds.
*/
function reread() {
  return vi.fn(() => Promise.resolve());
}

/**
Fill both fields and press Change password, answered with `result`.
*/
async function changeAnswered(
  result: PasswordChange,
  viewer: ViewerZone = OWED,
): Promise<void> {
  const user = userEvent.setup();
  render(
    <ChangePassword
      change={answering(result)}
      viewer={viewer}
      afterChange={AFTER}
      reread={reread()}
    />,
  );
  await user.type(current(), LONG);
  await user.type(next(), OTHER);
  await user.click(screen.getByRole("button", { name: "Change password" }));
}

describe("ChangePassword (ACC-7)", () => {
  it("changes it, says every other device was signed out, and clears both fields", async () => {
    const change = answering({ status: "changed" });
    const user = userEvent.setup();
    render(
      <ChangePassword
        change={change}
        viewer={OWED}
        afterChange={AFTER}
        reread={reread()}
      />,
    );

    expect(current()).toHaveAttribute("autocomplete", "current-password");
    expect(current()).toHaveAttribute("name", "currentPassword");
    expect(next()).toHaveAttribute("autocomplete", "new-password");
    await user.type(current(), LONG);
    await user.type(next(), OTHER);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(change).toHaveBeenCalledWith({
      data: { currentPassword: LONG, password: OTHER },
    });
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Password changed. Every other device was signed out.",
      );
    });
    await waitFor(() => {
      expect(current()).toHaveValue("");
    });
    expect(next()).toHaveValue("");
    // Once changed, what follows: the tokens that still work (design 346).
    expect(screen.getByText("Tokens that still work")).toBeVisible();
  });

  it("shows the tokens that still work only once the page is read again", async () => {
    const read = Promise.withResolvers<undefined>();
    const again = vi.fn(() => read.promise);
    const user = userEvent.setup();
    render(
      <ChangePassword
        change={answering({ status: "changed" })}
        viewer={OWED}
        afterChange={AFTER}
        reread={again}
      />,
    );
    await user.type(current(), LONG);
    await user.type(next(), OTHER);
    await user.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => {
      expect(again).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText("Tokens that still work")).toBeNull();
    read.resolve(undefined);
    expect(await screen.findByText("Tokens that still work")).toBeVisible();
  });

  it("shows the list as it was when the re-read fails: the password is changed", async () => {
    const user = userEvent.setup();
    render(
      <ChangePassword
        change={answering({ status: "changed" })}
        viewer={OWED}
        afterChange={AFTER}
        reread={() => Promise.reject(new Error("offline"))}
      />,
    );
    await user.type(current(), LONG);
    await user.type(next(), OTHER);
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("Tokens that still work")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Password changed. Every other device was signed out.",
    );
  });

  it("lands a wrong current password on its own field", async () => {
    await changeAnswered({ status: "wrong" });
    expect(
      await screen.findByText("That's not your current password."),
    ).toBeVisible();
    expect(current()).toHaveAttribute("aria-invalid", "true");
    expect(next()).not.toHaveAttribute("aria-invalid", "true");
  });

  it.each([
    [{ homeZone: "America/Chicago" }, "2:00 AM"],
    [OWED, "8:00 AM UTC"],
  ])(
    "says when the next try may go once the tries are used up, on the runner's home clock (round 28 #10, R-124, R-96 (3); %o: %s)",
    async (viewer, clock) => {
      // 2027-01-15T08:00:00Z.
      await changeAnswered({ status: "limited", until: 1_800_000_000 }, viewer);
      expect(
        await screen.findByText(
          `That's 5 wrong tries. You can try again at ${clock}.`,
        ),
      ).toBeVisible();
      expect(current()).toHaveAttribute("aria-invalid", "true");
      expect(screen.queryByText(/Password changed/u)).toBeNull();
      expect(screen.queryByText("Tokens that still work")).toBeNull();
    },
  );

  it("lands a breached new password on the new one's field", async () => {
    await changeAnswered({ status: "breached" });
    expect(await screen.findByText(AUTH_COPY.passwordBreached)).toBeVisible();
    expect(next()).toHaveAttribute("aria-invalid", "true");
    expect(current()).not.toHaveAttribute("aria-invalid", "true");
  });

  it("lists both fields when both are missing, by their labels", async () => {
    const change = vi.fn();
    const user = userEvent.setup();
    render(
      <ChangePassword
        change={change}
        viewer={OWED}
        afterChange={AFTER}
        reread={reread()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "2 fields need a fix.",
      );
    });
    // The summary names each by its label, as a way to it.
    expect(
      screen.getByRole("button", { name: /Current password/u }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /New password/u })).toBeVisible();
    expect(change).not.toHaveBeenCalled();
  });
});

describe("Sign out everywhere (ACC-7)", () => {
  it("says what it does, and what it is doing", async () => {
    const user = userEvent.setup();
    const done = Promise.withResolvers<undefined>();
    const signOut = vi.fn().mockReturnValue(done.promise);
    await renderWithRouter(<SignOutButton isEverywhere signOut={signOut} />);

    // R55·182.2: the last SIGN-IN row, "Every device", its verb Sign out,
    // named for what it signs out (#1637 A8).
    const button = screen.getByRole("button", {
      name: "Sign out every device",
    });
    expect(button).toHaveAccessibleDescription(
      "Every device Signs out your phone and other browsers",
    );
    await user.click(button);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(button).toHaveAccessibleName("Signing out every device");
    done.resolve(undefined);
    await waitFor(() => {
      expect(button).not.toHaveAttribute("aria-busy");
    });
  });
});

describe("password pages: a lapsed session (Au7, D-155)", () => {
  it("carries settings to log-in", () => {
    carriedSince();
    render(
      <ChangePassword
        change={vi.fn()}
        viewer={OWED}
        afterChange={AFTER}
        reread={reread()}
      />,
    );

    expect(carriedSince()).toEqual(["settings"]);
  });

  it("leaves the signed-out two carrying nothing", async () => {
    carriedSince();
    await renderWithRouter(<ForgotPassword request={vi.fn()} />);
    await renderWithRouter(<ResetPassword token="tok" reset={vi.fn()} />);

    expect(carriedSince()).toEqual([undefined]);
  });
});
