import { beforeEach, describe, expect, it } from "vitest";
import { newUlid } from "../../src/lib/ids";
import { COUNT_MAX } from "../../src/lib/sized";

import {
  acceptTermsInput,
  deskRowInput,
  exportRequestInput,
  legalPageInput,
  newInviteInput,
  newInviteSchema,
  requestAccessInput,
  resendInput,
  accountDeletionPress,
  changeEmailPress,
  claimUsernamePress,
  codeRevisionInput,
  keepMyAccountInput,
  keepPlaceholderInput,
  shownRequestInput,
} from "../../src/modules/account/inputs";

/**
 * Au4's Resend: parsed loosely, since an address that is not one simply has
 * no account and the answer is the same either way.
 */
describe("resendInput", () => {
  it("parses a short, ordinary address, keeping the field", () => {
    expect(resendInput.parse({ email: "a@b.com" })).toStrictEqual({
      email: "a@b.com",
    });
  });
});

describe("requestAccessInput", () => {
  it("keeps the turnstile token and the form's key alongside the request's own fields", () => {
    expect(
      requestAccessInput().parse({
        email: "a@b.com",
        note: "",
        turnstileToken: "tok",
        idempotencyKey: "k",
      }),
    ).toStrictEqual({
      email: "a@b.com",
      note: "",
      turnstileToken: "tok",
      idempotencyKey: "k",
    });
  });

  it("is optional, and accepts a token far short of the 2048 cap", () => {
    const parsed = requestAccessInput().parse({
      email: "a@b.com",
      note: "",
      idempotencyKey: "k",
    });
    expect(parsed.turnstileToken).toBeUndefined();
    expect(
      requestAccessInput().safeParse({
        email: "a@b.com",
        note: "",
        turnstileToken: "short-token",
        idempotencyKey: "k",
      }).success,
    ).toBe(true);
  });

  it("refuses a request with no key, or an empty one (law 8b, #1280)", () => {
    for (const keyed of [{}, { idempotencyKey: "" }]) {
      expect(
        requestAccessInput().safeParse({ email: "a@b.com", note: "", ...keyed })
          .success,
      ).toBe(false);
    }
  });
});

