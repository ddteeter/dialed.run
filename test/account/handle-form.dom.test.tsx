import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import {
  HandleForm,
  type Claim,
} from "../../src/modules/account/handles/components/HandleForm";
import {
  HandleStep,
  renamedLine,
} from "../../src/modules/account/handles/components/HandleStep";
import { OnboardingHandle } from "../../src/modules/account/handles/components/OnboardingHandle";
import type { HandleClaim } from "../../src/modules/account/handles/username";
import { carriedSince } from "../ui/carry-spy";

/**
 * What each claim sent, its key apart (`keysOf`).
 */
function pressesOf(claim: Mock<Claim>) {
  return claim.mock.calls.map(([input]) => ({
    username: input.data.username,
    shown: input.data.shown,
  }));
}

/**
 * The key each claim sent.
 */
function keysOf(claim: Mock<Claim>) {
  return claim.mock.calls.map(([input]) => input.data.idempotencyKey);
}

/**
 * O0 and Settings › Username (round 26 #7): one field, checked on Next,
 * lowercased as typed, and the server's "taken" landing on the field.
 */
function renderForm({
  answer = (username) => ({
    kind: "claimed",
    username,
  }),
  options = {},
}: {
  answer?: (username: string) => HandleClaim;
  options?: {
    initial?: string;
    withNext?: boolean;
    carry?: "page" | "settings";
  };
} = {}) {
  const claim = vi.fn<Claim>((input) =>
    Promise.resolve(answer(input.data.username)),
  );
  const onClaimed = vi.fn();
  render(
    <HandleForm
      carry={options.carry ?? "page"}
      initial={options.initial}
      claim={claim}
      submitLabel="Next"
      pendingLabel="Checking"
      successMessage="Username saved."
      onClaimed={options.withNext === false ? undefined : onClaimed}
    />,
  );
  return { claim, onClaimed, user: userEvent.setup() };
}

const field = () => screen.getByRole("textbox", { name: "Username" });
const next = () => screen.getByRole("button", { name: "Next" });

describe("the field", () => {
  it("is labelled, hinted as the board words it, and starts from what is saved", () => {
    renderForm({ options: { initial: "maya_runs" } });
    expect(field()).toHaveValue("maya_runs");
    // Drawn as the board words it, said in words: "3–20 … or _" reads
    // as "3 dash 20 … or underscore", or loses the mark.
    const rule = screen.getByText("3–20 letters, numbers or _.");
    expect(rule).toBeVisible();
    expect(rule).toHaveAttribute("aria-hidden", "true");
    expect(rule.parentElement).toHaveTextContent(
      "3–20 letters, numbers or _.3 to 20 letters, numbers or underscores. It's on everything you share. You can change it in settings.",
    );
    expect(field()).toHaveAttribute("aria-describedby", "username-hint");
    expect(field()).toHaveAccessibleDescription(
      "3 to 20 letters, numbers or underscores. It's on everything you share. You can change it in settings.",
    );
    expect(field()).toHaveAttribute("autocomplete", "username");
    expect(field()).toHaveAttribute("autocapitalize", "none");
    expect(field()).toHaveAttribute("spellcheck", "false");
    // The @ is drawn in the box, and is not part of what is typed.
    expect(screen.getByText("@")).toHaveAttribute("aria-hidden", "true");
  });

  it("leaves off where to change it on Settings › Username, which is that place (B-16)", () => {
    renderForm({ options: { initial: "maya_runs", carry: "settings" } });
    expect(field()).toHaveAccessibleDescription(
      "3 to 20 letters, numbers or underscores. It's on everything you share.",
    );
    expect(screen.queryByText(/change it in settings/u)).toBeNull();
  });

  it("starts empty at O0", () => {
    renderForm();
    expect(field()).toHaveValue("");
  });

  it("lowercases as the runner types, so they see what is stored", async () => {
    const { user } = renderForm();
    await user.type(field(), "@Maya_Runs");
    expect(field()).toHaveValue("maya_runs");
  });
});

