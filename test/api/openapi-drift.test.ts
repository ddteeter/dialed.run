import { describe, expect, it } from "vitest";

import { operationRows } from "../../src/modules/api/operations";
import { openApiDocument } from "../../src/modules/api/openapi";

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

describe("the committed /v1 contract", () => {
  it("is the operation table's document", async () => {
    const written = `${JSON.stringify(openApiDocument(operationRows()), undefined, 2)}\n`;

    await expect(written).toMatchFileSnapshot("../../openapi/v1.json");
  });

  it("answers nothing a later deploy's answer would be refused at", () => {
    const { components } = documentOf(operationRows());

    expect(closedPlaces(components.schemas)).toStrictEqual([]);
  });
});
