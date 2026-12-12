import type { z } from "zod";

/**
 * The most an error carries across a server function's response: its
 * sentence, a field's path and each key on it, and the issues of one
 * form. Each is several times what this app writes, and what a caller
 * sends past one is refused while the payload is read.
 */
export const WIRE_MESSAGE_MAX = 2000;
export const WIRE_PATH_DEPTH_MAX = 32;
export const WIRE_PATH_KEY_MAX = 200;
export const WIRE_ISSUES_MAX = 1000;

/**
 * A serialization adapter for an `Error` that must keep more than its
 * message across a server function's response, as
 * `createSerializationAdapter` takes one (`src/start.ts` registers them).
 *
 * TanStack Start serializes a thrown `Error` with its `message` alone
 * (router-core's `ShallowErrorPlugin`). An `Error` whose own properties
 * parse through `schema` goes instead as exactly what the schema reads,
 * every other property stripped, and comes back as an `Error` carrying
 * it. Anything else is not matched, and keeps the framework's treatment.
 *
 * **What arrives is parsed too** (SA-L13, design 230). The server reads a
 * caller's payload with these adapters before the function's validator
 * runs, so the value is whatever the caller sent. It goes through
 * `schema`, and the `Error` is built from the parsed copy alone: only the
 * schema's keys, `message` a string. A value that is not one of these
 * errors throws while the payload is read.
 *
 * The auth signals (`lib/auth-signal`, design 133) and field refusals
 * (`lib/field-refusal`, design 171) are the two uses. The key is the wire
 * name: a tab from the last deploy reads this one's answers by it.
 */
export function wireErrorAdapter<Wire extends { message: string }>(
  key: string,
  schema: z.ZodType<Wire>,
) {
  return {
    key,
    test: (value: unknown): value is Error & Wire =>
      value instanceof Error && schema.safeParse(value).success,
    toSerializable: (error: Error & Wire): Wire => schema.parse(error),
    fromSerializable: (wire: Wire): Error & Wire => {
      const parsed = schema.parse(wire);
      return Object.assign(new Error(parsed.message), parsed);
    },
  };
}