describe("Next", () => {
  it("is checked on Next, not while typing", async () => {
    const { claim, user } = renderForm();
    await user.type(field(), "_m");
    expect(screen.queryByText(/Use 3–20/u)).toBeNull();
    await user.click(next());
    expect(
      await screen.findByText("Use 3–20 letters, numbers or _."),
    ).toBeVisible();
    // The message replaces the hint, as the field's description too.
    expect(field()).toHaveAttribute("aria-describedby", "username-message");
    expect(claim).not.toHaveBeenCalled();
  });

  it("claims the handle and moves on once it is saved", async () => {
    const { claim, onClaimed, user } = renderForm();
    await user.type(field(), "maya_runs");
    await user.click(next());
    await waitFor(() => {
      // Handed the handle now held: Privacy's switch names it (round 42 #92).
      expect(onClaimed).toHaveBeenCalledExactlyOnceWith("maya_runs");
    });
    expect(pressesOf(claim)).toStrictEqual([
      { username: "maya_runs", shown: undefined },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent("Username saved.");
    // The cap's band only after the cap's answer.
    expect(screen.queryByText("Not changed")).toBeNull();
  });

  it("stays put when there is nowhere to go (Settings › Username)", async () => {
    const { claim, onClaimed, user } = renderForm({
      options: {
        initial: "dee",
        withNext: false,
      },
    });
    await user.click(next());
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Username saved.");
    });
    expect(claim).toHaveBeenCalledOnce();
    expect(onClaimed).not.toHaveBeenCalled();
  });

  it("lands a taken handle on the field with the one suggestion", async () => {
    const { onClaimed, user } = renderForm({
      answer: (username) => ({
        kind: "taken",
        username,
        suggestion: "maya_runs_pdx",
      }),
    });
    await user.type(field(), "maya_runs");
    await user.click(next());
    expect(
      await screen.findByText(
        "@maya_runs is taken. Try another, like @maya_runs_pdx.",
      ),
    ).toBeVisible();
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(onClaimed).not.toHaveBeenCalled();
  });

  it("says taken without a suggestion when there is none", async () => {
    const { user } = renderForm({
      answer: (username) => ({
        kind: "taken",
        username,
        suggestion: undefined,
      }),
    });
    await user.type(field(), "admin");
    await user.click(next());
    expect(
      await screen.findByText("@admin is taken. Try another."),
    ).toBeVisible();
  });

  it("bands the rename cap above Save, naming the day, with no Try again (R60, #820)", async () => {
    // Dec 14 2026 at noon UTC: still Dec 14 on a Chicago clock.
    const until = Date.UTC(2026, 11, 14, 12) / 1000;
    const { onClaimed, user } = renderForm({
      answer: () => ({
        kind: "too_often",
        until,
        viewer: { homeZone: "America/Chicago" },
      }),
    });
    await user.type(field(), "fifth_name");
    await user.click(next());

    const message =
      "You've changed your username 3 times in 30 days. You can change it again on Mon, Dec 14.";
    const band = await screen.findByText(message);
    const failure = band.closest("[data-part=failure-band]");
    expect(failure).toHaveTextContent(/Not changed/u);
    // Above Save: no edit to the field fixes it, so it is not the field's.
    expect(failure?.compareDocumentPosition(next())).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // Exactly the band's words: nothing announced as saved.
    expect(screen.getByRole("status").textContent).toBe(
      `Not changed. ${message}`,
    );
    // Said once, by the status region: the band's copy is hidden while it
    // says it (#1637 A25).
    expect(band).toHaveAttribute("aria-hidden", "true");
    expect(field()).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText("Username saved.")).toBeNull();
    expect(onClaimed).not.toHaveBeenCalled();
  });

  it("bands the hour's claims above Save, naming the time, as the rename cap", async () => {
    const { onClaimed, user } = renderForm({
      answer: () => ({
        kind: "busy",
        until: Date.UTC(2026, 11, 14, 12) / 1000,
        viewer: { homeZone: "America/Chicago" },
      }),
    });
    await user.type(field(), "sixth_name");
    await user.click(next());

    const message =
      "You've tried 20 usernames this hour. You can try again at 6:00 AM.";
    const band = await screen.findByText(message);
    expect(band.closest("[data-part=failure-band]")).toHaveTextContent(
      /Not changed/u,
    );
    expect(screen.getByRole("status").textContent).toBe(
      `Not changed. ${message}`,
    );
    expect(field()).not.toHaveAttribute("aria-invalid", "true");
    expect(onClaimed).not.toHaveBeenCalled();
  });

  it("clears the cap's band when the next save lands", async () => {
    const claim = vi
      .fn<(username: string) => HandleClaim>()
      .mockReturnValueOnce({
        kind: "too_often",
        until: Date.UTC(2026, 11, 14, 12) / 1000,
        viewer: { homeZone: "America/Chicago" },
      })
      .mockImplementation((username) => ({ kind: "claimed", username }));
    const { onClaimed, user } = renderForm({ answer: claim });
    await user.type(field(), "fifth_name");
    await user.click(next());
    // The band and the status region both say it.
    expect(await screen.findAllByText(/You can change it again/u)).toHaveLength(
      2,
    );

    await user.click(next());

    await waitFor(() => {
      expect(onClaimed).toHaveBeenCalledWith("fifth_name");
    });
    expect(screen.queryAllByText(/You can change it again/u)).toStrictEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("Username saved.");
  });

  it("gives a server fault the form's band, not the field", async () => {
    const claim = vi.fn<Claim>(() => Promise.reject(new Error("boom")));
    render(
      <HandleForm
        carry="page"
        claim={claim}
        submitLabel="Next"
        pendingLabel="Checking"
        successMessage="Username saved."
      />,
    );
    const user = userEvent.setup();
    await user.type(field(), "maya_runs");
    await user.click(next());
    expect(
      await screen.findByRole("button", { name: "Try again" }),
    ).toBeVisible();
    expect(field()).not.toHaveAttribute("aria-invalid");
  });
});

