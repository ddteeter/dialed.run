import { readFile } from "node:fs/promises";

import { withLocalBindings } from "./local-bindings";

/**
 * Puts the sample photo in local R2 under each of `keys`, as an upload
 * leaves a photo's file, for the specs whose rows name one. Like
 * `withLocalDb`, this runs in Node against the dev server's own local
 * state, never in the Worker.
 */
export async function putSamplePhotos(keys: readonly string[]): Promise<void> {
  const photo = await readFile("test/fixtures/sample-photo.bin");
  await withLocalBindings(async ({ MEDIA }) => {
    for (const key of keys) {
      await MEDIA.put(key, photo, {
        httpMetadata: { contentType: "image/jpeg" },
      });
    }
  });
}
