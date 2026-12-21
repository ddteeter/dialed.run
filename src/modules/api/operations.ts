/**
 * The operation table (design 346, the iOS plan's row cut to what this
 * slice reads; design 370's session rows): one row per operation the API
 * answers. #765 adds the fields
 * the OpenAPI pipeline needs.
 *
 * - `path` is a `URLPattern` pathname with `:camelCase` parameters
 *   (`/v1/pieces/:pieceId`); the contract writes them OpenAPI's way. Its
 *   pattern is compiled once, as the row is built.
 * - `method` is the one the row answers (design 370 §A2). A token row has
 *   none to name: it is `GET`, so a personal token only reads.
 * - `scheme` is the credential the row takes: `none` (`openOperation`),
 *   `apiToken` (`tokenOperation`, whose `run` is handed the token's
 *   holder) or `session` (`sessionOperation`, which names the request gate
 *   it asks and whose `run` is handed the session that gate held).
 * - `params` is a strict zod object over the path's parameters, each
 *   percent-decoded: one it refuses, or a broken escape, is `NOT_FOUND`,
 *   and a handler never sees a parameter raw.
 * - `query` is a strict zod object over the raw query, where a repeated
 *   parameter is an array: so an unknown parameter, and one given twice,
 *   are refused by the row's own schema.
 * - `body`, on a row that takes one, is a strict zod object over the
 *   request's JSON body, read under the API's ceiling only after the
 *   path's parameters and the query parse. A row with none never reads a
 *   body, whatever the request sent.
 * - `response` is what the row answers, parsed before it is sent: one
 *   schema for a row with no token, one per scope for a token's row, so
 *   a member a scope must not read is refused rather than sent. A row's
 *   `run` answers its body, or `NOT_FOUND` for a thing that exists but
 *   that this holder may not read, which answers as a made-up id does.
 * - `problems` is the codes the row can answer besides its frame's (the
 *   gate's, the limiter's, a refused query or body, a body past the
 *   ceiling, an unexpected throw): `NOT_FOUND` for a row whose path
 *   names a thing, `UPSTREAM_UNAVAILABLE` for one that reads weather,
 *   and a forwarded sign-in's refusals. A row that answers one it does
 *   not name is a reported 500, so the list is what the row answers and
 *   the OpenAPI document can read it.
 *
 * Each row keeps its schemas, so the table can be read (an OpenAPI
 * document, #765) without running it. The table is built on first use.
 */
import { z } from "zod";

import { env } from "../../env";
import {
  apiSessionViewSchema,
  apiSignedInSchema,
  apiSignedOutSchema,
  apiSignInBodySchema,
} from "../../lib/contracts/api-v1/auth";
import { apiBands, bandsSchemas } from "../../lib/contracts/api-v1/bands";
import { apiMetaSchema } from "../../lib/contracts/api-v1/meta";
import type {
  ApiProblem,
  ApiProblemCode,
} from "../../lib/contracts/api-v1/problems";
import type {
  ApiSession,
  SessionGateName,
} from "../../lib/contracts/api-v1/sessions";
import {
  closetQueryShape,
  closetSchemas,
  photoBytesSchema,
  photoSizeSchema,
} from "../../lib/contracts/api-v1/closet";
import {
  apiIdSchema,
  apiSchemaNames,
  onePieceSchemas,
  pageQueryShape,
  pieceSchemas,
  piecesPageSchemas,
  type ApiSchemaNames,
} from "../../lib/contracts/api-v1/reads";
import {
  pieceRunsQueryShape,
  runSchemas,
  runsPageSchemas,
  runsQueryShape,
} from "../../lib/contracts/api-v1/runs";
import type { ApiTokenScope } from "../../lib/contracts/api-tokens";
import { apiAuth, endApiSessionOf } from "../auth/api-sessions";
import type { TokenHolder } from "../auth/api-tokens";
import { Refused, Served, WithBearer, type ForwardRefusal } from "./answers";
import { apiMeta } from "./meta";
import { forwardSignIn } from "./auth-forward";
import { closetPhoto, closetPiece, closetPieces } from "./closet";
import { onePiece, piecesPage } from "./pieces";
import { pieceRunsPage, runDeps, runsPage } from "./runs";
import { sessionView, signOut } from "./session-view";

