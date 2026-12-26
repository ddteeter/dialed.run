import { describe, expect, it } from "vitest";

import { reworded, rewordedRows } from "../../e2e/support/reworded";

describe("a board's words with the owner's in place of the ones they changed", () => {
  it("swaps the sentence, and leaves every other cell as the board has it", () => {
    expect(
      reworded(
        ["404", "THIS PAGE DOESN’T EXIST. IT IS PRIVATE.", "IT’S FINE"],
        [["It is private.", "Its runner made it private."]],
      ),
    ).toEqual([
      "404",
      "THIS PAGE DOESN'T EXIST. ITS RUNNER MADE IT PRIVATE.",
      "IT’S FINE",
    ]);
  });

  it("finds a sentence whichever quote either side is written with", () => {
    expect(
      reworded(["DON’T GO", "DON'T GO"], [["Don't go", "Don’t stay"]]),
    ).toEqual(["DON'T STAY", "DON'T STAY"]);
  });

  it("keeps the rows, and makes every change it is given", () => {
    expect(
      rewordedRows(
        [["OLD LEAD"], ["OLD LINE", "DONE"]],
        [
          ["Old lead", "New lead"],
          ["Old line", "New line"],
        ],
      ),
    ).toEqual([["NEW LEAD"], ["NEW LINE", "DONE"]]);
  });

  it("refuses a sentence the board no longer draws", () => {
    expect(() => reworded(["REDRAWN"], [["Old lead", "New lead"]])).toThrow(
      'the board no longer says "Old lead"',
    );
  });
});
