/**
 * Every email kind's row: who it is for, how it is sent, and where each
 * string it carries comes from. A kind without a row does not compile, a
 * string field without a source does not compile, and a source the row's
 * audience or lane refuses does not compile. What `emailDebt` and
 * `operatorEmailMessage` take is read from it (`OwedEmail`,
 * `OperatorEmail`), so a kind is owed only through the door its row names.
 * And what bounds how often it goes: the count a request makes before it
 * is built, or why it needs none (`countedBy`), which every maker's
 * receipt is typed by.
 *
 * Types only: the table is a type, checked against the rules when it
 * compiles, so nothing here runs and its test pins the rules as types.
 */
import type { EmailKind, EmailRecipient, EmailTemplate } from "./email";

type TemplateOf<K extends EmailKind> = Extract<EmailTemplate, { kind: K }>;

type Joined<P extends string, F extends string> = P extends ""
  ? F
  : `${P}.${F}`;

/**
 * Every path in `T` whose type is `string` itself, not a literal or an
 * enum. A zod `url()`, `email()` or `regex()` still infers `string`, so the
 * type cannot tell a bounded string from a free one: the row says which.
 */
type StringPaths<T, P extends string> = T extends string
  ? string extends T
    ? P
    : never
  : T extends readonly (infer E)[]
    ? StringPaths<E, `${P}[]`>
    : T extends object
      ? {
          [F in keyof T & string]-?: StringPaths<
            NonNullable<T[F]>,
            Joined<P, F>
          >;
        }[keyof T & string]
      : never;

/**
The string paths of one kind's template, e.g. `"url" | "newEmail"`.
*/
type StringFieldsOf<K extends EmailKind> = StringPaths<
  Omit<TemplateOf<K>, "kind">,
  ""
>;

/**
 * Where a string in a template comes from, or what it opens.
 * - `live-token`: a bearer secret, or a link with one.
 * - `minted-id`: an id the server made.
 * - `server-label`: a day, a clock time, or a statement from a fixed list.
 * - `address`: an email address, parsed as one and capped.
 * - `handle`: a runner's handle, held to its charset and screened.
 * - `operator-text`: typed by an operator at the Desk.
 * - `typed-text`: typed by a runner or a stranger.
 */
type StringSource =
  | "live-token"
  | "minted-id"
  | "server-label"
  | "address"
  | "handle"
  | "operator-text"
  | "typed-text";

/**
 * A string an owed row would refuse, carried for a reason a decision
 * states (D-249). `filled: "at send"` marks a field the email's handler
 * fills when it sends: what is owed never carries it.
 */
interface Excepted {
  readonly excepted: "D-249";
  readonly filled?: "at send";
}

type Strings<K extends EmailKind, S> = Readonly<Record<StringFieldsOf<K>, S>>;

/**
What an owed email may carry: no live token, and nobody's typed words.
*/
type OwedSource = Exclude<StringSource, "live-token" | "typed-text">;

/**
What mail to an unproven address may carry: nobody's typed words.
*/
type ToAddressSource = Exclude<StringSource, "typed-text" | "operator-text">;

/**
 * A row: who the kind is for (a Desk operator; a runner, whose address is
 * looked up at the send; or an address as typed, which nobody need have
 * proved), how it is sent (owed through the outbox, law 8c; sent now by
 * the request that causes it; or either), a source for each string, and
 * what bounds it (`countedBy`): each `rate_limits` kind a request counts
 * before one is built, and each reason one goes uncounted. A kind built at
 * two places lists both. Literals here, since the reasons live with the
 * limits: a test in ops holds each to a real kind or reason.
 *
 * The rules, as the only shapes a row can take:
 * - an operator kind is owed;
 * - an owed kind, or one that may go either way, names no live token and
 *   no typed text;
 * - a kind for a typed address names no typed or operator text;
 * - only an owed kind takes an exception, and only D-249's.
 */
type RowOf<K extends EmailKind> = Readonly<{ countedBy: string }> &
  (
    | {
        readonly audience: "operator";
        readonly lane: "owed";
        readonly strings: Strings<K, OwedSource>;
      }
    | {
        readonly audience: "runner";
        readonly lane: "owed" | "either";
        readonly strings: Strings<K, OwedSource | Excepted>;
      }
    | {
        readonly audience: "runner";
        readonly lane: "direct";
        readonly strings: Strings<K, StringSource>;
      }
    | {
        readonly audience: "address";
        readonly lane: "owed" | "either";
        readonly strings: Strings<K, (ToAddressSource & OwedSource) | Excepted>;
      }
    | {
        readonly audience: "address";
        readonly lane: "direct";
        readonly strings: Strings<K, ToAddressSource>;
      }
  );

interface D249 {
  readonly excepted: "D-249";
}

/**
A row for a kind that carries no string.
*/
type NoStrings = Record<never, never>;

/**
Holds a table to the rules: a kind without a row, or a row they refuse, fails.
*/
type Ruled<T extends { readonly [K in EmailKind]: RowOf<K> }> = T;

/**
 * The row shapes the table is written in: owed, sent now, or either, for
 * a runner or an address, and the operators' (always owed). Factored out
 * because the same three keys at every row are the table's syntax, not a
 * fact each kind repeats.
 */
interface Row<A extends string, L extends string, S, C extends string> {
  readonly audience: A;
  readonly lane: L;
  readonly strings: S;
  readonly countedBy: C;
}
type Owed<A extends "runner" | "address", S, C extends string> = Row<
  A,
  "owed",
  S,
  C
>;
type Direct<A extends "runner" | "address", S, C extends string> = Row<
  A,
  "direct",
  S,
  C
