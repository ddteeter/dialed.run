/**
 * A product's links (design 364 §1–2): the brand's own domains, the links
 * a product is known by, and the two it reads and shows.
 */
export { isCountedOpen, linkOpenPoint, type LinkOpen } from "./clicks";
export { keptProduct } from "./kept";
export { rollupLinkOpens } from "./opens-rollup";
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
export { urlKey } from "./url-key";
