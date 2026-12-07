import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { downloadOnce } from "../../scripts/download-once";

/**
 * A fetch that answers `response`, in place of the global one.
 */
function answering(response: Response) {
  const fetched = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

/**
 * `scripts/download-once.ts`: the data scripts (cities, card fonts) fetch
 * their sources once, so a run that failed partway starts again without
 * fetching them again, and never takes a half-written file for a whole one.
 */
describe("downloadOnce", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "download-once-"));
  const url = "https://example.test/source.txt";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("writes what the fetch answered, and leaves no part file", async () => {
    const to = path.join(folder, "fresh.txt");
    const fetched = answering(new Response("the bytes"));
    await downloadOnce(url, to, 1000);
    expect(readFileSync(to, "utf8")).toBe("the bytes");
    expect(existsSync(`${to}.part`)).toBe(false);
    expect(fetched.mock.lastCall?.[0]).toBe(url);
    expect(fetched.mock.lastCall?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("fetches nothing when an earlier run already wrote the file", async () => {
    const to = path.join(folder, "kept.txt");
    writeFileSync(to, "from before");
    const fetched = answering(new Response("newer"));
    await downloadOnce(url, to, 1000);
    expect(fetched).not.toHaveBeenCalled();
    expect(readFileSync(to, "utf8")).toBe("from before");
  });

  it("throws on a refused fetch, naming the address, and writes nothing", async () => {
    const to = path.join(folder, "refused.txt");
    answering(new Response("gone", { status: 404 }));
    await expect(downloadOnce(url, to, 1000)).rejects.toThrow(`${url}: 404`);
    expect(existsSync(to)).toBe(false);
    expect(existsSync(`${to}.part`)).toBe(false);
  });

  it("still throws when the path cannot be opened for another reason", async () => {
    const file = path.join(folder, "a-file.txt");
    writeFileSync(file, "");
    const fetched = answering(new Response("unused"));
    await expect(
      downloadOnce(url, path.join(file, "under-it"), 1000),
    ).rejects.toThrow(/ENOTDIR/u);
    expect(fetched).not.toHaveBeenCalled();
  });
});
