/**
 * What a write answers on every surface (#1039 §The DSL): the value, or a
 * refusal a spec can assert the same way whether the surface said it with
 * a 422, a form error or an alert.
 */
export type RefusalReason = "invalid" | "forbidden" | "not-found" | "conflict";

export interface Refusal {
  readonly ok: false;
  readonly reason: RefusalReason;
  /**
  The input the refusal is about, by the DSL's own name for it.
  */
  readonly field?: string;
}

export interface Accepted<T> {
  readonly ok: true;
  readonly value: T;
}

export type Result<T> = Accepted<T> | Refusal;

export function accepted<T>(value: T): Accepted<T> {
  return { ok: true, value };
}

export function refused(reason: RefusalReason, field?: string): Refusal {
  return field === undefined
    ? { ok: false, reason }
    : { ok: false, reason, field };
}

/**
A refusal where a spec expected the write to go through.
*/
export class RefusedError extends Error {
  readonly refusal: Refusal;

  constructor(refusal: Refusal) {
    super(
      refusal.field === undefined
        ? `refused: ${refusal.reason}`
        : `refused: ${refusal.reason} at ${refusal.field}`,
    );
    this.name = "RefusedError";
    this.refusal = refusal;
  }
}

/**
The written value, or the spec fails with the refusal it got instead.
*/
export function ok<T>(result: Result<T>): T {
  if (result.ok) return result.value;
  throw new RefusedError(result);
}

/**
 * A driver's reading of what its surface threw: the refusal it means, or
 * `undefined` for an error that is not a refusal at all, which then fails
 * the spec as itself.
 */
export type Classify = (error: unknown) => Refusal | undefined;

/**
The refusal mapping every driver shares: run the write, and turn what it threw into a refusal only when the driver recognises it.
*/
export async function attempt<T>(
  write: () => Promise<T>,
  classify: Classify,
): Promise<Result<T>> {
  try {
    return accepted(await write());
  } catch (error: unknown) {
    const refusal = classify(error);
    if (refusal === undefined) throw error;
    return refusal;
  }
}

/**
 * The field a validation refusal is about: the last named segment of the
 * first issue's path, so `garment.name` and `name` both read `name` and
 * an index (`itemIds.0`) is never a field.
 */
export function fieldOf(
  issues: readonly { readonly path: readonly PropertyKey[] }[],
): string | undefined {
  return issues[0]?.path.findLast(
    (segment): segment is string => typeof segment === "string",
  );
}
