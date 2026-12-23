/**
 * The one reader of T1, `design/Theme.dc.html`'s table of colour pairs
 * (DES-04, #1944; design 381).
 *
 * T1 is the truth for every colour role, and three things read it: the
 * contrast test (`test/ui/contrast.dom.test.tsx`), the e2e conformance
 * helper (`e2e/support/conformance.ts`) and the iOS design generator. A
 * second pattern for the same rows would be a second answer to what T1
 * says, so `test/scripts/t1.node.test.ts` fails one.
 *
 * It takes the page's text rather than reading it, so each caller keeps its
 * own way to the file.
 */

/**
One role, named as the CSS variable, and its value in each column.
*/
export interface T1Row {
  readonly role: string;
  readonly light: string;
  readonly dark: string;
}

/**
 * One row: `['Muted', '--muted', '#6E6E64', '#8B8B93', 'note'],`.
 */
const ROW =
  /\[\s*'[^']*',\s*'(?<role>--\w[\w-]*)',\s*'(?<light>#[\dA-Fa-f]{6})',\s*'(?<dark>#[\dA-Fa-f]{6})'/gu;

/**
 * Every row of the table, in its order, the colours in lower case as a
 * browser and the app's own stylesheet write them.
 *
 * `Array.from` with a mapping function, not a spread then `.map`:
 * `unicorn/prefer-iterator-to-array` answers the spread with
 * `Iterator#toArray()`, which this project's TS lib does not have.
 */
export function parseT1(html: string): readonly T1Row[] {
  return Array.from(html.matchAll(ROW), (match) => ({
    role: match.groups?.role ?? "",
    light: (match.groups?.light ?? "").toLowerCase(),
    dark: (match.groups?.dark ?? "").toLowerCase(),
  }));
}
