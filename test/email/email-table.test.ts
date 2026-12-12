import { describe, expectTypeOf, it } from "vitest";

import type {
  OperatorEmail,
  OperatorKind,
  OwedEmail,
  OwedKind,
} from "../../src/lib/contracts/email-table";
import type {
  EmailOutboxKind,
  OutboxMessage,
  OutboxMessageOf,
} from "../../src/lib/sql/outbox";
import { emailDebt } from "../../src/modules/email/debt";
import {
  operatorEmailMessage,
  type OwableMessage,
} from "../../src/modules/ops/outbox/email-message";
import {
  oweFastPathed,
  oweOutbox,
  type OutboxDebt,
} from "../../src/modules/ops/outbox/outbox";

/**
 * Each email kind declares its audience, its lane and the source of every
 * string it carries, and the two builders take only what its row lets
 * them: these are the table's rules as the compiler holds them.
 */
describe("the email table", () => {
  it("owes a runner's or an address's mail, and never an operator's or a live link", () => {
    expectTypeOf<OwedKind>().toEqualTypeOf<
      | "existing_account"
      | "email_changed"
      | "run_reminder"
      | "content_removed"
      | "account_closed"
      | "account_reopened"
      | "invite"
      | "strava_disconnected"
      | "deletion_scheduled"
      | "account_closed_age"
      | "export_ready"
      | "removal_request_received"
      | "removal_request_decided"
      | "api_token_created"
    >();
    expectTypeOf(emailDebt).parameter(1).toEqualTypeOf<OwedEmail>();
  });

  it("sends an operator's mail only through the operators' builder", () => {
    expectTypeOf<OperatorKind>().toEqualTypeOf<
      | "digest"
      | "removal_due"
      | "removal_requested"
      | "removal_reminder"
      | "removal_reminder_summary"
      | "takedown_valve"
    >();
    expectTypeOf(operatorEmailMessage)
      .parameter(1)
      .toEqualTypeOf<OperatorEmail>();
  });

  it("refuses to owe the digest, a live link, or a runner's mail to the operators", () => {
    expectTypeOf<{
      to: { userId: string };
      template: {
        kind: "digest";
        day: string;
        waiting: number;
        screenerUnfinished: number;
        bansThisWeek: number;
      };
    }>().not.toExtend<OwedEmail>();
    expectTypeOf<{
      to: { userId: string };
      template: { kind: "verify_email"; url: string };
    }>().not.toExtend<OwedEmail>();
    expectTypeOf<{
      to: { userId: string };
      template: { kind: "existing_account" };
    }>().not.toExtend<OperatorEmail>();
  });

  it("owes a removal receipt by its request, never with the token its send fills in", () => {
    interface Receipt {
      kind: "removal_request_received";
      dueAt: number;
      isHidden: boolean;
      confirmRequestId: string;
    }
    expectTypeOf<{
      to: { address: string };
      template: Receipt;
    }>().toExtend<OwedEmail>();
    expectTypeOf<{
      to: { address: string };
      template: Receipt & { confirmToken: string };
    }>().not.toExtend<OwedEmail>();
  });
});

/**
 * The door the table's rules stand behind: a debt takes an email's message
 * only as one of the two builders made it, so no email is owed that the
 * table did not check.
 */
describe("an email's debt", () => {
  it("takes what the two builders return", () => {
    expectTypeOf(emailDebt).returns.toExtend<OwableMessage>();
    expectTypeOf(operatorEmailMessage).returns.toExtend<OwableMessage>();
    expectTypeOf(oweOutbox).parameter(0).toEqualTypeOf<OwableMessage>();
    expectTypeOf(oweFastPathed).parameter(0).toEqualTypeOf<OwableMessage>();
    expectTypeOf<OutboxDebt["message"]>().toEqualTypeOf<OwableMessage>();
  });

  it("refuses an email's kind and payload written out, legal or not", () => {
    expectTypeOf<{
      kind: "email";
      payload: { dedupeKey: string; email: OwedEmail };
    }>().not.toExtend<OwableMessage>();
    expectTypeOf<{
      kind: "operator_email";
      payload: { dedupeKey: string; email: OperatorEmail };
    }>().not.toExtend<OwableMessage>();
  });

  it("refuses an email's message read back from a row", () => {
    expectTypeOf<OutboxMessageOf<"email">>().not.toExtend<OwableMessage>();
    expectTypeOf<
      OutboxMessageOf<"operator_email">
    >().not.toExtend<OwableMessage>();
    expectTypeOf<OutboxMessage>().not.toExtend<OwableMessage>();
  });

  it("still takes every other kind written out, and reads a built email as the wire's", () => {
    expectTypeOf<EmailOutboxKind>().toEqualTypeOf<"email" | "operator_email">();
    expectTypeOf<
      Exclude<OutboxMessage, { kind: "email" | "operator_email" }>
    >().toExtend<OwableMessage>();
    expectTypeOf<OwableMessage>().toExtend<OutboxMessage>();
  });
});
