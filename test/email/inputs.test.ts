import { describe, expect, it } from "vitest";

import {
  linkSearchInput,
  notificationSettingsInput,
  resubscribeInput,
} from "../../src/modules/email/inputs";

/**
 * An unsubscribe link's search, held as-is — checked by its signature in
 * `switchByLink`, not here.
 */
describe("linkSearchInput", () => {
  it("keeps the search value it was given, under its own key", () => {
    const search = { u: "u1", k: "run_reminder", s: "sig" };
    expect(linkSearchInput.parse({ search })).toStrictEqual({ search });
  });
});

/**
 * Each press carries the revision of the switch its page loaded (design
 * 321, #1403), and is refused without one.
 */
describe("resubscribeInput", () => {
  it("keeps the link and the revision the landing saw", () => {
    const search = { u: "u1", k: "run_reminder", s: "sig" };
    expect(resubscribeInput.parse({ search, seenRevision: 3 })).toStrictEqual({
      search,
      seenRevision: 3,
    });
  });

  it("refuses a press with no revision", () => {
    expect(resubscribeInput.safeParse({ search: {} }).success).toBe(false);
  });
});

describe("notificationSettingsInput", () => {
  it("keeps the switch and the revision the page loaded", () => {
    expect(
      notificationSettingsInput.parse({ runReminder: false, seenRevision: 1 }),
    ).toStrictEqual({ runReminder: false, seenRevision: 1 });
  });

  it("refuses a press with no revision", () => {
    expect(
      notificationSettingsInput.safeParse({ runReminder: false }).success,
    ).toBe(false);
  });
});
