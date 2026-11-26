import { describe, expect, it, vi } from "vitest";

import {
  accepted,
  attempt,
  type Classify,
  fieldOf,
  ok,
  refused,
  RefusedError,
} from "../../acceptance/dsl";

describe("a write's result", () => {
  it("carries the written value when accepted", () => {
    expect(accepted(5)).toStrictEqual({ ok: true, value: 5 });
  });

  it("names no field on a refusal that is about none", () => {
    expect(refused("conflict")).toStrictEqual({
      ok: false,
      reason: "conflict",
    });
  });

  it("names the field a refusal is about", () => {
    expect(refused("invalid", "name")).toStrictEqual({
      ok: false,
      reason: "invalid",
      field: "name",
    });
  });
});

describe("ok()", () => {
  it("unwraps an accepted write", () => {
    expect(ok(accepted("piece-1"))).toBe("piece-1");
  });

  it("fails the spec with the refusal it got", () => {
    const refusal = refused("not-found");
    const thrown = captured(() => ok(refusal));

    expect(thrown).toBeInstanceOf(RefusedError);
    expect(thrown).toMatchObject({
      name: "RefusedError",
      message: "refused: not-found",
      refusal,
    });
  });

  it("says which field was refused", () => {
    expect(captured(() => ok(refused("invalid", "name")))).toMatchObject({
      message: "refused: invalid at name",
    });
  });
});

describe("attempt()", () => {
  it("accepts what the write returns", async () => {
    const classify = vi.fn(() => refused("conflict"));

    expect(
      await attempt(() => Promise.resolve("run-1"), classify),
    ).toStrictEqual({ ok: true, value: "run-1" });
    expect(classify).not.toHaveBeenCalled();
  });

  it("answers the refusal the driver reads in what the write threw", async () => {
    const thrown = new Error("no such piece");
    const classify = vi.fn(() => refused("not-found"));

    expect(await attempt(() => Promise.reject(thrown), classify)).toStrictEqual(
      { ok: false, reason: "not-found" },
    );
    expect(classify).toHaveBeenCalledWith(thrown);
  });

  it("lets an error the driver does not recognise fail as itself", async () => {
    const thrown = new Error("the database is gone");

    await expect(
      attempt(
        () => Promise.reject(thrown),
        // A classifier that recognises nothing: a mock answers undefined.
        vi.fn<Classify>(),
      ),
    ).rejects.toBe(thrown);
  });
});

describe("fieldOf()", () => {
  it("is the last named segment of the first issue's path", () => {
    expect(fieldOf([{ path: ["garment", "name"] }, { path: ["brand"] }])).toBe(
      "name",
    );
  });

  it("skips an index to the name it indexes", () => {
    expect(fieldOf([{ path: ["itemIds", 0] }])).toBe("itemIds");
  });

  it("is no field when the path names none", () => {
    expect(fieldOf([{ path: [0, Symbol("key")] }])).toBeUndefined();
  });

  it("is no field when there is no issue", () => {
    expect(fieldOf([])).toBeUndefined();
  });
});

/**
What a call threw, so a test can assert its class and its fields at once.
*/
function captured(call: () => unknown): unknown {
  try {
    call();
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected the call to throw");
}
