/**
 * A built email's message as its row carries it: the kind and the payload,
 * written out. A debt's own is a `BuiltEmailMessage`, which a strict
 * comparison tells apart from the object a test writes.
 */
export function written<
  M extends { readonly kind: string; readonly payload: unknown },
>(
  message: M | undefined,
): { kind: M["kind"]; payload: M["payload"] } | undefined {
  return message === undefined
    ? undefined
    : { kind: message.kind, payload: message.payload };
}