describe("the submit", () => {
  it("stays on the page: the browser's own submit is prevented", async () => {
    const { claim } = renderForm({ options: { initial: "dee" } });
    const form = field().closest("form");
    if (form === null) throw new Error("no form");
    const submit = createEvent.submit(form);
    fireEvent(form, submit);
    expect(submit.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(claim).toHaveBeenCalledOnce();
    });
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Username saved.");
    });
  });
});

/**
 * Settings › Username, as the route builds it: it stays mounted after a
 * save, and its page shows `shown` until it reads again.
 */
function settingsForm(claim: Claim, shown: string) {
  return (
    <HandleForm
      carry="settings"
      initial={shown}
      shown={shown}
      claim={claim}
      submitLabel="Save"
      pendingLabel="Saving"
      successMessage="Username saved."
    />
  );
}

/**
 * Settings › Username showing alpha, whose first save fails.
 */
function renderSettings() {
  const claim = vi
    .fn<Claim>()
    .mockRejectedValueOnce(new Error("down"))
    .mockImplementation((input) =>
      Promise.resolve<HandleClaim>({
        kind: "claimed",
        username: input.data.username,
      }),
    );
  const view = render(settingsForm(claim, "alpha"));
  return { claim, view, user: userEvent.setup() };
}

/**
 * Types `handle` over what the field holds and presses Save.
 */
async function save(user: ReturnType<typeof userEvent.setup>, handle: string) {
  // Editable again once the last save settled.
  await waitFor(() => {
    expect(field()).not.toHaveAttribute("readonly");
  });
  await user.clear(field());
  await user.type(field(), handle);
  await user.click(screen.getByRole("button", { name: "Save" }));
}

