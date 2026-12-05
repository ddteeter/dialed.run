/**
 * Vite env flags. `vite/client` types the rest via tsconfig `types`.
 */
interface ImportMetaEnv {
  /** "off" hides in-app devtools — set by playwright.config.ts so e2e demo
   *  recordings don't capture the floating devtools button. */
  readonly VITE_DEVTOOLS?: string;
  /** "1" counts each request's D1 queries into a response header (design
   *  182) — set by playwright.config.ts for the e2e dev server only. */
  readonly VITE_D1_QUERY_TALLY?: string;
  /** The commit a deploy's build was made from, set by CI's bundle job:
   *  Sentry's `release`, the one the source maps are uploaded under (#1244). */
  readonly VITE_SENTRY_RELEASE?: string;
}

/**
 * Wrangler and Vite's built-in "Data" module rule loads a `*.bin` import as
 * raw bytes, and tsc has no declaration for that by default. The OG card's
 * fonts are `.woff.bin` for this reason: under the Cloudflare vite plugin a
 * `.woff` import becomes a URL string, and satori needs the bytes. The
 * tests' photo fixtures load the same way. One declaration for both, since
 * the one tsconfig compiles `src/` and `test/` together (#1526).
 */
declare module "*.bin" {
  const bytes: ArrayBuffer;
  export default bytes;
}
