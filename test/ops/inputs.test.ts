import { describe, expect, it } from "vitest";

import {
  gaveUpDropInput,
  gaveUpRetryInput,
} from "../../src/modules/ops/inputs";

/**
 * What the Desk's Retry and Drop accept from the browser (R-119): a row id
 * and the tries the row showed, and for Retry which of the job's retries.
 */
describe("gaveUpRetryInput", () => {
  it.each(["again", "extract"])("accepts the %s retry", (step) => {
    expect(gaveUpRetryInput.parse({ id: "g1", step, tries: 3 })).toStrictEqual({
      id: "g1",
      step,
      tries: 3,
    });
  });

  it.each([
    ["no step", { id: "g1", tries: 3 }],
    ["an unknown step", { id: "g1", step: "refetch", tries: 3 }],
    ["an empty step", { id: "g1", step: "", tries: 3 }],
    ["no id", { step: "again", tries: 3 }],
    ["an empty id", { id: "", step: "again", tries: 3 }],
    ["no tries", { id: "g1", step: "again" }],
    ["tries that are not a count", { id: "g1", step: "again", tries: 1.5 }],
  ])("refuses %s", (_, input) => {
    expect(gaveUpRetryInput.safeParse(input).success).toBe(false);
  });
});

describe("gaveUpDropInput", () => {
  it("accepts a row id and the tries the row showed", () => {
    expect(gaveUpDropInput.parse({ id: "g1", tries: 3 })).toStrictEqual({
      id: "g1",
      tries: 3,
    });
  });

  it.each([
    ["no id", { tries: 3 }],
    ["an empty id", { id: "", tries: 3 }],
    ["no tries", { id: "g1" }],
    ["tries that are not a count", { id: "g1", tries: -1 }],
  ])("refuses %s", (_, input) => {
    expect(gaveUpDropInput.safeParse(input).success).toBe(false);
  });
});
