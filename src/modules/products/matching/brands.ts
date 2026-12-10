import { eq } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import { brands } from "../../../db/schema-core";
import { normalizeIdentity } from "../../../lib/normalize";

/**
 * The brand a name is, by its identity, **without creating it**: for a
 * lookup that runs on what someone is typing, or on what a shop's page
 * says, neither of which should add to the shared vocabulary.
 */
export async function brandNamed(
  db: Pick<PrimaryCoreDb, "select">,
  name: string,
): Promise<Readonly<{ id: string; name: string }> | undefined> {
  const normalized = normalizeIdentity(name);
  // fallow-ignore-next-line code-duplication -- a brand by its identity; it rhymes with onboarding's aggregate-prefs read only in query shape
  if (normalized === "") return undefined;
  const [brand] = await db
    .select({ id: brands.id, name: brands.name })
    .from(brands)
    .where(eq(brands.normalized, normalized))
    .limit(1);
  return brand;
}
