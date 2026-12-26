import { productLinkSchema } from "../../../lib/contracts";

/**
 * A paste of product links, read line by line (Design 390.4, design 319).
 *
 * Pure and isomorphic: the paste box counts its button ("Read 5 links")
 * with it as the runner types, and the server reads the same paste with it
 * again, so the two cannot count differently.
 */

/**
The most links one paste reads: 390.4's "up to 50" (owner, 2026-12-01).
*/
export const PASTE_LINK_CAP = 50;

/**
 * The most drafts a runner holds open at once (owner, 2026-12-01): the
 * server's room for a paste, and the page's "You have 100 drafts".
 */
export const OPEN_DRAFTS_CAP = 100;

export interface PastedLines {
  /**
  The links to read, in the order pasted, normalized as a saved link is.
  */
  readonly links: readonly string[];
  /**
  Lines that are not a link, as typed: "We couldn't use these lines. Each one needs a full link, starting with https://."
  */
  readonly notLinks: readonly string[];
  /**
  Links past the cap, as typed, left in the box for the next paste.
  */
  readonly overCap: readonly string[];
}

/**
 * The paste, read: each line trimmed, a blank line skipped, a line parsed
 * as a product link (`productLinkSchema`, so it is normalized exactly as
 * F would save it), and a repeat of a link already read skipped, whatever
 * tracking parameters told the two apart.
 */
export function linesOf(text: string): PastedLines {
  const links: string[] = [];
  const notLinks: string[] = [];
  const overCap: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (line === "") continue;
    const link = productLinkSchema.safeParse(line).data;
    if (link === undefined) {
      notLinks.push(line);
      continue;
    }
    if (seen.has(link)) continue;
    seen.add(link);
    if (links.length < PASTE_LINK_CAP) links.push(link);
    else overCap.push(line);
  }
  return { links, notLinks, overCap };
}