/**
A query as it arrives: each parameter once, or every value of a repeated one.
*/
export type RawQuery = Readonly<Record<string, string | readonly string[]>>;

/**
The methods a row may answer.
*/
export type Method = "GET" | "POST";

/**
 * The request's body, read under the API's ceiling when a row asks for
 * it: its bytes, or `undefined` when it passed the ceiling.
 */
export type BodyReader = () => Promise<Uint8Array | undefined>;

/**
 * What a row's handler is given: the path's parameters as matched, the
 * raw query, the body's reader, which only a row that takes a body
 * calls, the body's `Content-Type` as sent, and the address Cloudflare's
 * edge says the request came from (`cf-connecting-ip`), which a caller
 * cannot write.
 */
export interface OperationInput {
  readonly params: Readonly<Record<string, string>>;
  readonly query: RawQuery;
  readonly readBody: BodyReader;
  readonly bodyType: string | undefined;
  readonly connectingIp: string | undefined;
  /**
  The request's `If-None-Match`, for a row that serves a stored object.
  */
  readonly ifNoneMatch: string | undefined;
}

/**
What an `apiToken` row's handler is given besides: who the token reads as.
*/
interface Held {
  readonly holder: TokenHolder;
}

/**
What a row with no credential is given besides: nothing.
*/
type Nothing = Record<never, never>;

/**
What a `session` row's handler is given besides: who the session is.
*/
interface InSession {
  readonly session: ApiSession;
}

export type QueryIssues = NonNullable<ApiProblem["issues"]>;

/**
 * The most issues one 400 lists: an array parameter can fail once per
 * value, and a caller needs the first few, not one per value it sent.
 */
export const ISSUES_MAX = 10;

/**
 * What a row's handler answers: its body, and a session's bearer for
 * sign-in to send as `set-auth-token`; the issues its query or body
 * failed on; `not-found`, for path parameters its row refuses or a thing
 * the holder cannot read, which name nothing the API will show;
 * `too-large`, for a body past the ceiling; `refused`, a forwarded
 * sign-in's refusal by its code; or `served`, a response a module made
 * whole (the closet photo, design 374).
 */
export type OperationResult =
  | {
      readonly answer: "body";
      readonly body: unknown;
      readonly token?: string | undefined;
    }
  | { readonly answer: "invalid"; readonly issues: QueryIssues }
  | { readonly answer: "not-found" }
  | { readonly answer: "too-large" }
  | {
      readonly answer: "refused";
      readonly code: ForwardRefusal;
      readonly retryAfterS: number | undefined;
    }
  | { readonly answer: "served"; readonly response: Response };

/**
What a row's `run` may answer besides a body: nothing here for this holder.
*/
export const NOT_FOUND = { answer: "not-found" } as const;

/**
 * The codes a row may name as its own, which a handler can answer and
 * its frame cannot: the two a read answers, and a forwarded sign-in's
 * refusals.
 */
export type RowProblem =
  | Extract<ApiProblemCode, "NOT_FOUND" | "UPSTREAM_UNAVAILABLE">
  | ForwardRefusal;

interface Row {
  readonly id: string;
  readonly method: Method;
  readonly path: string;
  readonly pattern: URLPattern;
  readonly params: z.ZodType;
  readonly query: z.ZodType;
  readonly body: z.ZodType | undefined;
  readonly problems: readonly RowProblem[];
  /**
  Whether the row answers a session's bearer, as `set-auth-token`.
  */
  readonly answersBearer: boolean;
}

/**
A token row's answers, one schema per scope.
*/
export type ScopedResponse = Readonly<Record<ApiTokenScope, z.ZodType>>;

