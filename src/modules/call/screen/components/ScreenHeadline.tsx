import type { JSX, ReactNode } from "react";

/**
 * Screen B2's one `h1` (Accessibility Contract 04), in every state: the
 * verb over the kit, or below the threshold the count toward the first
 * Call. Each state draws it its own way, so the caller gives the classes.
 *
 * It is written here and nowhere else in the screen, so a route that
 * renders the screen carries one heading source, whichever state it
 * draws (`test/architecture/one-h1-per-route.test.ts` counts each `<h1>`
 * written in the files a route renders, so two states each writing one
 * would read as two headings).
 */
export function ScreenHeadline({
  className,
  children,
}: Readonly<{ className: string; children: ReactNode }>): JSX.Element {
  return <h1 className={className}>{children}</h1>;
}
