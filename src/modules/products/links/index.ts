/**
 * A product's links (design 364 §1–2): the brand's own domains, the links
 * a product is known by, and the two it reads and shows.
 */
export { countLinkOpen, isCountedOpen, type LinkOpen } from "./clicks";
export { isBrandDomain } from "./roles";
export {
  addProductLink,
  brandOfDomain,
  brandDomainsOf,
  dropProductLink,
  isReadsPick,
  pinLinkWhere,
  recordLinkRead,
  type ProductRef,
} from "./store";