/**
A row that takes no token.
*/
export interface OpenOperation extends Row {
  readonly scheme: "none";
  readonly response: z.ZodType;
  readonly handle: (input: OperationInput) => Promise<OperationResult>;
}

/**
A row behind the `apiToken` gate.
*/
export interface TokenOperation extends Row {
  readonly scheme: "apiToken";
  readonly method: "GET";
  readonly body: undefined;
  readonly response: ScopedResponse;
  readonly handle: (input: OperationInput & Held) => Promise<OperationResult>;
}

/**
A row behind a request gate, over the session a bearer holds.
*/
export interface SessionOperation extends Row {
  readonly scheme: "session";
  readonly gate: SessionGateName;
  readonly response: z.ZodType;
  readonly handle: (
    input: OperationInput & InSession,
  ) => Promise<OperationResult>;
}

export type Operation = OpenOperation | TokenOperation | SessionOperation;

/**
 * A row's schema for its path's parameters or its query: a strict object,
 * so a member it does not declare is refused. (zod's `$strict` and
 * `$strip` have one shape, so the type names the intent and
 * `test/api/serve.test.ts`' table test holds each row to it.)
 */
type StrictObject<Shape extends z.core.$ZodLooseShape> = z.ZodObject<
  Shape,
  z.core.$strict
>;

/**
 * Each parameter percent-decoded, as `URLPattern` leaves it encoded; or
 * nothing when one is not a valid escape, which names nothing.
 */
function decodedParams(
  params: Readonly<Record<string, string>>,
): Record<string, string> | undefined {
  const decoded = new Map<string, string>();
  for (const [name, value] of Object.entries(params)) {
    try {
      decoded.set(name, decodeURIComponent(value));
    } catch {
      return;
    }
  }
  return Object.fromEntries(decoded);
}

/**
What every builder takes, `run` aside.
*/
interface RowSpec<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
> {
  readonly id: string;
  readonly path: string;
  readonly params: StrictObject<Params>;
  readonly query: StrictObject<Query>;
  /**
  The codes the row can answer besides its frame's; none when left out.
  */
  readonly problems?: readonly RowProblem[];
  /**
  The row answers a session's bearer (`WithBearer`); none when left out.
  */
  readonly answersBearer?: true;
}

/**
 * The parsed path parameters and query a `run` is handed, and the
 * request's connecting address.
 */
interface Parsed<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
> {
  readonly params: z.output<StrictObject<Params>>;
  readonly query: z.output<StrictObject<Query>>;
  readonly connectingIp: string | undefined;
  readonly ifNoneMatch: string | undefined;
}

/**
What a row that takes a body is handed besides: the body, parsed.
*/
interface WithBody<Body extends z.core.$ZodLooseShape> {
  readonly body: z.output<StrictObject<Body>>;
}

/**
What a row says of itself that its answers are checked against.
*/
interface Named {
  readonly id: string;
  readonly problems?: readonly RowProblem[];
  readonly answersBearer?: true;
}

/**
The codes a row names as its own: none when it names none.
*/
function problemsOf(spec: Named): readonly RowProblem[] {
  return spec.problems ?? [];
}

/**
 * A row's `run`, and its body's schema when it takes one, whose `run` is
 * then handed the body parsed. `Given` is what the row's scheme adds (the
 * holder, the session).
 */
type Takes<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
  Body extends z.core.$ZodLooseShape,
  Given,
> = TakesNone<Params, Query, Given> | TakesBody<Params, Query, Body, Given>;

/**
A row that takes no body: its `run` is handed none.
*/
interface TakesNone<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
  Given,
> {
  readonly body?: undefined;
  readonly run: (input: Parsed<Params, Query> & Given) => unknown;
}

/**
A row that takes a body: its `run` is handed it, parsed.
*/
interface TakesBody<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
  Body extends z.core.$ZodLooseShape,
  Given,
