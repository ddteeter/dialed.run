/**
 * The tags and attributes a text holds, as `readXml` counts them (#918): a
 * start or empty tag, and an attribute, each one. The declaration and
 * close tags count for nothing.
 */
export function nodesIn(text: string): number {
  const body = text.replaceAll(/<\?[^?]*\?>/gu, "");
  const tags = body.match(/<[^/?!]/gu) ?? [];
  const attributes = body.match(/\s[\w:-]+="/gu) ?? [];
  return tags.length + attributes.length;
}