>;
type Either<A extends "runner" | "address", S, C extends string> = Row<
  A,
  "either",
  S,
  C
>;
type ForOperators<S, C extends string> = Row<"operator", "owed", S, C>;

type Table = Ruled<{
  // `claimed`: the new user row (sign-up), which counts `verify` but
  // does not wait on it.
  verify_email: Direct<"runner", { url: "live-token" }, "verify" | "claimed">;
  // Counted under `verify` on sign-up and Resend, and under `change` on
  // an email change, so one address draws on both windows.
  existing_account: Either<"runner", NoStrings, "verify" | "change">;
  // The list is the runner's own tokens, each named in their own words,
  // to their own address: sent now, so the row may carry typed text.
  reset_password: Direct<
    "runner",
    {
      url: "live-token";
      "tokens[].tokenId": "minted-id";
      "tokens[].name": "typed-text";
      "tokens[].usedOn": "server-label";
    },
    "reset"
  >;
  email_change: Direct<
    "address",
    { url: "live-token"; newEmail: "address" },
    "change"
  >;
  // `claimed`: the change link's spend.
  email_changed: Owed<"address", { newEmail: "address" }, "claimed">;
  access_confirm: Direct<
    "address",
    { url: "live-token" },
    "access-confirm-to" | "limits off"
  >;
  // `claimed`: the webhook event's claim and the runner's day row.
  run_reminder: Owed<"runner", { landedAt: "server-label" }, "claimed">;
  content_removed: Owed<
    "runner",
    { reason: "server-label"; runDay: "server-label" },
    "operator"
  >;
  account_closed: Owed<"runner", { reason: "operator-text" }, "operator">;
  account_reopened: Owed<"runner", { handle: "handle" }, "operator">;
  invite: Owed<"address", { code: D249 }, "operator">;
  // `claimed`: the connection's delete.
  strava_disconnected: Owed<"runner", NoStrings, "claimed">;
  // `claimed`: the operator's deletion link's spend.
  deletion_scheduled: Owed<
    "runner",
    { day: "server-label" },
    "deletion-notice" | "claimed"
  >;
  deletion_link: Direct<
    "runner",
    { url: "live-token"; until: "server-label"; handle: "handle" },
    "operator"
  >;
  account_closed_age: Owed<
    "runner",
    { day: "server-label"; handle: "handle" },
    "operator"
  >;
  digest: ForOperators<{ day: "server-label" }, "cron">;
  // `claimed`: the export row made ready.
  export_ready: Owed<"runner", { token: D249 }, "claimed">;
  removal_due: ForOperators<NoStrings, "report-runner" | "cron">;
  // `claimed`: the request's confirm.
  removal_requested: ForOperators<
    NoStrings,
    "takedown-to" | "limits off" | "claimed"
  >;
  removal_reminder: ForOperators<NoStrings, "cron">;
  removal_reminder_summary: ForOperators<NoStrings, "cron">;
  removal_request_received: Owed<
    "address",
    {
      confirmRequestId: "minted-id";
      confirmToken: { readonly excepted: "D-249"; readonly filled: "at send" };
      "about.entryId": "minted-id";
    },
    "takedown-to" | "limits off"
  >;
  removal_request_decided: Owed<"address", { reason: D249 }, "operator">;
  takedown_valve: ForOperators<NoStrings, "takedown-valve">;
  api_token_created: Owed<
    "runner",
    {
      tokenId: "minted-id";
      name: D249;
      createdAt: "server-label";
      expiresOn: "server-label";
    },
    "api-token-runner"
  >;
  // Counted under `verify`, the address's link sends, as a Resend is.
  api_token_link: Direct<"runner", { url: "live-token" }, "verify">;
}>;

type KindsWhere<C> = {
  [K in EmailKind]: Table[K] extends C ? K : never;
}[EmailKind];

/**
The operators' kinds: `operatorEmailMessage`'s, and nothing else's.
*/
export type OperatorKind = KindsWhere<{ readonly audience: "operator" }>;

/**
What `emailDebt` may owe: a runner's or an address's, owed or either.
*/
export type OwedKind = KindsWhere<{
  readonly audience: "runner" | "address";
  readonly lane: "owed" | "either";
}>;

/**
The fields of a kind its handler fills at the send.
*/
type FilledAtSendOf<K extends EmailKind> = {
  [P in keyof Table[K]["strings"]]: Table[K]["strings"][P] extends {
    readonly filled: "at send";
  }
    ? P
    : never;
}[keyof Table[K]["strings"]] &
  keyof TemplateOf<K>;

/**
A kind's template as it may be owed: never with a field filled at the send.
*/
type OwedTemplateOf<K extends EmailKind> = Omit<
  TemplateOf<K>,
  FilledAtSendOf<K>
> &
  Readonly<Partial<Record<FilledAtSendOf<K>, never>>>;

/**
`emailDebt`'s first parameter.
*/
export type OwedEmail = {
  [K in OwedKind]: {
    readonly to: EmailRecipient;
    readonly template: OwedTemplateOf<K>;
  };
}[OwedKind];

/**
`operatorEmailMessage`'s first parameter.
*/
export type OperatorEmail = {
  [K in OperatorKind]: {
    readonly to: EmailRecipient;
    readonly template: TemplateOf<K>;
  };
}[OperatorKind];

/**
 * What bounds every kind in `K`: the counts and reasons each of their rows
 * lists. A message whose kind is one of several takes a receipt all of
 * them list.
 */
export type CountedByEvery<K extends EmailKind> = {
  [k in K]: (countedBy: Table[k]["countedBy"]) => void;
}[K] extends (countedBy: infer C extends string) => void
  ? C
  : never;