> {
  readonly body: StrictObject<Body>;
  readonly run: (
    input: Parsed<Params, Query> & Given & WithBody<Body>,
  ) => unknown;
}

/**
What an open row names besides its spec.
*/
interface OpenSpec {
  readonly method: Method;
  readonly response: z.ZodType;
}

/**
What a session row names besides its spec.
*/
interface SessionSpec extends OpenSpec {
  readonly gate: SessionGateName;
}

/**
What a row asks of its input past its parameters and query, or its answer instead.
*/
type Step<Value> = (
  input: OperationInput,
) => Promise<
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly result: OperationResult }
>;

/**
At most `ISSUES_MAX` of a refusal's issues, each its path and zod's code.
*/
function invalid(issues: readonly z.core.$ZodIssue[]): OperationResult {
  return {
    answer: "invalid",
    issues: issues
      .slice(0, ISSUES_MAX)
      .map(({ path, code }) => ({ path: path.map(String), code })),
  };
}

/**
A row with no body asks nothing more, and never reads the body.
*/
function noBody(): ReturnType<Step<undefined>> {
  return Promise.resolve({ ok: true, value: undefined });
}

/**
 * `bytes` as JSON, or `undefined` when they are not UTF-8 JSON, which
 * every body schema refuses (an object is required).
 */
function jsonOf(bytes: Uint8Array): unknown {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    // Not UTF-8 JSON: `value` stays undefined.
  }
  return value;
}

/**
 * Whether a `Content-Type` names JSON: its media type, whatever its
 * parameters, in any case.
 */
export function isJsonType(type: string | undefined): boolean {
  // No type at all reads as "undefined", which is no JSON.
  return String(type)
    .split(";", 1)
    .map((media) => media.trim().toLowerCase())
    .includes("application/json");
}

/**
 * A body sent as anything but JSON: answered as a body that is not JSON
 * is (`invalid` of the issue every body schema raises for it), without
 * reading it.
 */
function notJson(): OperationResult {
  return { answer: "invalid", issues: [{ path: [], code: "invalid_type" }] };
}

/**
 * The body, read under the ceiling and parsed by `schema`. One whose
 * `Content-Type` is not JSON is `invalid` before a byte is read, so a
 * form or `text/plain` post is never parsed. Past the ceiling is
 * `too-large`, and a body that is not JSON, or that the schema refuses,
 * is `invalid` with each issue's path and code, never a value.
 */
function bodyStep<Body extends z.core.$ZodLooseShape>(
  schema: StrictObject<Body>,
): Step<z.output<StrictObject<Body>>> {
  return async ({ readBody, bodyType }) => {
    if (!isJsonType(bodyType)) return { ok: false, result: notJson() };
    const bytes = await readBody();
    if (bytes === undefined) {
      return { ok: false, result: { answer: "too-large" } };
    }
    const read = schema.safeParse(jsonOf(bytes));
    return read.success
      ? { ok: true, value: read.data }
      : { ok: false, result: invalid(read.error.issues) };
  };
}

/**
 * A row's input through its schemas, then `run`: parameters its row
 * refuses are `not-found` before the query is read, and the body is read
 * last, only by a row that takes one.
 */
async function answer<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
  Value,
>(
  spec: RowSpec<Params, Query>,
  input: OperationInput,
  step: Step<Value>,
  response: z.ZodType,
  run: (parsed: Parsed<Params, Query>, value: Value) => unknown,
): Promise<OperationResult> {
  const named = spec.params.safeParse(decodedParams(input.params));
  if (!named.success) return NOT_FOUND;
  const parsed = spec.query.safeParse(input.query);
  if (!parsed.success) return invalid(parsed.error.issues);
  const asked = await step(input);
  if (!asked.ok) return asked.result;
  const body = await run(
    {
      params: named.data,
      query: parsed.data,
      connectingIp: input.connectingIp,
      ifNoneMatch: input.ifNoneMatch,
    },
    asked.value,
  );
  return resultOf(spec, body, response);
}

