import { describe, expect, it } from "vitest";

import {
  addStatement,
  NO_QUERIES,
  rowsReadOf,
} from "../../src/lib/sql/query-tally";

describe("rowsReadOf", () => {
  it("reads meta.rows_read", () => {
    expect(rowsReadOf({ meta: { rows_read: 7 } })).toBe(7);
  });

  it("reads a result without it as zero", () => {
    expect(rowsReadOf({ meta: {} })).toBe(0);
  });
});

describe("addStatement", () => {
  it("adds one statement and its rows", () => {
    const once = addStatement(NO_QUERIES, 3, true);
    expect(addStatement(once, 4, true)).toEqual({
      statements: 2,
      roundTrips: 2,
      rowsRead: 7,
    });
  });

  it("adds a round trip only for a statement that opens one", () => {
    const opened = addStatement(NO_QUERIES, 1, true);
    expect(addStatement(opened, 1, false)).toEqual({
      statements: 2,
      roundTrips: 1,
      rowsRead: 2,
    });
  });

  it("starts from nothing", () => {
    expect(NO_QUERIES).toEqual({ statements: 0, roundTrips: 0, rowsRead: 0 });
  });
});
