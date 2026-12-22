import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outbox, wardrobeItems } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import {
  entryPhotoIdOf,
  entryPhotoKeyFor,
  quarantineKeyFor,
} from "../../src/lib/entry-photo-key";
import {
  garmentOriginalKey,
  photoKeyFor,
} from "../../src/lib/garment-photo-key";
import { newUlid } from "../../src/lib/ids";
import { uploadItemPhoto } from "../../src/modules/closet/photos";
import { outboxHandlers } from "../../src/modules/dispatch/outbox-handlers";
import { uploadPhoto } from "../../src/modules/feed/entries/photos";
import { moderateGarmentPhoto } from "../../src/modules/feed/moderation/garment-moderation";
import { moderateContent } from "../../src/modules/feed/moderation/moderation";
import { drainOutbox } from "../../src/modules/ops/outbox/outbox";
import { UPLOAD_ENDS_WITHIN_S } from "../../src/modules/ops/outbox/storage-handlers";
import { afterPhotoPut } from "../after-photo-put";
import { tinyJpeg } from "../feed/photos-fixture";
import { withoutClassifierKey } from "../without-classifier-key";
import {
  makeEntry,
  makeItem,
  makeRun,
  makeUser,
  resetSafetyTables,
} from "./helpers";

/**
 * A clean-up leaves a file that looks as if it is still uploading, and its
 * debt with it (#2161, design 398). What becomes of that file: the daily
 * drain takes it, unless its upload finished.
 */

const JPEG = await tinyJpeg();

withoutClassifierKey();

function core() {
  return primaryCoreDb();
}

function quiet(): void {
  // No report is expected on any path here.
}

async function isStored(key: string): Promise<boolean> {
  return (await env.MEDIA.head(key)) !== null;
}

async function debts() {
  return core().select({ kind: outbox.kind }).from(outbox);
}

/**
The daily drain, once no upload from before could still be running.
*/
async function drainedLater(): Promise<void> {
  vi.setSystemTime(Date.now() + (UPLOAD_ENDS_WITHIN_S + 5) * 1000);
  const report = vi.fn();
  await drainOutbox(core(), [], {
    report,
    handlers: outboxHandlers(undefined),
  });
  expect(report).not.toHaveBeenCalled();
}

async function kit() {
  const userId = await makeUser();
  const runId = await makeRun({ userId });
  return { userId, entryId: await makeEntry({ userId, runId }) };
}

async function kitPhoto(userId: string, entryId: string): Promise<string> {
  return uploadPhoto({
    idempotencyKey: newUlid(),
    userId,
    entryId,
    contentType: "image/jpeg",
    bytes: new Uint8Array(JPEG).buffer,
  });
}

async function removedAtTheDesk(photoKey: string) {
  return moderateContent(
    core(),
    {
      actorId: await makeUser(),
      action: "remove",
      subjectType: "photo",
      subjectId: entryPhotoIdOf(photoKey),
      reason: "home",
    },
    quiet,
  );
}

describe("a file a removal leaves for the drain (#2161)", () => {
  beforeEach(resetSafetyTables);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("a second copy of a removed photo, whose upload died, goes", async () => {
    const { userId, entryId } = await kit();
    const removed = await kitPhoto(userId, entryId);
    // The same press sent twice: this one stored its file and stopped.
    const copy = entryPhotoKeyFor(userId, entryId, newUlid());
    await env.MEDIA.put(copy, JPEG);

    expect(await removedAtTheDesk(removed)).toBe("removed");

    expect(await isStored(removed)).toBe(false);
    expect(await isStored(copy)).toBe(true);
    expect(await debts()).toStrictEqual([{ kind: "entry_media_delete" }]);

    await drainedLater();

    expect(await isStored(copy)).toBe(false);
    expect(await debts()).toStrictEqual([]);
  });

  it.each(["remove", "quarantine"] as const)(
    "a photo with no key's row, put back from the backup, goes after a %s",
    async (action) => {
      const userId = await makeUser();
      const itemId = await makeItem({ userId });
      const photoKey = `${photoKeyFor(userId, itemId)}/${newUlid()}`;
      await core()
        .update(wardrobeItems)
        .set({ photoKey, visibility: "pass" })
        .where(eq(wardrobeItems.id, itemId));
      const file = garmentOriginalKey(photoKey);
      await env.MEDIA.put(file, JPEG);

      await moderateGarmentPhoto(
        core(),
        action === "remove"
          ? { actorId: "rev", itemId, action, reason: "home" }
          : { actorId: "rev", itemId, action, reason: "intimate" },
        quiet,
      );

      expect(await isStored(file)).toBe(true);
      expect(await debts()).toContainEqual({ kind: "photo_delete" });

      await drainedLater();

      expect(await isStored(file)).toBe(false);
      expect(await isStored(quarantineKeyFor(file))).toBe(
        action === "quarantine",
      );
    },
  );

  it("a kit photo whose upload finished in the meantime is kept", async () => {
    const { userId, entryId } = await kit();
    const removed = await kitPhoto(userId, entryId);
    afterPhotoPut(1, () => removedAtTheDesk(removed));
    const kept = await kitPhoto(userId, entryId);
    expect(await debts()).toStrictEqual([{ kind: "entry_media_delete" }]);

    await drainedLater();

    expect(await isStored(removed)).toBe(false);
    expect(await isStored(kept)).toBe(true);
    expect(await debts()).toStrictEqual([]);
  });

  it("a piece's photo whose upload finished in the meantime is kept", async () => {
    const userId = await makeUser();
    const itemId = await makeItem({ userId });
    const send = async () => {
      const { photoKey } = await uploadItemPhoto(
        core(),
        userId,
        itemId,
        JPEG,
        "image/jpeg",
        undefined,
        quiet,
        newUlid(),
      );
      return garmentOriginalKey(photoKey);
    };
    const removed = await send();
    afterPhotoPut(1, () =>
      moderateGarmentPhoto(
        core(),
        { actorId: "rev", itemId, action: "remove", reason: "home" },
        quiet,
      ),
    );
    const kept = await send();

    await drainedLater();

    expect(await isStored(removed)).toBe(false);
    expect(await isStored(kept)).toBe(true);
    expect(await debts()).toStrictEqual([]);
  });
});
