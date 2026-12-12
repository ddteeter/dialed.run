/**
 * An email's outbox message, as a debt takes it: built here and nowhere
 * else. Beside the debt (`outbox.ts`) rather than with the wire format in
 * `lib/sql/outbox.ts`, so that what builds an email can name what the
 * limits hand out.
 */
import type {
  OperatorEmail,
  OwedEmail,
} from "../../../lib/contracts/email-table";
import type {
  EmailOutboxKind,
  OutboxKind,
  OutboxMessage,
  PayloadOf,
  RemovalRef,
} from "../../../lib/sql/outbox";

/**
 * An email's message as a builder made it, which is the only email a debt
 * takes (`OwableMessage`). A class for its private constructor: an object
 * written out with the same `kind` and `payload` is not one, and neither
 * is a message read back from a row, so every email owed went through a
 * maker below, typed by the email table. What a row reads back stays as
 * wide as the wire (law 9).
 */
export class BuiltEmailMessage<K extends EmailOutboxKind> {
  /**
  `emailDebt`'s message (the email module's): the table's `OwedEmail`.
  */
  static owed(
    payload: PayloadOf<"email"> & { readonly email: OwedEmail },
  ): BuiltEmailMessage<"email"> {
    return new BuiltEmailMessage("email", payload);
  }

  /**
  `operatorEmailMessage`'s message: the table's `OperatorEmail`.
  */
  static forOperators(
    payload: PayloadOf<"operator_email"> & { readonly email: OperatorEmail },
  ): BuiltEmailMessage<"operator_email"> {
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
 * again: for a reminder, the removal it is about (#1419), and for a
 * reminder summary, the requests it counts (#1467).
 */
export function operatorEmailMessage(
  email: OperatorEmail,
  dedupeKey: string,
  about: {
    readonly removal?: RemovalRef;
    readonly requests?: readonly string[];
  } = {},
): BuiltEmailMessage<"operator_email"> {
  const { removal, requests } = about;
  return BuiltEmailMessage.forOperators({
    dedupeKey,
    email,
    ...(removal !== undefined && { removal }),
    ...(requests !== undefined && { requests: [...requests] }),
  });
}
