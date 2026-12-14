import { describe, expect, it } from "vitest";

import { primaryCoreDb } from "../../src/env";
import { accessGate } from "../../src/modules/account/access";
import { withoutComments } from "./source-text";

/**
 * A gate that places sign-ups nowhere is a test's (design 370 §A4).
 * `AccessGate.signUpPlacement` is required, so no gate is built without
 * saying where it places a sign-up; the app's says the request's scope;
 * and the value that places one nowhere is written, in `src/`, only in
 * the type that declares it. `test/**` and `acceptance/**` may use it.
 */
const SOURCES = import.meta.glob<string>(
  ["../../src/**/*.ts", "../../src/**/*.tsx"],
  { query: "?raw", import: "default", eager: true },
);

const OPT_OUT = "none-in-tests";

describe("placing a sign-up nowhere", () => {
  it("is written in src/ only where the type declares it", () => {
    const found = Object.entries(SOURCES).flatMap(([path, source]) => {
      const count = withoutComments(source).split(OPT_OUT).length - 1;
      return count === 0 ? [] : [[path.replace("../../", ""), count]];
    });
    expect(found).toStrictEqual([["src/modules/auth/placement/scope.ts", 1]]);
  });

  it("is never what the app's gate does: it places each sign-up from the request", () => {
    const gate = accessGate(primaryCoreDb(), () =>
      Promise.resolve({ ok: true }),
    );
    expect(gate.signUpPlacement).toBe("from-the-request");
  });
});
