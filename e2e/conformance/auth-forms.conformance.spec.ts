import { expect, test } from "../support/a11y";
import type { Page, Route } from "@playwright/test";

import { CARRIED_EMAIL_KEY } from "../../src/lib/browser/carried-email";
import { accountEmail } from "../support/accounts";
import { fillOf, hydrated, openBoard } from "../support/conformance";
import { rewordedRows, type Rewording } from "../support/reworded";
import { partsExcept, partsIn, wordsOf } from "./auth-parts";

/**
 * Au1–Au7 and Au2 at 1040, built against `design/Auth.dc.html` (round 22,
 * with Au6 redrawn in round 33).
 *
 * Region to region: which of the board's `data-part`s the page has, in
 * which order, and what each says. The board's fake values ("dana.k@…")
 * sit inside fields, which carry no part, so they never enter the diff.
 *
 * **Known gaps, asserted as gaps** so each fails loudly the day it closes
 * and the entry here is deleted rather than forgotten — the A3 spec's
 * mechanism:
 *
 * - `primary-action`: the build's primary carries no `data-part`, so it
 *   is left out of the order. Its look is compared instead: the ink pill
 *   (round 47 #121), and in Au4 the band with no button and the primary
 *   relabelled Try again.
 * - "Forgot it?" is drawn on Au2–Au4 and Au7; there is no reset flow to
 *   send it to, so it is absent rather than a dead link.
 * - The Google button's "G" is Google's official image, not the board's
 *   typed letter in a ring (owner, PR #104; design-deltas item 29).
 *
 * **The Google button's part is `google-button`**, round 26 #13's name for
 * it (the one element exempt from the palette and icon checks); this
 * board's round 22 frames call the same region `google`, so its name is
 * translated on the way in. Au6, redrawn in round 33, already says
 * `google-button`.
 */

const BOARD = "Auth.dc.html";

/**
 * A frame by its exact label. `support/conformance`'s `screen` matches a
 * prefix, and "Au2 Log in" is a prefix of "Au2 Log in 1040".
 */
function screen(label: string): string {
  return `[data-screen-label="${label}"]`;
}

/**
 * The board's primary action, which the build cannot mark (see above).
 */
const UNMARKED = new Set(["primary-action"]);

/**
 * A round-22 part name as the build spells it.
 */
function buildPart(part: string): string {
  return part === "google" ? "google-button" : part;
}

/**
 * The board's panel wordmark, which the build no longer draws: Round 55 ·
 * 176 gives the signed-out frame one wordmark, the bar's ("so there is
 * one"), at every width.
 */
const SUPERSEDED = "wordmark";

async function boardParts(page: Page, label: string): Promise<string[]> {
  const parts = await partsExcept(page, screen(label), [
    ...UNMARKED,
    SUPERSEDED,
  ]);
  return parts.map((part) => buildPart(part));
}

/**
The panel's own regions — the app side of a phone frame.
*/
const PANEL = "main[data-part='panel']";

/**
 * The regions a phone frame names, with what each says on the board,
 * read before the app is opened in the same page.
 */
async function drawn(
  page: Page,
  baseURL: string,
  label: string,
  parts: readonly string[],
): Promise<{ order: string[]; words: Map<string, readonly string[]> }> {
  await openBoard(page, BOARD, baseURL);
  const order = await boardParts(page, label);
  expect(order, `the board has no ${label} frame`).not.toHaveLength(0);
  const words = new Map<string, readonly string[]>();
  for (const part of parts) {
    const drawnWords = await wordsOf(
      page,
      `${screen(label)} [data-part='${part}']`,
    );
    // The board's Google button leads with a typed "G" in a ring; the
    // build carries Google's official image instead (owner, PR #104), so
    // that letter is not text in the build and is set aside here.
    // The board's header holds its panel wordmark, superseded above.
    const superseded = new Set(
      await wordsOf(page, `${screen(label)} [data-part='${SUPERSEDED}']`),
    );
    const kept = drawnWords.filter((word) => !superseded.has(word));
    words.set(
      buildPart(part),
      part === "google" && kept[0] === "G" ? kept.slice(1) : kept,
    );
  }
  return { order, words };
}

