import { describe, expect, it } from "vitest";

import { signedInAs } from "../../src/modules/auth/signed-in-as";

describe("signedInAs", () => {
  it("names the runner by handle once they have one", () => {
    expect(signedInAs("maya_runs")).toBe("Logged in as @maya_runs");
  });

  it("says only Logged in before the runner has a handle", () => {
    expect(signedInAs(undefined)).toBe("Logged in");
  });
});
