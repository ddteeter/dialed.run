import { idempotencyKeys } from "../src/db/schema-core";
import { primaryCoreDb } from "../src/env";
import { newUlid } from "../src/lib/ids";
import { nowSeconds } from "../src/lib/now";
import type { CreateKind } from "../src/modules/ops/create-keys";

/**
 * The key's row an upload writes beside what it stored (design 321), for a
 * photo a test puts there itself: without it, a file put a moment ago reads
 * as one still uploading (#2161).
 */
export async function storedByAPress(
  userId: string,
  kind: CreateKind,
  targetId: string,
): Promise<void> {
  await primaryCoreDb().insert(idempotencyKeys).values({
    userId,
    kind,
    idempotencyKey: newUlid(),
    targetId,
    createdAt: nowSeconds(),
  });
}