/**
 * `result`, which answers `code`, for a row that names it. One that
 * does not throws: a reported 500.
 */
function namedBy<Result extends OperationResult>(
  spec: Named,
  code: RowProblem,
  result: Result,
): Result {
  if (!problemsOf(spec).includes(code)) {
    throw new Error(`${spec.id} answered a ${code} it does not name`);
  }
  return result;
}

/**
 * What `run` answered, as a result. A body its schema refuses throws: a
 * reported 500, never a leak. So does a not-found, a refusal or a bearer
 * the row does not name. A module's whole response is sent as it is, never parsed.
 */
function resultOf(
  spec: Named,
  body: unknown,
  response: z.ZodType,
): OperationResult {
  if (body === NOT_FOUND) return namedBy(spec, "NOT_FOUND", NOT_FOUND);
  if (body instanceof Refused) {
    const { code, retryAfterS } = body;
    return namedBy(spec, code, { answer: "refused", code, retryAfterS });
  }
  if (body instanceof Served) {
    return { answer: "served", response: body.response };
  }
  if (body instanceof WithBearer) {
    if (spec.answersBearer !== true) {
      throw new Error(`${spec.id} answered a bearer it does not name`);
    }
    return {
      answer: "body",
      body: response.parse(body.body),
      token: body.token,
    };
  }
  return { answer: "body", body: response.parse(body) };
}

/**
 * A row's handler over what its scheme gives (`Given`): its `run`, with
 * the body when the row takes one. `response` picks the schema the answer
 * is parsed by, which for a token row is its scope's.
 */
function handlerOf<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
  Body extends z.core.$ZodLooseShape,
  Given,
>(
  spec: RowSpec<Params, Query>,
  takes: Takes<Params, Query, Body, Given>,
  response: (given: Given) => z.ZodType,
): (input: OperationInput, given: Given) => Promise<OperationResult> {
  if (takes.body === undefined) {
    const { run } = takes;
    return (input, given) =>
      answer(spec, input, noBody, response(given), (parsed) =>
        run({ ...parsed, ...given }),
      );
  }
  const { body, run } = takes;
  return (input, given) =>
    answer(spec, input, bodyStep(body), response(given), (parsed, value) =>
      run({ ...parsed, ...given, body: value }),
    );
}

/**
What every row keeps, from its spec.
*/
function rowOf<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
>(spec: RowSpec<Params, Query>) {
  return {
    id: spec.id,
    path: spec.path,
    pattern: new URLPattern({ pathname: spec.path }),
    params: spec.params,
    query: spec.query,
    problems: problemsOf(spec),
    answersBearer: spec.answersBearer === true,
  };
}

/**
 * A builder of the rows that may take a body: overloaded, so a row's
 * `run` is typed by whether the row names a body schema.
 */
interface Builder<Spec, Given, Built> {
  <Params extends z.core.$ZodLooseShape, Query extends z.core.$ZodLooseShape>(
    row: RowSpec<Params, Query> & Spec & TakesNone<Params, Query, Given>,
  ): Built;
  <
    Params extends z.core.$ZodLooseShape,
    Query extends z.core.$ZodLooseShape,
    Body extends z.core.$ZodLooseShape,
  >(
    row: RowSpec<Params, Query> & Spec & TakesBody<Params, Query, Body, Given>,
  ): Built;
}

/**
What every row that may take a body keeps, besides its scheme's own fields.
*/
type Common = ReturnType<typeof rowOf> & {
  readonly method: Method;
  readonly body: z.ZodType | undefined;
  readonly response: z.ZodType;
};

/**
 * A `Builder` whose rows `finish` completes with their scheme: it is
 * handed the row, what every row keeps, and the row's handler over what
 * the scheme gives.
 */
