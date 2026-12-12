import { describe, expectTypeOf, it } from "vitest";

import type {
  OperatorEmail,
  OperatorKind,
  OwedEmail,
  OwedKind,
} from "../../src/lib/contracts/email-table";
import { operatorEmailMessage } from "../../src/lib/sql/outbox";
import { emailDebt } from "../../src/modules/email/debt";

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
    expectTypeOf(emailDebt).parameter(0).toEqualTypeOf<OwedEmail>();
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
      .parameter(0)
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
