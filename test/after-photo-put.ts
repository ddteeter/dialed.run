import { vi } from "vitest";

import { env } from "../src/env";

/**
 * R2's put, which lets `after` land once the `count`th object is stored:
 * what else the runner does while an upload is between its files and its
 * row (#2161).
 */
export function afterPhotoPut(count: number, after: () => Promise<unknown>) {
  const put = env.MEDIA.put.bind(env.MEDIA);
  const seen = { puts: 0 };
  return vi.spyOn(env.MEDIA, "put").mockImplementation(async (...args) => {
    const stored = await put(...args);
    seen.puts += 1;
    if (seen.puts === count) await after();
    return stored;
  });
}
