import { describe, expect, it } from "vitest";

import { apiProblemCodes } from "../../src/lib/contracts/api-v1/problems";
import { apiSchemaNames } from "../../src/lib/contracts/api-v1/reads";
import {
  type Operation,
  operationRows,
} from "../../src/modules/api/operations";
import {
  type DocumentedRow,
  openApiDocument,
} from "../../src/modules/api/openapi";

import { closedPlaces, documentOf } from "./openapi-document";

/**
 * The committed `/v1` contract (design 371): `openapi/v1.json` is the
 * operation table's own document, written as the assembler writes it. A
 * row or a schema that changes what the API takes or answers fails here
 * until the file is regenerated with `npm run openapi`, so the change is
 * in the diff a reviewer reads.
 *
 * In workerd: the table reaches `env`, so only this project can load it.
 */

/**
 * The rows the document does not hold yet, each with why: the assembler
 * writes a `GET` with no body and no session, and the app's session rows
 * (design 370) came after it. The list only shrinks.
 */
const notYetDocumented = {
  "sign-in": "a POST with a body (design 371, the session rows)",
  "sign-out": "a session row's gate and its refusals (design 371)",
  session: "a session row's gate and its refusals (design 371)",
} as const satisfies Readonly<Record<string, string>>;

/**
 * The table's rows the document holds: every row but those listed. A
 * row the assembler cannot write and the list does not name is refused,
 * rather than written as a `GET` it is not.
 */
function documentedRows(rows: readonly Operation[]): readonly DocumentedRow[] {
  return rows.flatMap((row) => {
    if (Object.hasOwn(notYetDocumented, row.id)) {
      return [];
    }
    if (
      row.scheme === "session" ||
      row.method !== "GET" ||
      row.body !== undefined
    ) {
      throw new TypeError(`${row.id}: the assembler cannot write this row`);
    }
    return [row];
  });
}

/**
 * The codes the document answers on no row, each with why. A code added
 * to the contract fails the test below until a documented row answers it
 * (its frame's or its own `problems`) or it is listed here. The session
 * rows' codes leave this list with those rows.
 */
const answeredOnNoRow = {
  METHOD_NOT_ALLOWED: "asked before any row is matched, so no row answers it",
  AUTH_REQUIRED: "a session gate's refusal; no session row is documented",
  TERMS_NOT_ACCEPTED: "a session gate's refusal; no session row is documented",
  EMAIL_UNCONFIRMED: "a session gate's refusal; no session row is documented",
  ACCOUNT_LEAVING: "a session gate's refusal; no session row is documented",
  FORBIDDEN: "a session gate's refusal; no session row is documented",
  CREDENTIALS_REFUSED: "sign-in's own, and sign-in is not documented",
  PAYLOAD_TOO_LARGE: "a body's, and no row with a body is documented",
} as const satisfies Readonly<Record<string, string>>;

/**
The table's document, over the names its rows were built with.
*/
function tableDocument() {
  const names = apiSchemaNames();
  return documentOf(documentedRows(operationRows(names)), names);
}

describe("the committed /v1 contract", () => {
  it("is the operation table's document", async () => {
    const names = apiSchemaNames();
    const document = openApiDocument(
      documentedRows(operationRows(names)),
      names,
    );
    const written = `${JSON.stringify(document, undefined, 2)}\n`;

    await expect(written).toMatchFileSnapshot("../../openapi/v1.json");
  });

  it("answers nothing a later deploy's answer would be refused at", () => {
    const { components } = tableDocument();

    expect(closedPlaces(components.schemas)).toStrictEqual([]);
  });

  it("leaves out only rows the table has, and holds every other", () => {
    const ids = operationRows().map((row) => row.id);
    const held = new Set(documentedRows(operationRows()).map((row) => row.id));

    expect(new Set(Object.keys(notYetDocumented))).toStrictEqual(
      new Set(ids.filter((id) => !held.has(id))),
    );
  });

  it.each(Object.keys(notYetDocumented))(
    "refuses %s under a name the list does not hold",
    (id) => {
      const renamed = operationRows()
        .filter((row) => row.id === id)
        .map((row) => ({ ...row, id: `${id}-unlisted` }));

      expect(renamed).toHaveLength(1);
      expect(() => documentedRows(renamed)).toThrow(
        `${id}-unlisted: the assembler cannot write this row`,
      );
    },
  );

  it("answers every problem code on some row, or lists it as no row's", () => {
    const { paths } = tableDocument();
    const answered = Object.values(paths).flatMap(({ get }) =>
      Object.entries(get.responses)
        .filter(([status]) => Number(status) >= 400)
        .flatMap(([, { description }]) => description.split(", ")),
    );
    const unanswered = Object.keys(answeredOnNoRow);

    expect(answered.filter((code) => unanswered.includes(code))).toStrictEqual(
      [],
    );
    expect(new Set([...answered, ...unanswered])).toStrictEqual(
      new Set(apiProblemCodes),
    );
  });
});