describe("the press (#1408)", () => {
  it("resends its key on Try again, and sends a new one for the next change, held to the handle just saved", async () => {
    const { claim, user } = renderSettings();
    await save(user, "bravo");
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByText("Username saved.");
    await save(user, "charlie");
    await waitFor(() => {
      expect(claim).toHaveBeenCalledTimes(3);
    });

    expect(pressesOf(claim)).toStrictEqual([
      { username: "bravo", shown: "alpha" },
      { username: "bravo", shown: "alpha" },
      { username: "charlie", shown: "bravo" },
    ]);
    const [first, retried, next] = keysOf(claim);
    expect(retried).toBe(first);
    expect(next).not.toBe(first);
  });

  it("sends a new key once the handle is edited after a failure", async () => {
    const { claim, user } = renderSettings();
    await save(user, "bravo");
    await screen.findByRole("button", { name: "Try again" });
    await save(user, "brava");
    await waitFor(() => {
      expect(claim).toHaveBeenCalledTimes(2);
    });

    const [first, edited] = keysOf(claim);
    expect(edited).not.toBe(first);
  });

  it("sends a new key for a save pressed again unedited after one landed", async () => {
    const { claim, view, user } = renderSettings();
    await save(user, "bravo");
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByText("Username saved.");
    // Another tab moved the handle on, and this page read it again: Save
    // with bravo still typed is a new press, not the one that landed.
    view.rerender(settingsForm(claim, "delta"));
    await waitFor(() => {
      expect(field()).not.toHaveAttribute("readonly");
    });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(claim).toHaveBeenCalledTimes(3);
    });

    const [first, retried, again] = keysOf(claim);
    expect(retried).toBe(first);
    expect(again).not.toBe(first);
  });

  it("holds to the handle the page shows once it shows another", async () => {
    const { claim, view, user } = renderSettings();
    await save(user, "bravo");
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByText("Username saved.");
    // The page read again, and another tab had moved the handle on.
    view.rerender(settingsForm(claim, "delta"));
    await save(user, "echo");
    await waitFor(() => {
      expect(claim).toHaveBeenCalledTimes(3);
    });

    expect(pressesOf(claim).at(-1)).toStrictEqual({
      username: "echo",
      shown: "delta",
    });
  });
});

describe("Settings › Username, read again (#2285)", () => {
  it("shows the handle the page loads when it reads again", () => {
    const claim = vi.fn<Claim>();
    const view = render(settingsForm(claim, "alpha"));
    expect(field()).toHaveValue("alpha");

    view.rerender(settingsForm(claim, "delta"));

    expect(field()).toHaveValue("delta");
  });
});

