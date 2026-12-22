/**
 * An email's outbox message, as a debt takes it: built here and nowhere
 * else. Beside the debt (`outbox.ts`) rather than with the wire format in
 * `lib/sql/outbox.ts`, so that what builds an email can name what the
 * limits hand out.
 */
import type { EmailKind } from "../../../lib/contracts/email";
import type {
  CountedByEvery,
  OperatorEmail,
  OwedEmail,
} from "../../../lib/contracts/email-table";
import type {
  EmailOutboxKind,
  OutboxKind,
  OutboxMessage,
  PayloadOf,
  RemovalRef,
  ReportedRef,
} from "../../../lib/sql/outbox";
import { checkReceipt, type ReceiptFor } from "../limits";

/**
 * The receipt an email of kind `K` is built with: a count or a reason its
 * row in the email table lists (`countedBy`), and for a message that may
 * be one of several kinds, one every kind's row lists. Checked, never
 * spent (one count may cover every operator's alert), and never kept: the
 * message carries none, so none outlives the request.
 */
export type EmailReceipt<K extends EmailKind> = ReceiptFor<CountedByEvery<K>>;

/**
 * An email's message as a builder made it, which is the only email a debt
 * takes (`OwableMessage`). A class for its private constructor: an object
 * written out with the same `kind` and `payload` is not one, and neither
 * is a message read back from a row, so every email owed went through a
 * maker below, typed by the email table. What a row reads back stays as
 * wide as the wire (law 9). Each maker takes a receipt first, typed by
 * the table, so an email is built only where what bounds it was settled.
 */
export class BuiltEmailMessage<K extends EmailOutboxKind> {
  /**
  `emailDebt`'s message (the email module's): the table's `OwedEmail`.
  */
  static owed<E extends OwedEmail>(
    receipt: EmailReceipt<E["template"]["kind"]>,
    payload: PayloadOf<"email"> & { readonly email: E },
  ): BuiltEmailMessage<"email"> {
    checkReceipt(receipt);
    return new BuiltEmailMessage("email", payload);
  }

  /**
  `operatorEmailMessage`'s message: the table's `OperatorEmail`.
  */
  static forOperators<E extends OperatorEmail>(
    receipt: EmailReceipt<E["template"]["kind"]>,
    payload: PayloadOf<"operator_email"> & { readonly email: E },
  ): BuiltEmailMessage<"operator_email"> {
    checkReceipt(receipt);
    return new BuiltEmailMessage("operator_email", payload);
  }

  /**
  Never set: it is what keeps a look-alike object from being one.
  */
  declare protected readonly built: K;

  private constructor(
    readonly kind: K,
    readonly payload: PayloadOf<K>,
  ) {}
}

/**
 * What a debt may carry: any kind's message, and an email's only as its
 * builder made it.
 */
export type OwableMessage =
  | Exclude<OutboxMessage, { kind: EmailOutboxKind }>
  | BuiltEmailMessage<"email">
  | BuiltEmailMessage<"operator_email">;

/**
One kind's message, as a debt may carry it.
*/
export type OwableMessageOf<K extends OutboxKind> = Extract<
  OwableMessage,
  { kind: K }
>;

/**
 * An email owed to an operator, as an outbox message (design 232): the
 * `operator_email` kind, drained ahead of every other email. `dedupeKey`
 * names "the same email", as `email`'s does; `about` what the send checks
 * again: for a reminder or a request's alert, the removal it is about
 * (#1419, #1836), for a report's alert, the subject, and for a reminder
 * summary, the requests it counts (#1467). `receipt` is what
 * bounds it, as the email table's row says.
 */
export function operatorEmailMessage<E extends OperatorEmail>(
  receipt: EmailReceipt<E["template"]["kind"]>,
  email: E,
  dedupeKey: string,
  about: {
    readonly removal?: RemovalRef;
    readonly reported?: ReportedRef;
    readonly requests?: readonly string[];
  } = {},
): BuiltEmailMessage<"operator_email"> {
  const { removal, reported, requests } = about;
  return BuiltEmailMessage.forOperators(receipt, {
    dedupeKey,
    email,
    ...(removal !== undefined && { removal }),
    ...(reported !== undefined && { reported }),
    ...(requests !== undefined && { requests: [...requests] }),
  });
}
