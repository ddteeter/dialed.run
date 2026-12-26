/**
 * The Desk's Deny domain refuses a public suffix (#1312): a site that is
 * itself an ending under which anyone may register one, from the ICANN
 * section (`co.uk`) or the private one (`github.io`). A denied row is a
 * registrable host (`docs/contracts.md`), and the denylist's suffix match
 * would deny every site under a suffix.
 *
 * **Server-only, and not in `rules/index.ts`.** The check reads the
 * Public Suffix List, which `tldts` carries whole, and `safety/inputs.ts`
 * and `lib/domain.ts` are both in the client bundle (`DeskDomains`,
 * `ProductLink`): the list would ship to every browser for one Desk form.
 * `denyDomain` asks it, and the refusal still lands on the Domain field,
 * as a field refusal (`lib/field-refusal`). `scripts/check-bundle.ts`
 * fails a chunk that carries the list.
 *
 * The list is the package's, and Dependabot is its update path.
 */
import { getPublicSuffix } from "tldts";

import {
  FIELD_REFUSAL_CODE,
  type FieldRefusalOnTheWire,
} from "../../../lib/field-refusal";

export function isPublicSuffix(site: string): boolean {
  return getPublicSuffix(site, { allowPrivateDomains: true }) === site;
}

/**
The owner's sentence (2026-11-30), naming the site the confirm named.
*/
export function publicSuffixRefusal(site: string): string {
  return `${site} is an ending many sites share. Enter the site's own domain.`;
}

/**
 * The refusal, on the form's Domain field. A field refusal, so it crosses
 * the server function's response whole; a bare `Error` would read as
 * "We had a problem on our end".
 */
export class PublicSuffixError extends Error {
  readonly code = FIELD_REFUSAL_CODE;
  readonly issues: FieldRefusalOnTheWire["issues"];

  constructor(site: string) {
    super(publicSuffixRefusal(site));
    this.issues = [{ path: ["domain"], message: publicSuffixRefusal(site) }];
  }
}
