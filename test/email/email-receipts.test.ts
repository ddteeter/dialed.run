import { describe, expect, expectTypeOf, it } from "vitest";

import type { EmailKind } from "../../src/lib/contracts/email";
import type { CountedByEvery } from "../../src/lib/contracts/email-table";
import type { RateLimitKind } from "../../src/lib/contracts/rate-limits";
import { deliverEmail, emailDebt } from "../../src/modules/email";
import { checkReceipt, Uncounted } from "../../src/modules/ops/limits";
import type {
  Counted,
  UncountedReason,
} from "../../src/modules/ops/limits/rate-limit";
import {
  BuiltEmailMessage,
  operatorEmailMessage,
  type EmailReceipt,
} from "../../src/modules/ops/outbox/email-message";
import { countedFor } from "../email-receipts";
import { core, fakeMail, seedUser } from "./helpers";

/**
 * Every email is built with a receipt: the count its row in the email
 * table names (`countedBy`), or a reason it needs none. The types say
 * which; each maker refuses anything that is not a receipt at all.
 */
describe("an email's receipt, as the table types it", () => {
  it("is the count a kind's row names, and no other", () => {
    expectTypeOf<EmailReceipt<"reset_password">>().toEqualTypeOf<
      Counted<"reset">
    >();
    expectTypeOf<Counted<"change">>().not.toExtend<
      EmailReceipt<"reset_password">
    >();
    expectTypeOf<Uncounted<"operator">>().not.toExtend<
      EmailReceipt<"reset_password">
    >();
  });

  it("is a reason a kind's row names, and no other", () => {
    expectTypeOf<EmailReceipt<"account_closed">>().toEqualTypeOf<
      Uncounted<"operator">
    >();
    expectTypeOf<Uncounted<"cron">>().not.toExtend<
      EmailReceipt<"account_closed">
    >();
    expectTypeOf<Uncounted>().not.toExtend<EmailReceipt<"account_closed">>();
  });

  it("is either, for a kind built at two places", () => {
    expectTypeOf<EmailReceipt<"verify_email">>().toEqualTypeOf<
      Counted<"verify"> | Uncounted<"claimed">
    >();
    expectTypeOf<EmailReceipt<"access_confirm">>().toEqualTypeOf<
      Counted<"access-confirm-to"> | Uncounted<"limits off">
    >();
  });

  it("is one every kind lists, for a message that may be one of several", () => {
    expectTypeOf<
      EmailReceipt<"verify_email" | "existing_account">
    >().toEqualTypeOf<Counted<"verify">>();
    expectTypeOf<EmailReceipt<"verify_email" | "reset_password">>().toBeNever();
  });

  it("names only real counts and reasons in the table", () => {
    type Named = { [K in EmailKind]: CountedByEvery<K> }[EmailKind];
    expectTypeOf<Exclude<Named, RateLimitKind | UncountedReason>>().toBeNever();
  });
});

describe("checkReceipt", () => {
  it("takes a count and an uncounted call", async () => {
    const counted = await countedFor("reset");
    expect(() => {
      checkReceipt(counted);
    }).not.toThrow();
    expect(() => {
      checkReceipt(new Uncounted("cron"));
    }).not.toThrow();
  });

  it("refuses nothing, and an object shaped like a receipt", () => {
    for (const forged of [undefined, { kind: "reset" }, { reason: "cron" }]) {
      expect(() => {
        checkReceipt(forged);
      }).toThrow(new TypeError("Not a receipt"));
    }
  });
});

describe("an email's maker", () => {
  const owed = {
    to: { userId: "u1" },
    template: { kind: "account_closed", reason: "Spam." },
  } as const;
  const forOperators = {
    to: { userId: "op" },
    template: { kind: "removal_reminder_summary", count: 1 },
  } as const;

  it("builds a debt only with a receipt, and keeps none on it", () => {
    expect(() => {
      Reflect.apply(emailDebt, undefined, [{}, owed, { dedupeKey: "k" }]);
    }).toThrow(new TypeError("Not a receipt"));
    const message = emailDebt(new Uncounted("operator"), owed, {
      dedupeKey: "k",
    });
    expect(Object.keys(message)).toStrictEqual(["kind", "payload"]);
    expect(message.payload).toStrictEqual({ dedupeKey: "k", email: owed });
  });

  it("builds an operator's message only with a receipt, and keeps none on it", () => {
    expect(() => {
      Reflect.apply(operatorEmailMessage, undefined, [{}, forOperators, "k"]);
    }).toThrow(new TypeError("Not a receipt"));
    const message = operatorEmailMessage(
      new Uncounted("cron"),
      forOperators,
      "k",
    );
    expect(Object.keys(message)).toStrictEqual(["kind", "payload"]);
    expect(message.payload).toStrictEqual({
      dedupeKey: "k",
      email: forOperators,
    });
  });

  it("is the class's own makers, each refusing what is not a receipt", () => {
    const payload = { dedupeKey: "k", email: owed };
    expect(() => {
      Reflect.apply(BuiltEmailMessage.owed.bind(BuiltEmailMessage), undefined, [
        {},
        payload,
      ]);
    }).toThrow(new TypeError("Not a receipt"));
    expect(() => {
      Reflect.apply(
        BuiltEmailMessage.forOperators.bind(BuiltEmailMessage),
        undefined,
        [{}, { dedupeKey: "k", email: forOperators }],
      );
    }).toThrow(new TypeError("Not a receipt"));
  });
});

describe("deliverEmail", () => {
  it("sends nothing without a receipt", async () => {
    const { userId } = await seedUser();
    const mail = fakeMail();
    await expect(
      Reflect.apply(deliverEmail, undefined, [
        undefined,
        core(),
        { to: { userId }, template: { kind: "existing_account" } },
        mail,
      ]),
    ).rejects.toThrow(new TypeError("Not a receipt"));
    expect(mail.sent).toStrictEqual([]);
  });

  it("sends with one", async () => {
    const { userId } = await seedUser();
    const mail = fakeMail();
    expect(
      await deliverEmail(
        await countedFor("verify"),
        core(),
        { to: { userId }, template: { kind: "existing_account" } },
        mail,
      ),
    ).toBe("sent");
    expect(mail.sent).toHaveLength(1);
  });
});