describe("O0's head", () => {
  it("puts the step kicker over the question, and the form under it", () => {
    render(
      <HandleStep>
        <p>the form</p>
      </HandleStep>,
    );
    const heading = screen.getByRole("heading", {
      level: 1,
      name: "What should runners call you?",
    });
    const kicker = screen.getByText("Step 1 of 3");
    expect(kicker.compareDocumentPosition(heading)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(heading.compareDocumentPosition(screen.getByText("the form"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});

const NOTICE = {
  previous: "quadzilla_69",
  current: "runner_4821",
  reason: "Offensive or sexual",
};

/**
O0's re-pick for NOTICE, with Keep as given and every claim succeeding.
*/
function renderRepick(
  keep: (input: { data: { shown: string } }) => Promise<unknown> = () =>
    Promise.resolve(),
  onStale?: () => void,
) {
  const claim = vi.fn<Claim>((input) =>
    Promise.resolve<HandleClaim>({
      kind: "claimed",
      username: input.data.username,
    }),
  );
  const onFirstHandle = vi.fn();
  const onRepicked = vi.fn();
  render(
    <OnboardingHandle
      notice={NOTICE}
      claim={claim}
      keep={keep}
      onFirstHandle={onFirstHandle}
      onRepicked={onRepicked}
      onStale={onStale}
    />,
  );
  return { claim, onFirstHandle, onRepicked, user: userEvent.setup() };
}

describe("O0's re-pick after a moderator's rename (ACC-12; round 27 #16)", () => {
  it("says what was taken, what stands in, and why, as the board draws it", () => {
    renderRepick();
    const kicker = screen.getByText("Username changed by a moderator");
    expect(kicker).toHaveClass("text-cold-text");
    const heading = screen.getByRole("heading", {
      level: 1,
      name: "Pick a new username",
    });
    expect(kicker.compareDocumentPosition(heading)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      screen.getByText(
        "@quadzilla_69 broke the rules on names: offensive or sexual. For now you're @runner_4821. Your runs and closet haven't changed.",
      ),
    ).toBeVisible();
    expect(screen.getByText("3–20 letters, numbers or _.")).toBeVisible();
    // The rule alone, said in words.
    expect(
      screen.getByRole("textbox", { name: "Username" }),
    ).toHaveAccessibleDescription("3 to 20 letters, numbers or underscores.");
    expect(screen.queryByText("Step 1 of 3")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Save username" }),
    ).toBeInTheDocument();
  });

  it("saves a new username, then goes home", async () => {
    const { claim, onRepicked, onFirstHandle, user } = renderRepick();
    await user.type(field(), "quiet_mile");
    await user.click(screen.getByRole("button", { name: "Save username" }));
    await waitFor(() => {
      expect(onRepicked).toHaveBeenCalledTimes(1);
    });
    // Held to the placeholder the page showed (#1408).
    expect(pressesOf(claim)).toStrictEqual([
      { username: "quiet_mile", shown: "runner_4821" },
    ]);
    expect(onFirstHandle).not.toHaveBeenCalled();
  });

  it("keeps the placeholder for now, then goes home", async () => {
    const keep = vi.fn(() => Promise.resolve());
    const { onRepicked, user } = renderRepick(keep);
    await user.click(
      screen.getByRole("button", { name: "Keep @runner_4821 for now" }),
    );
    await waitFor(() => {
      expect(onRepicked).toHaveBeenCalledTimes(1);
    });
    expect(keep).toHaveBeenCalledExactlyOnceWith({
      data: { shown: "runner_4821" },
    });
    // R58·293: left under its primary at every width, 600, underlined.
    expect(
      screen.getByRole("button", { name: "Keep @runner_4821 for now" }),
    ).toHaveClass("self-start", "font-semibold", "underline");
  });

  it("says the page changed when a later rename came first, and reads it again (#1408)", async () => {
    const keep = vi.fn(() => Promise.reject(changedSinceLoaded()));
    const onStale = vi.fn();
    const { onRepicked, user } = renderRepick(keep, onStale);
    await user.click(
      screen.getByRole("button", { name: "Keep @runner_4821 for now" }),
    );
    expect(
      await screen.findAllByText("This changed since the page loaded."),
    ).not.toHaveLength(0);
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onRepicked).not.toHaveBeenCalled();
  });

  it("says the page changed when a save finds another handle held, and reads it again (#1408)", async () => {
    const onStale = vi.fn();
    const claim = vi.fn<Claim>(() => Promise.reject(changedSinceLoaded()));
    render(
      <HandleForm
        carry="settings"
        initial="first_pick"
        shown="first_pick"
        onStale={onStale}
        claim={claim}
        submitLabel="Save"
        pendingLabel="Saving"
        successMessage="Username saved."
      />,
    );
    const user = userEvent.setup();
    await user.clear(field());
    await user.type(field(), "next_pick");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findAllByText("This changed since the page loaded."),
    ).not.toHaveLength(0);
    expect(pressesOf(claim)).toStrictEqual([
      { username: "next_pick", shown: "first_pick" },
    ]);
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it("says Not kept when Keep fails, and tries it again", async () => {
    const keep = vi
      .fn<(input: { data: { shown: string } }) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce(undefined);
    const { onRepicked, user } = renderRepick(keep);
    await user.click(
      screen.getByRole("button", { name: "Keep @runner_4821 for now" }),
    );
    expect(await screen.findByText("Not kept")).toBeVisible();
    expect(onRepicked).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(onRepicked).toHaveBeenCalledTimes(1);
    });
  });

  it("is O0's first pick with no notice: Next goes on to O1, and nothing to keep", async () => {
    const claim = vi.fn<Claim>(() =>
      Promise.resolve<HandleClaim>({ kind: "claimed", username: "dee" }),
    );
    const onFirstHandle = vi.fn();
    const onRepicked = vi.fn();
    render(
      <OnboardingHandle
        notice={undefined}
        claim={claim}
        keep={vi.fn()}
        onFirstHandle={onFirstHandle}
        onRepicked={onRepicked}
      />,
    );
    expect(screen.getByText("Step 1 of 3")).toHaveClass("text-muted");
    expect(screen.queryByRole("button", { name: /^Keep/u })).toBeNull();
    const user = userEvent.setup();
    await user.type(field(), "dee");
    await user.click(next());
    await waitFor(() => {
      expect(onFirstHandle).toHaveBeenCalledTimes(1);
    });
    expect(onRepicked).not.toHaveBeenCalled();
    // No handle held: the first pick is held to none.
    expect(pressesOf(claim)).toStrictEqual([
      { username: "dee", shown: undefined },
    ]);
  });

  it("holds a first pick reached again by Back from O1 to the handle held now (#1408)", async () => {
    const claim = vi.fn<Claim>(() =>
      Promise.resolve<HandleClaim>({ kind: "claimed", username: "second" }),
    );
    render(
      <OnboardingHandle
        notice={undefined}
        current="first"
        claim={claim}
        keep={vi.fn()}
        onFirstHandle={vi.fn()}
        onRepicked={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.type(field(), "second");
    await user.click(next());

    await waitFor(() => {
      expect(pressesOf(claim)).toStrictEqual([
        { username: "second", shown: "first" },
      ]);
    });
  });

  it("reads every reason on the fixed list mid-sentence", () => {
    expect(
      renamedLine({ ...NOTICE, reason: "Pretends to be someone else" }),
    ).toContain("names: pretends to be someone else. For now");
    expect(renamedLine({ ...NOTICE, reason: "Advertising" })).toContain(
      "names: advertising.",
    );
  });
});

describe("the handle form: a lapsed session (Au7, D-155)", () => {
  it("carries O0, first pick and re-pick, as the page", () => {
    carriedSince();
    renderRepick();
    render(
      <OnboardingHandle
        notice={undefined}
        claim={vi.fn()}
        keep={vi.fn()}
        onFirstHandle={vi.fn()}
        onRepicked={vi.fn()}
      />,
    );

    expect(carriedSince()).toEqual(["page"]);
  });

  it("hands Settings › Username's noun to the carry", () => {
    carriedSince();
    render(
      <HandleForm
        carry="settings"
        claim={vi.fn()}
        submitLabel="Save"
        pendingLabel="Saving"
        successMessage="Username saved."
      />,
    );

    expect(carriedSince()).toEqual(["settings"]);
  });

  it("saves with the ink pill in settings and steps on with the pink caps in onboarding (R54·167.1)", () => {
    // D-186: a settings Save is the ink pill; O0 is a product-flow step.
    const settings = render(
      <HandleForm
        carry="settings"
        claim={vi.fn()}
        submitLabel="Save"
        pendingLabel="Saving"
        successMessage="Username saved."
      />,
    );
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveClass("rounded-pill", "bg-ink", "text-ground");
    expect(save).not.toHaveClass("bg-action", "rounded-card", "uppercase");
    settings.unmount();

    renderForm();
    expect(next()).toHaveClass("rounded-card", "bg-action", "uppercase");
    expect(next()).not.toHaveClass("rounded-pill", "bg-ink");
  });
});
