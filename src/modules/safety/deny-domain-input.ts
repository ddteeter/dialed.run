/**
 * The Desk's Deny domain, as the server parses it (#1312): the form's own
 * schema, and one more refusal, a site that is itself a public suffix.
 *
 * **Server-only, and that is why it is not in `inputs.ts`.** The check
 * reads the Public Suffix List, which `tldts` carries whole. `inputs.ts`
 * and `lib/domain.ts` are both in the client bundle (`DeskDomains`,
 * `ProductLink`), so the list would ship to every browser for one Desk
 * form. The form shows the refusal all the same: a zod error thrown by
 * the server function lands on the Domain field (`useFormSubmit`).
 * `scripts/check-bundle.ts` fails a chunk that carries the list.
 *
 * The list is the package's, and Dependabot is its update path.
 */
import { getPublicSuffix } from "tldts";

import { isSiteName, typedSite } from "../../lib/domain";
import { denyDomainInput } from "./inputs";

/**
 * Whether a site is a public suffix: an ending under which anyone may
 * register a site, from the ICANN section (`co.uk`) or the private one
 * (`github.io`). A denied row is a registrable host (`docs/contracts.md`),
 * and the denylist's suffix match would deny every site under a suffix.
 */
export function isPublicSuffix(site: string): boolean {
  return getPublicSuffix(site, { allowPrivateDomains: true }) === site;
}

/**
 * The owner's sentence (2026-11-30), naming the site the confirm named.
 */
export function publicSuffixRefusal(site: string): string {
  return `${site} is an ending many sites share. Enter the site's own domain.`;
}

/**
 * Zod runs this after the field's own refusals too, so it holds to a site
 * the form already accepts: what names no site gets the form's one error.
 */
export const denyDomainServerInput = denyDomainInput.superRefine(
  (value, context) => {
    const site = typedSite(value.domain);
    if (isSiteName(site) && isPublicSuffix(site)) {
      context.addIssue({
        code: "custom",
        path: ["domain"],
        message: publicSuffixRefusal(site),
      });
    }
  },
);
