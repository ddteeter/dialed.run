import { describe, expect, it } from "vitest";

import { counted } from "../../src/lib/counted";

describe("counted", () => {
  it("says one in the singular and every other count in the plural", () => {
    expect(counted(1, "piece", "pieces")).toBe("1 piece");
    expect(counted(0, "report", "reports")).toBe("0 reports");
    expect(counted(14, "run", "runs")).toBe("14 runs");
  });

  it("takes the plural it is given, not the singular plus s", () => {
    expect(counted(2, "match", "matches")).toBe("2 matches");
    expect(counted(1, "Following", "Following")).toBe("1 Following");
  });
});
