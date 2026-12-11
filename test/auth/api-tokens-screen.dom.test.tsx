import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  API_TOKEN_NAME_MISSING,
  API_TOKEN_SCOPE_WORDS,
} from "../../src/lib/contracts/api-tokens";
import { currentPasswordLimited } from "../../src/lib/contracts";
import { viewerClockLabel } from "../../src/lib/dates";
import { nowSeconds } from "../../src/lib/now";
import { INK_PILL, SECONDARY_PILL } from "../../src/ui";
import {
  ApiTokens,
  TOKENS_WORDS,
  revokedSentence,
} from "../../src/modules/auth/api-tokens/components/ApiTokens";
import type { ApiTokensProps } from "../../src/modules/auth/api-tokens/components/ApiTokens";
import {
  CREATE_WORDS,
  CreateTokenSheet,
} from "../../src/modules/auth/api-tokens/components/CreateTokenSheet";
import {
  COPIED_HOLD_MS,
  SHOWN_ONCE_WORDS,
} from "../../src/modules/auth/api-tokens/components/ShownOnceSheet";
import type { ApiTokenCreated } from "../../src/modules/auth/api-tokens/create";
import type { ApiTokenView } from "../../src/modules/auth/api-tokens/view";
import { carriedSince } from "../ui/carry-spy";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * Settings › Account › API tokens (Round 30 #6a–6e; Round 70 #411.1–.6;
 * design 346): the list, Create with its scope, expiry and proof, the
 * token shown once, and Revoke.
 */
const DAY = 86_400;
const VALUE = `drn_${"A".repeat(43)}.${"B".repeat(43)}`;

function token(over: Partial<ApiTokenView> = {}): ApiTokenView {
  return {
    id: "01TOKENA",
    name: "biglongrun build",
    scope: "shared_and_public",
    createdAt: nowSeconds() - 30 * DAY,
    ...over,
  };
}

async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/account/tokens"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

async function page(over: Partial<ApiTokensProps> = {}) {
  type Revoke = ApiTokensProps["revoke"];
  type Create = ApiTokensProps["create"];
  const made: ApiTokenCreated = {
    status: "created",
    token: token({ id: "01NEW", name: "Home sheet", scope: "everything" }),
    value: VALUE,
  };
  const create = vi.fn<Create>(() => Promise.resolve(made));
  const revoke = vi.fn<Revoke>(() => Promise.resolve("revoked"));
  const onChanged = vi.fn(() => Promise.resolve());
  const props: ApiTokensProps = {
    tokens: [],
    viewer: { homeZone: "UTC" },
    hasPassword: true,
    isBehindOnTerms: false,
    create,
    revoke,
    reauth: <button type="button">Continue with Google</button>,
    isReturningFromGoogle: false,
    revokeAsked: undefined,
    onChanged,
    ...over,
  };
  await renderWithRouter(<ApiTokens {...props} />);
  return {
    create: vi.mocked(props.create),
    revoke: vi.mocked(props.revoke),
    onChanged: vi.mocked(props.onChanged),
    user: userEvent.setup(),
  };
}

/**
The page's own status region, which says what a revoke did.
*/
function pageStatus(): Element | null {
  return document.querySelector("[data-part='api-tokens'] > [role='status']");
}

function formOf(sheet: HTMLElement): HTMLFormElement {
  const form = sheet.querySelector("form");
  if (form === null) throw new Error("The sheet has no form.");
  return form;
}

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Create a token" }));
  return screen.getByRole("dialog", { name: "Create a token" });
}