function builderOf<Spec extends OpenSpec, Given, Built>(
  finish: (
    row: Spec,
    common: Common,
    handle: (input: OperationInput, given: Given) => Promise<OperationResult>,
  ) => Built,
): Builder<Spec, Given, Built> {
  return <
    Params extends z.core.$ZodLooseShape,
    Query extends z.core.$ZodLooseShape,
    Body extends z.core.$ZodLooseShape,
  >(
    row: RowSpec<Params, Query> & Spec & Takes<Params, Query, Body, Given>,
  ) =>
    finish(
      row,
      {
        ...rowOf(row),
        method: row.method,
        body: row.body,
        response: row.response,
      },
      handlerOf<Params, Query, Body, Given>(row, row, () => row.response),
    );
}

/**
 * A row that takes no credential, typed against its own schemas: the
 * handler sees the parsed path parameters, query and body, and the table
 * sees only `handle`.
 */
export const openOperation = builderOf<OpenSpec, Nothing, OpenOperation>(
  (_, common, handle) => ({
    ...common,
    scheme: "none",
    handle: (input) => handle(input, {}),
  }),
);

/**
 * A row behind the `apiToken` gate: as `openOperation`, and its `run` is
 * handed the holder the gate let through. It is a `GET` and takes no
 * body: a personal token only reads.
 */
export function tokenOperation<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
>(
  row: RowSpec<Params, Query> & {
    readonly response: ScopedResponse;
    readonly run: (input: Parsed<Params, Query> & Held) => unknown;
  },
): TokenOperation {
  const handle = handlerOf<Params, Query, Record<never, never>, Held>(
    row,
    { run: row.run },
    ({ holder }) => row.response[holder.scope],
  );
  return {
    ...rowOf(row),
    method: "GET",
    body: undefined,
    response: row.response,
    scheme: "apiToken",
    handle: ({ holder, ...input }) => handle(input, { holder }),
  };
}

/**
 * A row behind a request gate (design 370 §A2): as `openOperation`, and its
 * `run` is handed the session the gate named by `gate` held.
 */
export const sessionOperation = builderOf<
  SessionSpec,
  InSession,
  SessionOperation
>((row, common, handle) => ({
  ...common,
  gate: row.gate,
  scheme: "session",
  handle: ({ session, ...input }) => handle(input, { session }),
}));

/**
The table, once built.
*/
const table: { rows?: readonly Operation[] } = {};

/**
 * What a row with no path parameters and no query takes: neither, so any
 * parameter a caller adds is refused.
 */
function noInput() {
  return { params: z.strictObject({}), query: z.strictObject({}) };
}

/**
 * Every row the API answers, built afresh on each call: `operations()`
 * keeps the first, and a test that reads a row builds its own. `names`
 * is where the schemas two answers hold are named (each scope's piece
 * and run): the OpenAPI document's build hands in its own and reads the
 * names back; the Worker's are never read.
 */
