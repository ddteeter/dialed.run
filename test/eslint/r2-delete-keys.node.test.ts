/**
 * `dialed/r2-delete-keys` (#1525), fed probes. The rule lands at zero hits
 * over `src`, and a rule that read nothing would also report zero, so a
 * clean `npm run lint` proves nothing about it. Each probe is linted at
 * the path of a real file, so it is typed in the real program, the
 * bindings' `R2Bucket` included; only this rule's messages are kept.
 *
 * In the `node` project because ESLint reads the config from disk.
 */
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

import { DELETE_KEYS_HOME } from "../../eslint/r2-delete-keys";

const eslint = new ESLint({
  ruleFilter: ({ ruleId }) => ruleId === "dialed/r2-delete-keys",
});

/**
A real file, three folders down, so the probes' imports resolve.
*/
const AT = "src/modules/feed/following/follows.ts";

const HEAD = `
import { env } from "../../../env";
declare const bucket: R2Bucket;
declare const keys: string[];
declare const key: string;
`;

const HEAD_LINES = HEAD.split("\n").length - 1;

interface Hit {
  readonly id: string;
  /**
  The line in the probe's body, from 1.
  */
  readonly line: number;
}

async function hitsIn(body: string, filePath = AT): Promise<Hit[]> {
  const [result] = await eslint.lintText(`${HEAD}${body}`, { filePath });
  return (result?.messages ?? []).map((message) => ({
    id: message.messageId ?? "none",
    line: message.line - HEAD_LINES,
  }));
}

/**
 * The first lint builds the typed program for the whole repo, which took
 * 20s on CI's runner (and the harness's deadline is 20s), so it runs once
 * here, under a deadline of its own. Every probe after it reuses it.
 */
const COLD_PROGRAM_MS = 120_000;

beforeAll(async () => {
  await hitsIn("export {};");
}, COLD_PROGRAM_MS);

describe("a delete of several R2 keys", () => {
  it("fails a list, on the line of the call", async () => {
    expect(await hitsIn(`await bucket.delete(["a", "b"]);`)).toStrictEqual([
      { id: "useDeleteKeys", line: 1 },
    ]);
  });

  it("fails a list held in a variable, and on a binding", async () => {
    const body = `
await bucket.delete(keys);
await env.MEDIA.delete(keys);`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "useDeleteKeys", line: 2 },
      { id: "useDeleteKeys", line: 3 },
    ]);
  });

  it("fails a bucket typed as only its delete, as deleteKeys' callers pass one", async () => {
    const body = `
export async function clear(media: Pick<R2Bucket, "delete">): Promise<void> {
  await media.delete(keys);
}`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "useDeleteKeys", line: 3 },
    ]);
  });

  it("fails a key that may be a list", async () => {
    const body = `
declare const either: string | string[];
await bucket.delete(either);`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "useDeleteKeys", line: 3 },
    ]);
  });
});

describe("what it leaves alone", () => {
  it("passes a single key, literal or held", async () => {
    const body = `
await bucket.delete("a");
await bucket.delete(key);
await env.MEDIA.delete(\`photos/\${key}\`);`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes another type's delete given a list", async () => {
    const body = `
const seen = new Set<string[]>();
seen.delete(keys);
const byKeys = new Map<string[], number>();
byKeys.delete(keys);`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes deleteKeys' own home, whose delete is the chunked one", async () => {
    const body = `await bucket.delete(keys);`;
    expect(await hitsIn(body, DELETE_KEYS_HOME)).toStrictEqual([]);
    expect(await hitsIn(body)).toStrictEqual([
      { id: "useDeleteKeys", line: 1 },
    ]);
  });
});