describe("newInviteSchema", () => {
  it("refuses a label over 60 characters with its own sentence", () => {
    const result = newInviteSchema.safeParse({
      label: "x".repeat(61),
      maxUses: 1,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      "Keep the label under 60 characters.",
    );
  });
});

describe("exportRequestInput", () => {
  it("keeps the press's key, from one character to 64", () => {
    expect(exportRequestInput.parse({ idempotencyKey: "k" })).toStrictEqual({
      idempotencyKey: "k",
    });
    const longest = "k".repeat(64);
    expect(exportRequestInput.parse({ idempotencyKey: longest })).toStrictEqual(
      { idempotencyKey: longest },
    );
  });

  it("refuses no key, an empty one, and one past 64", () => {
    expect(exportRequestInput.safeParse({}).success).toBe(false);
    expect(exportRequestInput.safeParse({ idempotencyKey: "" }).success).toBe(
      false,
    );
    expect(
      exportRequestInput.safeParse({ idempotencyKey: "k".repeat(65) }).success,
    ).toBe(false);
  });
});

describe("newInviteInput", () => {
  const base = { label: "Group", maxUses: 5 };

  it("keeps a key of ordinary length, in the parsed output", () => {
    const key = "k".repeat(30);
    const parsed = newInviteInput.parse({ ...base, idempotencyKey: key });
    expect(parsed.idempotencyKey).toBe(key);
  });

  it("accepts the key's exact bounds and refuses past them", () => {
    expect(
      newInviteInput.safeParse({ ...base, idempotencyKey: "k" }).success,
    ).toBe(true);
    expect(
      newInviteInput.safeParse({ ...base, idempotencyKey: "k".repeat(64) })
        .success,
    ).toBe(true);
    expect(
      newInviteInput.safeParse({ ...base, idempotencyKey: "" }).success,
    ).toBe(false);
    expect(
      newInviteInput.safeParse({ ...base, idempotencyKey: "k".repeat(65) })
        .success,
    ).toBe(false);
  });
});

describe("deskRowInput", () => {
  it("keeps an id of ordinary length, in the parsed output", () => {
    const id = "r".repeat(30);
    expect(deskRowInput.parse({ id })).toStrictEqual({ id });
  });

  it("accepts the id's exact bounds and refuses past them", () => {
    expect(deskRowInput.safeParse({ id: "r" }).success).toBe(true);
    expect(deskRowInput.safeParse({ id: "r".repeat(64) }).success).toBe(true);
    expect(deskRowInput.safeParse({ id: "" }).success).toBe(false);
    expect(deskRowInput.safeParse({ id: "r".repeat(65) }).success).toBe(false);
  });
});

describe("codeRevisionInput (#1347, #1418)", () => {
  it("keeps the code's revision beside the row, in the parsed output", () => {
    expect(
      codeRevisionInput.parse({ id: "code-1", revision: 3 }),
    ).toStrictEqual({ id: "code-1", revision: 3 });
  });

  it("refuses a press that names no revision, or not a whole, non-negative one", () => {
    expect(codeRevisionInput.safeParse({ id: "code-1" }).success).toBe(false);
    expect(
      codeRevisionInput.safeParse({ id: "code-1", revision: 1.5 }).success,
    ).toBe(false);
    expect(
      codeRevisionInput.safeParse({ id: "code-1", revision: -1 }).success,
    ).toBe(false);
    expect(
      codeRevisionInput.safeParse({ id: "code-1", revision: 0 }).success,
    ).toBe(true);
  });
});

describe("shownRequestInput (#1406)", () => {
  it("keeps the request's time beside the row, in the parsed output", () => {
    expect(
      shownRequestInput.parse({ id: "req-1", updatedAt: 1_700_000_000 }),
    ).toStrictEqual({ id: "req-1", updatedAt: 1_700_000_000 });
  });

  it("refuses a press that names no time, or not a whole, non-negative one", () => {
    expect(shownRequestInput.safeParse({ id: "req-1" }).success).toBe(false);
    expect(
      shownRequestInput.safeParse({ id: "req-1", updatedAt: 1.5 }).success,
    ).toBe(false);
    expect(
      shownRequestInput.safeParse({ id: "req-1", updatedAt: -1 }).success,
    ).toBe(false);
    expect(
      shownRequestInput.safeParse({ id: "req-1", updatedAt: 0 }).success,
    ).toBe(true);
  });
});

describe("legalPageInput (ACC-13)", () => {
  it("names only a legal text that exists", () => {
    for (const slug of ["privacy", "terms", "copyright"]) {
      expect(legalPageInput.parse({ slug })).toStrictEqual({ slug });
    }
    for (const slug of ["privacy-policy", "Terms", "", undefined]) {
      expect(legalPageInput.safeParse({ slug }).success).toBe(false);
    }
    expect(legalPageInput.safeParse({}).success).toBe(false);
  });
});

describe("acceptTermsInput (ACC-6)", () => {
  it("takes the whole, positive version the page showed, and nothing else", () => {
    expect(acceptTermsInput.parse({ version: 2 })).toStrictEqual({
      version: 2,
    });
    for (const version of [0, -1, 1.5, "2", undefined]) {
      expect(acceptTermsInput.safeParse({ version }).success).toBe(false);
    }
  });

  it("takes a version up to a billion, and none past it", () => {
    expect(acceptTermsInput.parse({ version: COUNT_MAX })).toStrictEqual({
      version: COUNT_MAX,
    });
    expect(acceptTermsInput.safeParse({ version: COUNT_MAX + 1 }).success).toBe(
      false,
    );
  });
});

describe("claimUsernamePress (#1408)", () => {
  // Minted when the tests run, not while the file is collected (#1844).
  let idempotencyKey: string;
  beforeEach(() => {
    idempotencyKey = newUlid();
  });

  it("takes the handle typed, the one the page showed, and the press's key, stored as typed is", () => {
    expect(
      claimUsernamePress().parse({
        username: "Next_One",
        shown: "First_One",
        idempotencyKey,
      }),
    ).toStrictEqual({
      username: "next_one",
      shown: "first_one",
      idempotencyKey,
    });
  });

  it("takes a first pick, which showed no handle", () => {
    expect(
      claimUsernamePress().parse({ username: "first_one", idempotencyKey }),
    ).toStrictEqual({ username: "first_one", idempotencyKey });
  });

  it("refuses a shown handle that is not one, and a press with no key", () => {
    expect(
      claimUsernamePress().safeParse({
        username: "first_one",
        shown: "x",
        idempotencyKey,
      }).success,
    ).toBe(false);
    expect(
      claimUsernamePress().safeParse({ username: "first_one" }).success,
    ).toBe(false);
  });
});

describe("keepPlaceholderInput (#1408)", () => {
  it("takes the placeholder shown, and refuses a Keep that names none", () => {
    expect(
      keepPlaceholderInput().parse({ shown: "runner_4821" }),
    ).toStrictEqual({
      shown: "runner_4821",
    });
    expect(keepPlaceholderInput().safeParse({}).success).toBe(false);
  });
});

describe("keepMyAccountInput (#1408)", () => {
  it("takes the day the request shown ends, and refuses a Keep without it", () => {
    expect(
      keepMyAccountInput.parse({ purgeAfter: 1_759_536_000 }),
    ).toStrictEqual({ purgeAfter: 1_759_536_000 });
    for (const purgeAfter of [undefined, -1, 1.5]) {
      expect(keepMyAccountInput.safeParse({ purgeAfter }).success).toBe(false);
    }
  });
});

describe("accountDeletionPress (#1409)", () => {
  it("takes the sheet's password and the press's key", () => {
    expect(
      accountDeletionPress().parse({
        currentPassword: "typed-one",
        idempotencyKey: "press-1",
      }),
    ).toStrictEqual({
      currentPassword: "typed-one",
      idempotencyKey: "press-1",
    });
  });

  it("takes a key alone, for an account with no password", () => {
    expect(
      accountDeletionPress().parse({ idempotencyKey: "press-1" }),
    ).toStrictEqual({ idempotencyKey: "press-1" });
  });

  it("refuses a press that carries no key", () => {
    expect(
      accountDeletionPress().safeParse({ currentPassword: "typed-one" })
        .success,
    ).toBe(false);
    expect(
      accountDeletionPress().safeParse({ idempotencyKey: "" }).success,
    ).toBe(false);
  });
});

describe("changeEmailPress (#1408)", () => {
  const fields = { email: "new@example.com", currentPassword: "typed-one" };

  it("takes the form's fields and the press's key", () => {
    expect(
      changeEmailPress().parse({ ...fields, idempotencyKey: "press-1" }),
    ).toStrictEqual({ ...fields, idempotencyKey: "press-1" });
  });

  it("refuses a change that carries no key", () => {
    expect(changeEmailPress().safeParse(fields).success).toBe(false);
    expect(
      changeEmailPress().safeParse({ ...fields, idempotencyKey: "" }).success,
    ).toBe(false);
  });
});