/**
Au7's sentence as the board draws it, and as D-155 has it built.
*/
const BOARD_NOTICE =
  "Log in and you're back on your run. What you entered is kept.";
const BUILT_NOTICE =
  "Log in and you're back on your run. What you typed wasn't kept.";

/**
 * What each region says with the owner's wording (design-deltas 464), in
 * every region that holds a changed sentence, an enclosing one included.
 */
function acceptedWords(
  board: Map<string, readonly string[]>,
  changes: readonly Rewording[],
): Map<string, readonly string[]> {
  const regions = [...board];
  const words = rewordedRows(
    regions.map(([, said]) => said),
    changes,
  );
  return new Map(regions.map(([part], at) => [part, words[at] ?? []]));
}

async function builtAt390(page: Page, path: string): Promise<void> {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(path);
  await hydrated(page);
}

async function expectSameWords(
  page: Page,
  board: Map<string, readonly string[]>,
  appSelectors: Readonly<Record<string, string>>,
): Promise<void> {
  for (const [part, words] of board) {
    const selector = appSelectors[part] ?? `${PANEL} [data-part='${part}']`;
    expect([part, await wordsOf(page, selector)]).toEqual([part, words]);
  }
}

test.describe("Au · phone", () => {
  test("Au1 create account, at rest", async ({ page, baseURL }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    const board = await drawn(page, baseURL, "Au1 Create account", [
      "header",
      "or-divider",
      "google",
      "cross-link",
    ]);
    await builtAt390(page, "/auth/signup");

    // Round 26 #20 (the invite stage) adds two regions round 22's board
    // predates, and its own board carries no region marks: Turnstile above
    // the primary (round 27 #12) and "No code? Request access" under
    // Google. Everything round 22 drew is still in its order around them.
    expect(
      // R55·178's invite-only line is the build's own part, inside the form.
      await partsExcept(page, PANEL, [
        "turnstile",
        "request-access",
        "invite-only",
      ]),
    ).toEqual(board.order);
    const parts = await partsIn(page, PANEL);
    expect(parts.indexOf("request-access")).toBe(
      parts.indexOf("google-button") + 1,
    );
    await expectSameWords(page, board.words, {});
    // No tab bar and no product bar: "every tab is a signed-in place".
    await expect(page.locator("[data-slot='tab-bar']")).toHaveCount(0);
    // Round 26 #7: sign-up asks email and password only; the handle is
    // O0's. Round 26 #20: the invite code comes first.
    await expect(page.getByLabel("Name")).toHaveCount(0);
    await expect(page.getByLabel("Invite code")).toBeVisible();
  });

  test("Au2 log in, at rest", async ({ page, baseURL }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    const board = await drawn(page, baseURL, "Au2 Log in", [
      "header",
      "or-divider",
      "google",
      "cross-link",
    ]);
    await builtAt390(page, "/auth/login");

    expect(await partsIn(page, PANEL)).toEqual(board.order);
    await expectSameWords(page, board.words, {});
  });

  test("Au3 wrong password, on Password", async ({ page, baseURL }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    const board = await drawn(page, baseURL, "Au3 Wrong password", [
      "header",
      "field-message",
      "google",
    ]);
    await builtAt390(page, "/auth/login");
    await page.getByLabel("Email").fill(accountEmail("closet"));
    await page.getByLabel("Password").fill("not-the-password-at-all");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.locator("#password-message")).toBeVisible({
      timeout: 15_000,
    });

    // The field message is `FieldMessage`'s, marked by its id rather than
    // a part: it is the shared primitive's, and the id is its contract.
    expect(await partsIn(page, PANEL)).toEqual(
      board.order.filter((part) => part !== "field-message"),
    );
    await expectSameWords(page, board.words, {
      "field-message": "#password-message",
    });
    await expect(page.locator(`${PANEL} [data-part='form']`)).toHaveAttribute(
      "data-state",
      "field-failure",
    );
  });

  test("Au4 server fault, as the band above the primary", async ({
    page,
    baseURL,
  }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    const board = await drawn(page, baseURL, "Au4 Server fault", [
      "header",
      "failure-band",
      "google",
    ]);
    const primary = `${screen("Au4 Server fault")} [data-part='primary-action']`;
    const drawnPrimary = {
      fill: await fillOf(page, primary),
      words: await wordsOf(page, primary),
    };
    await builtAt390(page, "/auth/login");
    await page.route("**/api/auth/sign-in/email", (route) =>
      route.fulfill({ status: 500, body: "{}" }),
    );
    await page.getByLabel("Email").fill(accountEmail("closet"));
    await page.getByLabel("Password").fill("any-password-at-all");
    await page.getByRole("button", { name: "Log in" }).click();
    const band = page.locator(`${PANEL} [data-part='failure-band']`);
    await expect(band).toBeVisible({ timeout: 15_000 });

    expect(await partsExcept(page, PANEL, ["cross-link"])).toEqual(board.order);
    // Round 47 #121: the band has no button, and the primary below it is
    // the retry — the ink pill, relabelled Try again (Au4).
    await expectSameWords(
      page,
      acceptedWords(board.words, [
        ["Not signed in", "Not logged in"],
        ["Our end failed.", "We had a problem on our end."],
      ]),
      {},
    );
    const built = `${PANEL} button[type='submit']`;
    expect(await fillOf(page, built)).toBe(drawnPrimary.fill);
    expect(await wordsOf(page, built)).toEqual(drawnPrimary.words);
    await expect(page.locator(built)).toBeFocused();
  });

  test("Au5 Google in flight", async ({ page, baseURL }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    const board = await drawn(page, baseURL, "Au5 Google in flight", [
      "google",
    ]);
    await builtAt390(page, "/auth/login");
    // Held open, so the in-flight state is what is on screen.
    const held: Route[] = [];
    await page.route("**/api/auth/sign-in/social", (route) => {
      held.push(route);
    });
    await page.getByRole("button", { name: "Continue with Google" }).click();
    const google = page.locator(`${PANEL} [data-part='google-button']`);
    await expect(google).toHaveAttribute("data-state", "pending");
    expect(held).toHaveLength(1);

    await expectSameWords(page, board.words, {});
  });

  test("Au6 Google failed, the control failure under Google", async ({
    page,
    baseURL,
  }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    const board = await drawn(page, baseURL, "Au6 Google error", [
      "google-button",
      "control-failure",
    ]);
    // Round 33: the failure sits directly under the Google button, as a
    // control failure, and the board draws no failure band at all.
    expect(board.order.slice(-3)).toEqual([
      "or-divider",
      "google-button",
      "control-failure",
    ]);
    expect(board.order).not.toContain("failure-band");

    await builtAt390(page, "/auth/login");
    await page.route("**/api/auth/sign-in/social", (route) =>
      route.fulfill({ status: 502, body: "{}" }),
    );
    await page.getByRole("button", { name: "Continue with Google" }).click();
    const band = page.locator(`${PANEL} [data-part='control-failure']`);
    await expect(band).toBeVisible({ timeout: 15_000 });
    // The board's state, and no failure band anywhere (R-128, closed).
    await expect(band).toHaveAttribute("data-state", "google-failed");
    // Au6 draws no cross-link beneath; the build keeps Au2's.
    expect(await partsExcept(page, PANEL, ["cross-link"])).toEqual(board.order);
    // The board marks the band role="status"; the build does not, because
    // the Accessibility Contract allows one status region per screen and
    // the page's own already speaks the band's words (rule 08 outranks
    // the drawing). That region is the panel's only one.
    await expect(band).not.toHaveAttribute("role", "status");
    await expect(page.locator(PANEL).getByRole("status")).toHaveText(
      "Not logged in. Google didn't answer. Try again, or use your email.",
    );
    // The button keeps its rest label, as round 33 draws it.
    await expectSameWords(
      page,
      acceptedWords(board.words, [["Not signed in", "Not logged in"]]),
      {},
    );
  });

  test("Au7 signed out arrival", async ({ page, baseURL }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    const board = await drawn(page, baseURL, "Au7 Signed out arrival", [
      "header",
      "session-notice",
      "google",
    ]);
    const notice = await fillOf(
      page,
      `${screen("Au7 Signed out arrival")} [data-part='session-notice']`,
    );
    const email = accountEmail("closet");
    // The email rides in session storage, never the URL.
    await page.addInitScript(
      ([key, value]) => {
        sessionStorage.setItem(key, value);
      },
      [CARRIED_EMAIL_KEY, email] as const,
    );
    await builtAt390(page, "/auth/login?carried=run&redirect=%2Fruns%2Fnew");
    expect(page.url()).not.toContain("email");

    expect(await partsIn(page, PANEL)).toEqual(board.order);
    // D-155: the form is not restored, so the notice's second sentence is
    // the owner's, not the board's "What you entered is kept." (design
    // deltas). Every other word is the board's.
    await expectSameWords(
      page,
      acceptedWords(board.words, [
        ["You were signed out", "You were logged out"],
        [BOARD_NOTICE, BUILT_NOTICE],
      ]),
      {},
    );
    expect(await fillOf(page, `${PANEL} [data-part='session-notice']`)).toBe(
      notice,
    );
    await expect(page.getByLabel("Email")).toHaveValue(email);
    await expect(page.getByLabel("Password")).toBeFocused();
  });

  // No board draws these two: they end here so the screen reader's words
  // for a refused field on Create account, and for a password that is
  // shown, are checked in (#582). Au3 is the same pattern on Log in.
  test("Au1 refused: the email to fix, and the password shown", async ({
    page,
  }) => {
    await builtAt390(page, "/auth/signup");
    await page.getByLabel("Invite code").fill("DIAL-TEST-CASE");
    await page.getByLabel("Date of birth").fill("1990-04-21");
    await page.getByLabel("Email").fill("dana.example.com");
    await page
      .getByLabel("Password", { exact: true })
      .fill("a-long-enough-password");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(
      page.getByText("Enter an email address, like name@example.com."),
    ).toBeVisible();
    await expect(page.getByLabel("Email")).toBeFocused();
    await expect(page.locator(`${PANEL} [data-part='form']`)).toHaveAttribute(
      "data-state",
      "field-failure",
    );

    await page.getByRole("button", { name: "Show", exact: true }).click();
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
      "type",
      "text",
    );
  });
});

test("Au2 at 1040: the one signed-out frame's bar, the panel beneath", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1040, height: 900 });
  await page.goto("/auth/login");
  await hydrated(page);

  // Round 55 · 176 replaced Au2's bar: the bar, then the panel; the
  // panel's own wordmark is gone ("so there is one"), and on the log-in
  // page the bar drops its own Log in and keeps Request access.
  const built = await partsIn(page, "body");
  expect(built.slice(0, 3)).toEqual(["top-bar", "wordmark", "bar-actions"]);
  expect(built.filter((part) => part === "wordmark")).toHaveLength(1);
  expect(await wordsOf(page, "[data-part='top-bar']")).toEqual([
    "[",
    "DIALED",
    ".RUN",
    "]",
    "REQUEST ACCESS",
  ]);
  await expect(page.locator("[data-slot='tab-bar']")).toBeHidden();
});