export function operationRows(
  names: ApiSchemaNames = apiSchemaNames(),
): readonly Operation[] {
  const pieces = pieceSchemas(names);
  const runs = runsPageSchemas(runSchemas(names));
  const closet = closetSchemas(names);
  return [
    openOperation({
      id: "meta",
      method: "GET",
      path: "/v1/meta",
      ...noInput(),
      response: apiMetaSchema,
      run: () => apiMeta(),
    }),
    tokenOperation({
      id: "pieces",
      path: "/v1/pieces",
      params: z.strictObject({}),
      query: z.strictObject(pageQueryShape()),
      response: piecesPageSchemas(pieces),
      run: ({ holder, query }) => piecesPage(holder, query),
    }),
    tokenOperation({
      id: "piece",
      path: "/v1/pieces/:pieceId",
      params: z.strictObject({ pieceId: apiIdSchema() }),
      query: z.strictObject({}),
      problems: ["NOT_FOUND"],
      response: onePieceSchemas(pieces),
      run: async ({ holder, params }) =>
        (await onePiece(holder, params.pieceId)) ?? NOT_FOUND,
    }),
    tokenOperation({
      id: "pieceRuns",
      path: "/v1/pieces/:pieceId/runs",
      params: z.strictObject({ pieceId: apiIdSchema() }),
      query: z.strictObject(pieceRunsQueryShape()),
      problems: ["NOT_FOUND", "UPSTREAM_UNAVAILABLE"],
      response: runs,
      run: async ({ holder, params, query: { asOf, ...window } }) =>
        (await pieceRunsPage(
          holder,
          params.pieceId,
          { ...window, through: asOf },
          runDeps(env, holder.userId),
        )) ?? NOT_FOUND,
    }),
    tokenOperation({
      id: "runs",
      path: "/v1/runs",
      params: z.strictObject({}),
      query: z.strictObject(runsQueryShape()),
      problems: ["UPSTREAM_UNAVAILABLE"],
      response: runs,
      run: ({ holder, query: { to, ...window } }) =>
        runsPage(
          holder,
          { ...window, through: to },
          runDeps(env, holder.userId),
        ),
    }),
    tokenOperation({
      id: "bands",
      path: "/v1/bands",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: bandsSchemas(),
      run: ({ holder }) => ({ data: apiBands(), scope: holder.scope }),
    }),
    // The app's session (design 370 §A3). Sign-in is open: it makes the
    // session the other two hold.
    openOperation({
      id: "sign-in",
      method: "POST",
      path: "/v1/auth/sign-in/email",
      ...noInput(),
      body: apiSignInBodySchema(),
      answersBearer: true,
      problems: ["CREDENTIALS_REFUSED", "RATE_LIMITED", "ACCOUNT_UNAVAILABLE"],
      response: apiSignedInSchema(),
      run: ({ body, connectingIp }) =>
        forwardSignIn(apiAuth(), body, connectingIp, endApiSessionOf),
    }),
    // Any session a purge has not reached may end, as on the web.
    sessionOperation({
      id: "sign-out",
      method: "POST",
      path: "/v1/auth/sign-out",
      gate: "requireUserIdWhileLeaving",
      ...noInput(),
      response: apiSignedOutSchema(),
      run: signOut,
    }),
    // A runner behind on the terms is told who they are; the next row
    // that needs the terms says so.
    sessionOperation({
      id: "session",
      method: "GET",
      path: "/v1/session",
      gate: "requireUserIdBeforeTerms",
      ...noInput(),
      response: apiSessionViewSchema(),
      run: sessionView,
    }),
    // The app's closet (design 374): the web's closet, through the same
    // `closet/ops` reads, for a runner on the terms as the web asks.
    sessionOperation({
      id: "closet",
      method: "GET",
      path: "/v1/closet/pieces",
      gate: "requireUserId",
      params: z.strictObject({}),
      query: z.strictObject(closetQueryShape()),
      response: closet.list,
      run: closetPieces,
    }),
    sessionOperation({
      id: "closetPiece",
      method: "GET",
      path: "/v1/closet/pieces/:pieceId",
      gate: "requireUserId",
      params: z.strictObject({ pieceId: apiIdSchema() }),
      query: z.strictObject({}),
      problems: ["NOT_FOUND"],
      response: closet.one,
      run: async (input) => (await closetPiece(input)) ?? NOT_FOUND,
    }),
    // The photo's version rides the path as the web's does (`v`), for the
    // cache alone: the row reads the stored photo whatever it says.
    sessionOperation({
      id: "closetPhoto",
      method: "GET",
      path: "/v1/closet/pieces/:pieceId/photos/:size",
      gate: "requireUserId",
      params: z.strictObject({
        pieceId: apiIdSchema(),
        size: photoSizeSchema(),
      }),
      query: z.strictObject({ v: z.string().max(40).optional() }),
      problems: ["NOT_FOUND"],
      response: photoBytesSchema(),
      run: async (input) => (await closetPhoto(input)) ?? NOT_FOUND,
    }),
  ];
}

/**
Every row the API answers, built on first use.
*/
export function operations(): readonly Operation[] {
  table.rows ??= operationRows();
  return table.rows;
}