async function fillAndCreate(
  user: ReturnType<typeof userEvent.setup>,
  sheet: HTMLElement,
  password = "pw-1",
) {
  await user.type(within(sheet).getByLabelText("Name"), "Home sheet");
  if (password !== "") {
    await user.type(within(sheet).getByLabelText("Your password"), password);
  }
  await user.click(within(sheet).getByRole("button", { name: "Create token" }));
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ApiTokens: the list (Round 30 #6a, #6b)", () => {
  it("with no token, says what one is and offers Create as an outline pill", async () => {
    await page();
    expect(screen.getByText(TOKENS_WORDS.lead)).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
    const create = screen.getByRole("button", { name: "Create a token" });
    expect(create.className).toBe(`target self-start px-5 ${SECONDARY_PILL}`);
    expect(screen.queryByRole("dialog")).toBeNull();
    // The status region says nothing until a revoke, and the list can take
    // focus from script without joining the Tab order.
    expect(pageStatus()).toBeEmptyDOMElement();
    expect(document.querySelector("[data-part='api-tokens']")).toHaveAttribute(
      "tabindex",
      "-1",
    );
  });

  it("draws no expiry for a token that never expires, and no empty mono in its place", async () => {
    await page({ tokens: [token()] });
    const row = screen.getByRole("listitem");
    expect(row).not.toHaveTextContent(/Expire/u);
    expect(row).toHaveTextContent(/Made \w{3} \d+ · Used never/u);
    const monos = [...row.querySelectorAll(".font-mono")];
    expect(monos).not.toHaveLength(0);
    expect(monos.filter((mono) => mono.textContent === "")).toEqual([]);
  });

  it("draws each token's name, Revoke, what it reads and its dates", async () => {
    const now = nowSeconds();
    await page({
      tokens: [
        token({
          id: "01B",
          name: "Home spreadsheet",
          scope: "everything",
          expiresAt: now - DAY,
        }),
        token({ lastUsedAt: now - DAY, expiresAt: now + 30 * DAY }),
      ],
    });
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((row) => row.firstElementChild?.textContent)).toEqual([
      "Home spreadsheetRevoke",
      "biglongrun buildRevoke",
    ]);
    // Everything is the one to notice: bracketed, in ink. Shared only is
    // muted and bare.
    const [everything, shared] = rows as [HTMLElement, HTMLElement];
    const wide = within(everything).getByText(
      API_TOKEN_SCOPE_WORDS.everything.short,
    );
    expect(wide).toHaveTextContent(/^\[EVERYTHING\]$/u);
    expect(wide).toHaveClass("font-mono", "text-ink");
    const narrow = within(shared).getByText("SHARED ONLY");
    expect(narrow).toHaveTextContent(/^SHARED ONLY$/u);
    expect(narrow).toHaveClass("font-mono", "text-muted");
    // Dates are drawn with a dot and said with a comma; an expired token
    // says so in --cold-text and stays until it is revoked.
    expect(everything).toHaveAttribute("data-state", "expired");
    expect(within(everything).getByText(/^Expired /u)).toHaveClass(
      "text-cold-text",
    );
    expect(everything).toHaveTextContent(/Used never/u);
    expect(shared).not.toHaveAttribute("data-state");
    expect(within(shared).getByText(/^Expires /u)).toHaveClass("text-muted");
    expect(within(shared).getByText(/^Expires /u)).not.toHaveClass(
      "text-cold-text",
    );
    expect(shared).toHaveTextContent(/Made \w{3} \d+ · Used \w{3} \d+/u);
    // Revoke is a verb in --cold-text, named for its token.
    const revoke = within(shared).getByRole("button", {
      name: "Revoke biglongrun build",
    });
    expect(revoke).toHaveClass("font-bold", "text-cold-text");
    expect(screen.getByRole("list")).toHaveAttribute("role", "list");
  });

  it("at ten tokens says it is the most, in place of Create", async () => {
    const tokens = Array.from({ length: 10 }, (_, index) =>
      token({ id: `01T${String(index)}`, name: `Token ${String(index)}` }),
    );
    await page({ tokens });
    expect(screen.getByText(CREATE_WORDS.heldMax)).toHaveClass(
      "text-small",
      "text-muted",
    );
    expect(screen.queryByRole("button", { name: "Create a token" })).toBeNull();
  });

  it("offers Create at nine", async () => {
    const tokens = Array.from({ length: 9 }, (_, index) =>
      token({ id: `01T${String(index)}` }),
    );
    await page({ tokens });
    expect(
      screen.getByRole("button", { name: "Create a token" }),
    ).toBeVisible();
    expect(screen.queryByText(CREATE_WORDS.heldMax)).toBeNull();
  });

  it("behind on the terms, lists and revokes, and Create waits for Accept (D-103)", async () => {
    await page({ tokens: [token()], isBehindOnTerms: true });
    const hint = screen.getByText(TOKENS_WORDS.behindOnTerms, {
      exact: false,
    });
    expect(hint).toHaveClass("text-small", "text-muted");
    expect(hint.textContent).toBe(`${TOKENS_WORDS.behindOnTerms} Accept`);
    expect(within(hint).getByRole("link", { name: "Accept" })).toHaveAttribute(
      "href",
      "/account/terms",
    );
    expect(screen.queryByRole("button", { name: "Create a token" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Revoke biglongrun build" }),
    ).toBeVisible();
  });
});

describe("ApiTokens: Create (Round 30 #6c, Round 70 #411.1–.3)", () => {
  it("asks for a name, what it reads, an optional day and the password, Everything chosen", async () => {
    const { user } = await page();
    const sheet = await openCreate(user);
    expect(within(sheet).getByLabelText("Name")).toHaveAccessibleDescription(
      CREATE_WORDS.nameHint,
    );
    const group = within(sheet).getByRole("group", {
      name: "What it can read",
    });
    expect(
      within(group).getByRole("radio", { name: /^Everything/u }),
    ).toBeChecked();
    expect(
      within(group).getByRole("radio", { name: /^Shared and public only/u }),
    ).not.toBeChecked();
    expect(group).toHaveTextContent(API_TOKEN_SCOPE_WORDS.everything.hint);
    expect(group).toHaveTextContent(
      API_TOKEN_SCOPE_WORDS.shared_and_public.hint,
    );
    const expires = within(sheet).getByLabelText("Expires · optional");
    expect(expires).toHaveAttribute("type", "date");
    expect(expires).toHaveAccessibleDescription(CREATE_WORDS.expiresHint);
    const password = within(sheet).getByLabelText("Your password");
    expect(password).toHaveAttribute("type", "password");
    // The password field carries its hint among what describes it.
    const hint = within(sheet).getByText(CREATE_WORDS.passwordHint);
    expect(password.getAttribute("aria-describedby")).toContain(hint.id);
    expect(hint.id).not.toBe("");
  });

  it("refuses an empty name and password with the schema's words, sending nothing", async () => {
    const { user, create } = await page();
    const sheet = await openCreate(user);
    await user.click(
      within(sheet).getByRole("button", { name: "Create token" }),
    );
    expect(
      await within(sheet).findAllByText(API_TOKEN_NAME_MISSING),
    ).not.toHaveLength(0);
    expect(
      within(sheet).getAllByText("Enter your current password."),
    ).not.toHaveLength(0);
    expect(create).not.toHaveBeenCalled();
  });

  it("sends the name, the scope, the day and the password with the sheet's key, then shows the token once", async () => {
    const { user, create, onChanged } = await page();
    const sheet = await openCreate(user);
    await user.click(
      within(sheet).getByRole("radio", { name: /^Shared and public only/u }),
    );
    await user.type(
      within(sheet).getByLabelText("Expires · optional"),
      "2030-03-01",
    );
    await fillAndCreate(user, sheet);
    await waitFor(() => {
      expect(create).toHaveBeenCalledOnce();
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        name: "Home sheet",
        scope: "shared_and_public",
        expiresOn: "2030-03-01",
        currentPassword: "pw-1",
        idempotencyKey: expect.any(String) as string,
      },
    });
    const shown = await screen.findByRole("dialog", {
      name: "Copy your token",
    });
    expect(shown).toHaveTextContent(SHOWN_ONCE_WORDS.lead);
    expect(within(shown).getByText(VALUE)).toHaveClass(
      "select-all",
      "break-all",
    );
    // Its name, what it reads, and no expiry, said with commas.
    expect(shown).toHaveTextContent("Home sheet · EVERYTHING");
    expect(onChanged).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Create a token" })).toBeNull();
  });

  it("sends no day when the date is left empty, and nothing for an account with no password", async () => {
    const { user, create } = await page({ hasPassword: false });
    const sheet = await openCreate(user);
    expect(within(sheet).queryByLabelText("Your password")).toBeNull();
    await fillAndCreate(user, sheet, "");
    await waitFor(() => {
      expect(create).toHaveBeenCalledOnce();
    });
    expect(create.mock.calls[0]?.[0].data).toStrictEqual({
      name: "Home sheet",
      scope: "everything",
      expiresOn: undefined,
      idempotencyKey: expect.any(String) as string,
    });
  });

  it.each([
    [{ status: "wrong-password" }, "Your password", CREATE_WORDS.passwordWrong],
    [
      { status: "expiry-not-after-today" },
      "Expires · optional",
      CREATE_WORDS.expiresRefused,
    ],
  ] as const)(
    "lands %o on its field, and the next press sends the same key",
    async (result, label, words) => {
      const { user, create } = await page();
      create.mockResolvedValueOnce(result);
      const sheet = await openCreate(user);
      await fillAndCreate(user, sheet);
      expect(await within(sheet).findAllByText(words)).not.toHaveLength(0);
      expect(within(sheet).getByLabelText(label)).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      await user.click(
        within(sheet).getByRole("button", { name: "Create token" }),
      );
      await waitFor(() => {
        expect(create).toHaveBeenCalledTimes(2);
      });
      expect(create.mock.calls[1]?.[0].data.idempotencyKey).toBe(
        create.mock.calls[0]?.[0].data.idempotencyKey,
      );
    },
  );

  it("says when a limited password can be tried again, on the runner's clock", async () => {
    const until = nowSeconds() + 600;
    const { user, create } = await page();
    create.mockResolvedValueOnce({ status: "password-limited", until });
    const sheet = await openCreate(user);
    await fillAndCreate(user, sheet);
    const words = currentPasswordLimited(
      viewerClockLabel(until, { homeZone: "UTC" }),
    );
    expect(await within(sheet).findAllByText(words)).not.toHaveLength(0);
  });

  it("asks a Google account to sign in again, with the button", async () => {
    const { user, create } = await page({ hasPassword: false });
    create.mockResolvedValueOnce({ status: "reauth" });
    const sheet = await openCreate(user);
    expect(
      within(sheet).queryByRole("button", { name: "Continue with Google" }),
    ).toBeNull();
    await fillAndCreate(user, sheet, "");
    const group = await within(sheet).findByRole("group", {
      name: "",
    });
    expect(group).toHaveAttribute("data-state", "reauth");
    expect(group).toHaveTextContent(CREATE_WORDS.needsGoogle);
    // A group the refusal's focus can land on, outside the Tab order, and
    // described by its sentence.
    expect(group).toHaveAttribute("tabindex", "-1");
    expect(group).toHaveAccessibleDescription(CREATE_WORDS.needsGoogle);
    expect(
      within(group).getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
  });

  it.each([
    [{ status: "held-max" }, CREATE_WORDS.heldMax],
    [{ status: "day-limit" }, CREATE_WORDS.dayLimit],
  ] as const)("bands %o in the sheet's own words", async (result, words) => {
    const { user, create } = await page();
    create.mockResolvedValueOnce(result);
    const sheet = await openCreate(user);
    await fillAndCreate(user, sheet);
    expect(await within(sheet).findAllByText(words)).not.toHaveLength(0);
    expect(
      screen.queryByRole("dialog", { name: "Copy your token" }),
    ).toBeNull();
  });

  it("carries the settings through a lapsed session (Au7)", async () => {
    const { user } = await page();
    carriedSince();
    await openCreate(user);
    expect(carriedSince()).toStrictEqual(["settings"]);
  });

  it("keeps the browser's own submit from leaving the page", async () => {
    const { user } = await page();
    const sheet = await openCreate(user);
    const form = formOf(sheet);
    const submit = createEvent.submit(form);
    fireEvent(form, submit);
    expect(submit.defaultPrevented).toBe(true);
  });

  it("says the token is made, in its own region, before it hands it on", async () => {
    const made: ApiTokenCreated = {
      status: "created",
      token: token({ id: "01NEW", name: "Home sheet" }),
      value: VALUE,
    };
    const onMade = vi.fn();
    render(
      <CreateTokenSheet
        hasPassword={false}
        create={() => Promise.resolve(made)}
        reauth={undefined}
        viewer={{ homeZone: "UTC" }}
        onMade={onMade}
        onClose={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    const sheet = screen.getByRole("dialog", { name: "Create a token" });
    const status = formOf(sheet).querySelector(":scope > [role='status']");
    expect(status).toBeEmptyDOMElement();
    await fillAndCreate(user, sheet, "");
    await waitFor(() => {
      expect(onMade).toHaveBeenCalledWith(made);
    });
    expect(status?.textContent).toBe("Token made.");
  });

  it("opens Create again on the way back from Google", async () => {
    await page({ hasPassword: false, isReturningFromGoogle: true });
    expect(
      screen.getByRole("dialog", { name: "Create a token" }),
    ).toBeInTheDocument();
  });
});

async function shownOnce() {
  const view = await page();
  const sheet = await openCreate(view.user);
  await fillAndCreate(view.user, sheet);
  return {
    ...view,
    shown: await screen.findByRole("dialog", { name: "Copy your token" }),
  };
}

describe("ApiTokens: shown once (Round 30 #6d, Round 70 #411.5–.6)", () => {
  it("at rest offers Copy and Done as pills, and says nothing", async () => {
    const { shown } = await shownOnce();
    const copy = within(shown).getByRole("button", { name: "Copy" });
    expect(copy).toHaveAttribute("data-state", "rest");
    expect(copy.className).toBe(`target ${SECONDARY_PILL}`);
    expect(within(shown).getByRole("button", { name: "Done" }).className).toBe(
      `target ${INK_PILL}`,
    );
    expect(within(shown).getByRole("status")).toBeEmptyDOMElement();
  });

  it("copies the token, holds [ Copied ] for two seconds and says so", async () => {
    const { user, shown } = await shownOnce();
    // userEvent's own clipboard, which `setup()` installs.
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const copy = within(shown).getByRole("button", { name: "Copy" });
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith(VALUE);
    await waitFor(() => {
      expect(copy).toHaveTextContent("[ Copied ]");
    });
    expect(copy).toHaveAttribute("data-state", "copied");
    expect(within(shown).getByRole("status")).toHaveTextContent(
      SHOWN_ONCE_WORDS.copied,
    );
    act(() => {
      vi.advanceTimersByTime(COPIED_HOLD_MS - 50);
    });
    expect(copy).toHaveTextContent("[ Copied ]");
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(copy).toHaveTextContent(/^Copy$/u);
    expect(copy).toHaveAttribute("data-state", "rest");
  });

  it("when the browser refuses, selects the token and says to copy it", async () => {
    const { user, shown } = await shownOnce();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(
      new Error("denied"),
    );
    const copy = within(shown).getByRole("button", { name: "Copy" });
    await user.click(copy);
    await waitFor(() => {
      expect(copy).toHaveTextContent("Select it and copy");
    });
    expect(globalThis.getSelection()?.toString()).toBe(VALUE);
    expect(within(shown).getByRole("status")).toHaveTextContent(
      SHOWN_ONCE_WORDS.notCopied,
    );
  });

  it("keeps a refused copy's words past the hold, even one that cut a copied hold short", async () => {
    const { user, shown } = await shownOnce();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const copy = within(shown).getByRole("button", { name: "Copy" });
    await user.click(copy);
    await waitFor(() => {
      expect(copy).toHaveAttribute("data-state", "copied");
    });
    act(() => {
      vi.advanceTimersByTime(COPIED_HOLD_MS / 2);
    });
    writeText.mockRejectedValueOnce(new Error("denied"));
    await user.click(copy);
    await waitFor(() => {
      expect(copy).toHaveAttribute("data-state", "refused");
    });
    // Past the copied hold's end, and past a whole hold of its own: a
    // refused copy waits for the next press.
    act(() => {
      vi.advanceTimersByTime(COPIED_HOLD_MS + 100);
    });
    expect(copy).toHaveAttribute("data-state", "refused");
    expect(copy).toHaveTextContent("Select it and copy");
  });

  it("says to copy it yourself even where the page has no selection to give", async () => {
    const { user, shown } = await shownOnce();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(
      new Error("denied"),
    );
    // A frame with no browsing context has no selection: `getSelection`
    // answers null, parsed here rather than written.
    vi.spyOn(globalThis, "getSelection").mockReturnValue(
      z.null().parse(JSON.parse("null")),
    );
    const copy = within(shown).getByRole("button", { name: "Copy" });
    await user.click(copy);
    await waitFor(() => {
      expect(copy).toHaveTextContent("Select it and copy");
    });
  });

  it("selects nothing when the sheet closed before the browser refused", async () => {
    const { user, shown } = await shownOnce();
    const refused = Promise.withResolvers<undefined>();
    vi.spyOn(navigator.clipboard, "writeText").mockReturnValueOnce(
      refused.promise,
    );
    const selection = globalThis.getSelection();
    if (selection === null) throw new Error("The page has no selection.");
    const selectAll = vi.spyOn(selection, "selectAllChildren");
    await user.click(within(shown).getByRole("button", { name: "Copy" }));
    await user.click(within(shown).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      refused.reject(new Error("denied"));
      await new Promise<void>((settle) => {
        globalThis.setTimeout(() => {
          settle();
        }, 0);
      });
    });
    expect(selectAll).not.toHaveBeenCalled();
  });

  it("closes only on Done, and the token leaves the page with it", async () => {
    const { user, shown } = await shownOnce();
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("dialog", { name: "Copy your token" }),
    ).toBeInTheDocument();
    await user.click(within(shown).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body).not.toHaveTextContent(VALUE);
  });

  it("answers a repeat press with ALREADY MADE, and Revoke and make another opens Create afresh", async () => {
    const { user, create, revoke, onChanged } = await page();
    const old = token({ id: "01OLD", name: "Home sheet" });
    create.mockResolvedValueOnce({ status: "replayed", token: old });
    const sheet = await openCreate(user);
    await fillAndCreate(user, sheet);
    const replay = await screen.findByRole("dialog", { name: "Home sheet" });
    expect(replay).toHaveTextContent("Already made");
    expect(replay).toHaveTextContent(SHOWN_ONCE_WORDS.replayed);
    expect(replay).toHaveTextContent("Home sheet · SHARED ONLY");
    expect(replay).not.toHaveTextContent(VALUE);
    // Revoke and make another is the ink pill; Done the outline one.
    const remake = within(replay).getByRole("button", {
      name: "Revoke and make another",
    });
    expect(remake.className).toBe(`target ${INK_PILL}`);
    expect(within(replay).getByRole("button", { name: "Done" }).className).toBe(
      `target ${SECONDARY_PILL}`,
    );
    await user.click(remake);
    await waitFor(() => {
      expect(revoke).toHaveBeenCalledWith({ data: { tokenId: "01OLD" } });
    });
    const fresh = await screen.findByRole("dialog", { name: "Create a token" });
    expect(within(fresh).getByLabelText("Name")).toHaveValue("");
    expect(onChanged).toHaveBeenCalled();
  });

  it("keeps ALREADY MADE open with NOT REVOKED when that revoke fails", async () => {
    const { user, create, revoke } = await page();
    create.mockResolvedValueOnce({ status: "replayed", token: token() });
    revoke.mockRejectedValueOnce(new Error("down"));
    const sheet = await openCreate(user);
    await fillAndCreate(user, sheet);
    const replay = await screen.findByRole("dialog", {
      name: "biglongrun build",
    });
    await user.click(
      within(replay).getByRole("button", { name: "Revoke and make another" }),
    );
    expect(await within(replay).findByText("Not revoked")).toBeVisible();
    await user.click(within(replay).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("ApiTokens: Revoke (Round 30 #6e, #6f)", () => {
  it("asks first, with when it was last used, Keep it focused", async () => {
    const { user, revoke } = await page({ tokens: [token()] });
    await user.click(
      screen.getByRole("button", { name: "Revoke biglongrun build" }),
    );
    const sheet = screen.getByRole("dialog", {
      name: "Revoke “biglongrun build”?",
    });
    expect(sheet).toHaveTextContent(TOKENS_WORDS.revokeBody);
    expect(within(sheet).getByText("Never used")).toHaveClass("text-muted");
    await waitFor(() => {
      expect(
        within(sheet).getByRole("button", { name: "Keep it" }),
      ).toHaveFocus();
    });
    await user.click(within(sheet).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
  });

  it("revokes, reads the list again, closes, says so, and gives the list the focus", async () => {
    const lastUsedAt = nowSeconds() - DAY;
    const { user, revoke, onChanged } = await page({
      tokens: [token({ lastUsedAt })],
    });
    await user.click(
      screen.getByRole("button", { name: "Revoke biglongrun build" }),
    );
    const sheet = screen.getByRole("dialog");
    expect(sheet).toHaveTextContent(/Last used \w{3} \d+Revoke/u);
    await user.click(within(sheet).getByRole("button", { name: "Revoke" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(revoke).toHaveBeenCalledWith({ data: { tokenId: "01TOKENA" } });
    expect(onChanged).toHaveBeenCalledOnce();
    // From the row, not the email: no word about the password.
    expect(pageStatus()?.textContent).toBe(
      revokedSentence("biglongrun build", false),
    );
    expect(document.querySelector("[data-part='api-tokens']")).toHaveFocus();
  });

  it("keeps the sheet open with NOT REVOKED when it fails, and Try again sends it again", async () => {
    const { user, revoke } = await page({ tokens: [token()] });
    revoke.mockRejectedValueOnce(new Error("down"));
    await user.click(
      screen.getByRole("button", { name: "Revoke biglongrun build" }),
    );
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Revoke" }));
    expect(await within(sheet).findByText("Not revoked")).toBeVisible();
    await user.click(within(sheet).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(revoke).toHaveBeenCalledTimes(2);
    });
  });

  it("opens the confirm for the token an email names, and says to change the password after", async () => {
    const { user } = await page({
      tokens: [token(), token({ id: "01OTHER", name: "Other" })],
      revokeAsked: "01OTHER",
    });
    const sheet = screen.getByRole("dialog", { name: "Revoke “Other”?" });
    await user.click(within(sheet).getByRole("button", { name: "Revoke" }));
    await waitFor(() => {
      expect(
        document.querySelector("[data-part='api-tokens'] > [role='status']"),
      ).toHaveTextContent(revokedSentence("Other", true));
    });
    expect(revokedSentence("Other", true)).toBe(
      "Revoked Other. Change your password next.",
    );
    expect(revokedSentence("Other", false)).toBe("Revoked Other.");
  });

  it("opens nothing, and names nothing, for an id that is not one of the runner's", async () => {
    await page({ tokens: [token()], revokeAsked: "01SOMEONEELSE" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
