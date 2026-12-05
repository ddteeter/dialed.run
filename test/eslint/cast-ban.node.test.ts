/**
 * The cast ban (#1527), fed probes: `src/` refuses every type assertion,
 * `only-throw-error` lets TanStack Router's `Redirect` through by name, and
 * everything refuses `as unknown as`. All three land at zero hits, and a
 * rule that read nothing would also report zero, so a clean `npm run lint`
 * proves nothing about them. Each probe is linted at the path of a real
 * file, so it is typed in the real program and picks up that file's
 * config blocks.
 *
 * In the `node` project because ESLint reads the config from disk.
 */
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const RULES = new Set([
  "@typescript-eslint/consistent-type-assertions",
  "@typescript-eslint/only-throw-error",
  "no-restricted-syntax",
]);

const eslint = new ESLint({ ruleFilter: ({ ruleId }) => RULES.has(ruleId) });

/**
Real files: one shipped, one a test, so each gets its own blocks.
*/
const IN = {
  src: "src/modules/runs/not-found.ts",
  test: "test/runs/not-found.test.ts",
} as const;

async function rulesIn(
  where: keyof typeof IN,
  body: string,
): Promise<string[]> {
  const [result] = await eslint.lintText(body, { filePath: IN[where] });
  return (result?.messages ?? []).map((message) => message.ruleId ?? "");
}

/**
 * The first lint builds the typed program for the whole repo, so it runs
 * once here under a deadline of its own, as the other rule tests' do.
 */
const COLD_PROGRAM_MS = 120_000;

beforeAll(async () => {
  await rulesIn("src", "export {};");
}, COLD_PROGRAM_MS);

describe("type assertions in shipped code", () => {
  it.each([
    ["an `as` to a wider type", `export const a = "a" as string;`],
    ["an angle-bracket assertion", `export const a = <string>"a";`],
    ["an assertion through unknown", `export const a = 1 as unknown;`],
  ])("refuses %s", async (_label, body) => {
    expect(await rulesIn("src", body)).toContain(
      "@typescript-eslint/consistent-type-assertions",
    );
  });

  it("allows `as const`, which asserts no type", async () => {
    expect(await rulesIn("src", `export const a = ["a"] as const;`)).toEqual(
      [],
    );
  });

  it("leaves a single assertion in a test alone", async () => {
    expect(await rulesIn("test", `export const a = "a" as string;`)).toEqual(
      [],
    );
  });
});

describe("throwing a redirect", () => {
  const head = `import { redirect } from "@tanstack/react-router";\n`;

  it("allows TanStack Router's Redirect as it is", async () => {
    expect(
      await rulesIn(
        "src",
        `${head}export function go(): never { throw redirect({ to: "/runs/new" }); }`,
      ),
    ).toEqual([]);
  });

  it("still refuses any other Response", async () => {
    expect(
      await rulesIn(
        "src",
        `export function go(): never { throw new Response("no"); }`,
      ),
    ).toEqual(["@typescript-eslint/only-throw-error"]);
  });
});

describe("`as unknown as`, everywhere", () => {
  it("refuses it in a test", async () => {
    expect(
      await rulesIn("test", `export const a = 1 as unknown as string;`),
    ).toEqual(["no-restricted-syntax"]);
  });

  it("leaves a single `as unknown` in a test alone", async () => {
    expect(await rulesIn("test", `export const a = 1 as unknown;`)).toEqual([]);
  });

  it("leaves a double assertion through another type alone", async () => {
    // The selector names `unknown`; `as any as` is `no-explicit-any`'s.
    expect(
      await rulesIn("test", `export const a = "a" as string as string;`),
    ).toEqual([]);
  });
});
