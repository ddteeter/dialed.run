/**
 * A product's links (design 364 §1–2): the brand's own domains, the links
 * a product is known by, and the two it reads and shows.
 */
export {
  isBrandDomain,
  linkRoles,
  type KnownLink,
  type LinkRoles,
} from "./roles";
export { urlKey } from "./url-key";
export {
  addProductLink,
  brandOfDomain,
  brandDomainsOf,
  dropProductLink,
  isReadsPick,
  linkRolesOf,
  MAX_LINKS_PER_PRODUCT,
  pinLinkWhere,
  recordLinkRead,
  type ProductLinkRow,
  type ProductRef,
} from "./store";
