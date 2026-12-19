import { describe, expect, it } from "vitest";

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

describe("the committed /v1 contract", () => {
  it("is the operation table's document", async () => {
    const document = openApiDocument(documentedRows(operationRows()));
    const written = `${JSON.stringify(document, undefined, 2)}\n`;

    await expect(written).toMatchFileSnapshot("../../openapi/v1.json");
  });

  it("answers nothing a later deploy's answer would be refused at", () => {
    const { components } = documentOf(documentedRows(operationRows()));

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
});
