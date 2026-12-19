import { describe, expect, it } from "vitest";

import { isInstrumented, repoPath, withoutComments } from "./source-text";

/**
 * Rules 03 and 06 of `design/Accessibility Contract.dc.html`, asked of the
 * markup rather than of the stylesheet.
 *
 * `test/ui/a11y-css.dom.test.tsx` pins what `target` and the focus ring
 * *mean*. Neither that file nor any component test can say **every**
 * tappable thing carries one — happy-dom applies no stylesheet, so a
 * rendered element cannot be measured, and a component test only ever sees
 * the components somebody remembered to write a test for. "Every" is a
 * question about the source, so it is asked of the source.
 *
 * This is the same instrument `routes-stamp-hydration` uses and for the
 * same reason: what is being checked is a property of the whole set, and
 * the set is files.
 */

const sources: Record<string, string> = import.meta.glob(
  [
    "../../src/ui/**/*.tsx",
    "../../src/modules/**/*.tsx",
    "../../src/routes/**/*.tsx",
  ],
  { query: "?raw", import: "default", eager: true },
);

/**
 * Everywhere a tappable thing can be written: `src/ui/`, every module's
 * `components/`, and `src/routes/`.
 *
 * Routes are in scope by the owner's word rather than by the packet's,
 * which put them out of it beyond adding a heading — four of them held an
 * interactive element, two needing padding and two taking the inline
 * exception. R-83 asked and is closed. Two module files predate the
 * `components/` convention and are screens all the same.
 */
function isOwned(path: string): boolean {
  return (
    path.startsWith("src/ui/") ||
    path.startsWith("src/routes/") ||
    path.includes("/components/") ||
    path.endsWith("auth/components/auth-page.tsx") ||
    path.endsWith("auth/components/google-button.tsx")
  );
}

/**
 * Every interactive element's opening tag, with its attributes.
 *
 * Comments are blanked first: three of these files discuss `<a href>` and
 * `<button aria-pressed>` in prose, and a scan of raw source finds the
 * paragraph rather than the element — the same trap `source-text.ts` was
 * extracted to avoid.
 */
const INTERACTIVE = /<(?<tag>button|a|Link|summary|label)(?=[\s/>])/gu;

interface Element {
  readonly path: string;
  readonly tag: string;
  readonly attributes: string;
  readonly body: string;
}

/**
 * The class lists a file names, keyed by what a site writes to read one.
 *
 * Six controls reached their class list through a constant rather than
 * writing it at the site, and every one of them has a reason the file
 * states: `TabBar`'s two label constants exist because the tab and the
 * launcher must wear the same treatment, `VERDICT_CHOSEN`/`VERDICT_RESTING`
 * and `CHIP_ON`/`CHIP_OFF` because a chosen chip and a resting one are one
 * control in two states. A scan that could not see through them would
 * force six good constants to be inlined to satisfy a test, which is the
 * rule bending the code rather than the other way round.
 *
 * Three spellings, since design 373 builds a module's values on call:
 *
 * - `const NAME = "…"`, read as `NAME`;
 * - a local of the component, `const rowClass = "…"`, read as `rowClass`.
 *   Only a name ending in `Class` or `Classes`, the names the Tailwind
 *   lint reads, so a label that happens to say "target" is not a class
 *   list;
 * - `function name() { return "…"; }`, and the same with the
 *   `const classes = "…"; return classes;` pair a class string keeps for
 *   that lint, read as `name()`.
 *
 * One level only, and no imports followed: a class list that needs two
 * hops to read is a class list nobody can review. A template counts by
 * its literal text: `` `target ${inkPill()} no-underline` `` writes its
 * `target` at the site, which is what the shared pill constants ask of
 * every site that wears them (`src/ui/form.tsx`). **A name the file gives
 * two different texts is not read at all**: two components may each have
 * a local `rowClass`, and the scan cannot tell whose a site means.
 */
const TEXT = String.raw`\s*\(?\s*(?<quote>["\x60])(?<value>(?:(?!\k<quote>)[^])*)\k<quote>`;
const NAMED = [
  new RegExp(
    String.raw`const (?<name>[A-Z]\w*|\w*Class(?:es)?)(?:: [^=]+)? =${TEXT}`,
    "gu",
  ),
  new RegExp(
    String.raw`function (?<name>\w+)(?<call>\(\))(?:: [^{]+)? \{\s*(?:const classes(?:: [^=]+)? =|return)${TEXT}`,
    "gu",
  ),
];

function constantsIn(code: string): Map<string, string> {
  const found = new Map<string, string>();
  const twice = new Set<string>();
  for (const pattern of NAMED) {
    for (const match of code.matchAll(pattern)) {
      const { name = "", call = "", value = "" } = match.groups ?? {};
      const key = name + call;
      if ((found.get(key) ?? value) !== value) twice.add(key);
      found.set(key, value);
    }
  }
  for (const key of twice) found.delete(key);
  return found;
}

/**
 * The attribute text with every class list it names spliced in, so one
 * question can be asked of each spelling.
 */
function resolved(attributes: string, constants: Map<string, string>): string {
  let text = attributes;
  for (const [written] of attributes.matchAll(/\b[A-Za-z_]\w*(?:\(\))?/gu)) {
    const value = constants.get(written);
    if (value !== undefined) text += ` ${value}`;
  }
  return text;
}

/**
 * The index of the `>` that closes the opening tag starting at `from` —
 * scanning past braces and quoted strings, since an attribute value can
 * hold either (`className={a ? "x" : "y"}`).
 */
const QUOTES = new Set(['"', "'", "`"]);

/**
 * How far `{` and `}` move the nesting depth. Nothing else moves it.
 *
 * A lookup rather than three more `char === …` arms, and a set rather than
 * `char === '"' || char === "'" || …`. Both are here to stop branching on
 * one character three ways, which is the shape two rules fight over:
 * `unicorn/prefer-switch` rejects the if-chain, and
 * `unicorn/no-break-in-nested-loop` rejects the `switch` it asks for,
 * because every `case` ends in a `break` inside this loop. `source-text.ts`
 * already spells its quote check this way.
 */
const DEPTH_DELTA: Readonly<Record<string, number>> = { "{": 1, "}": -1 };

function findTagEnd(source: string, from: number): number {
  let depth = 0;
  let quote = "";
  for (let index = from; index < source.length; index += 1) {
    const char = source.charAt(index);
    if (quote !== "") {
      if (char === quote) quote = "";
    } else if (QUOTES.has(char)) {
      quote = char;
    } else {
      depth += DEPTH_DELTA[char] ?? 0;
      if (char === ">" && depth === 0) return index;
    }
  }
  return source.length;
}

/**
 * The element whose opening tag starts at `from`.
 *
 * `findTagEnd` above returns the index of the closing `>`, which the
 * attribute text stops short of — that boundary is load-bearing, and an
 * earlier mechanical fix that replaced the scan's `return` with
 * `index = source.length` quietly moved it, so every element's attributes
 * gained a `>`. Nothing here noticed, because `target` appears in the
 * className either way.
 */
function elementAt(source: string, tag: string, from: number): Element {
  const index = findTagEnd(source, from);
  const close = source.indexOf(`</${tag}>`, index);
  return {
    path: "",
    tag,
    attributes: source.slice(from, index),
    body: close === -1 ? "" : source.slice(index, close),
  };
}

/**
 * Every element this file's scan owns, extracted to its own function so the
 * per-match `continue` below sits in a single loop rather than one nested
 * inside the per-file loop — `unicorn/no-break-in-nested-loop` reads a
 * `continue` in a nested loop as ambiguous about which loop it means, even
 * though there is only one candidate here.
 */
function elementsIn(path: string, code: string): Element[] {
  const constants = constantsIn(code);
  const found: Element[] = [];
  for (const match of code.matchAll(INTERACTIVE)) {
    const tag = match.groups?.tag ?? "";
    const element = elementAt(code, tag, match.index + match[0].length);
    // **A `<label>` is a target only when it wraps its own control.** The
    // caption above a `FormField`'s box is a `<label htmlFor>` pointing at
    // an input somewhere else — growing that to 44px would put 20px of
    // white space under every field caption in the app. A label the runner
    // can actually tap is one the control is inside of, and that is a fact
    // about the element rather than a list somebody maintains.
    if (
      tag === "label" &&
      !/<(?:input|select|textarea)\b/u.test(element.body)
    ) {
      continue;
    }
    found.push({
      ...element,
      tag,
      path,
      attributes: resolved(element.attributes, constants),
    });
  }
  return found;
}

const elements: Element[] = [];
for (const [globPath, source] of Object.entries(sources)) {
  const path = repoPath(globPath);
  if (
    !isOwned(path) ||
    // Stryker rewrites source in its sandbox and Vite's `?raw` inlines the
    // rewrite, so a mutation run would scan its own instrumentation.
    isInstrumented(source)
  )
    continue;
  const code = withoutComments(source);
  elements.push(...elementsIn(path, code));
}

/**
 * Whether each control in a file of these lines reads as padded, in
 * source order. Lines and not one template: a `{name}` in a template
 * reads to the lint as a `\${name}` somebody forgot.
 */
function paddedIn(lines: readonly string[]): boolean[] {
  return elementsIn("probe.tsx", lines.join("\n")).map((element) =>
    /\btarget\b/u.test(element.attributes),
  );
}

describe("the scan reads a class list one hop from its site", () => {
  it("reads a constant, a local named for its classes, and a function that builds one", () => {
    expect(
      paddedIn([
        'const PILL = "target rounded-pill";',
        "function chipOn(): string {",
        '  return "target bg-teal";',
        "}",
        "function moreClass() {",
        "  const classes =",
        '    "target underline";',
        "  return classes;",
        "}",
        "function Row() {",
        "  const rowClass = `target grid`;",
        "  return (",
        "    <>",
        "      <button className={PILL} />",
        "      <button className={isOn ? chipOn() : chipOn()} />",
        "      <a className={moreClass()} />",
        "      <a className={rowClass} />",
        "    </>",
        "  );",
        "}",
      ]),
    ).toStrictEqual([true, true, true, true]);
  });

  it("does not read two hops, a local with another name, or a function only named", () => {
    expect(
      paddedIn([
        "function inner() {",
        '  return "target";',
        "}",
        "function outer() {",
        "  return inner();",
        "}",
        "function Row() {",
        '  const label = "tap target";',
        "  return (",
        "    <>",
        "      <button className={outer()} />",
        "      <button aria-label={label} />",
        "      <button onClick={inner} />",
        "    </>",
        "  );",
        "}",
      ]),
    ).toStrictEqual([false, false, false]);
  });

  it("does not read a name the file gives two texts", () => {
    expect(
      paddedIn([
        "function One() {",
        '  const rowClass = "target grid";',
        "  return <a className={rowClass} />;",
        "}",
        "function Two() {",
        '  const rowClass = "grid";',
        "  return <a className={rowClass} />;",
        "}",
      ]),
    ).toStrictEqual([false, false]);
  });
});

describe("03 · every tappable thing has a 44×44 hit area", () => {
  it("found the targets, so nothing below is vacuous", () => {
    // A scanner that matched nothing would make every case pass against an
    // app with no buttons in it. There are more than sixty.
    expect(elements.length).toBeGreaterThan(60);
    expect(
      new Set(elements.map((element) => element.path)).size,
    ).toBeGreaterThan(20);
  });

  it.each(
    elements.map(
      (element) =>
        [element.path, element.attributes.slice(0, 90), element] as const,
    ),
  )("%s %s", (_path, _attributes, element) => {
    // Two answers, and both are a decision somebody wrote down:
    // `target` pads it to 44, `data-target="inline"` claims WCAG 2.5.8's
    // inline exception for a link set in a sentence. There is no third
    // answer, so a new control cannot arrive without one of them.
    const isPadded = /\btarget\b/u.test(element.attributes);
    const isInline = element.attributes.includes('data-target="inline"');
    expect(isPadded || isInline).toBe(true);
  });

  it("keeps the inline exception to links inside running text", () => {
    // Design's round-13 ruling on rule 03: "standalone targets only; a link
    // set in a sentence takes WCAG 2.5.8's inline exception and does not
    // grow the line." A `<button>` is never that — it is a control with a
    // box, wherever it sits — so the exception is for anchors only, and a
    // short list of them.
    const exempt = elements.filter((element) =>
      element.attributes.includes('data-target="inline"'),
    );
    expect(
      exempt
        .map((element) => element.path)
        .toSorted((a, b) => a.localeCompare(b)),
    ).toEqual([
      // Au5's one (round 26 #20): "Have a code after all? Create an
      // account" on the receipt. The way back to Au2 is a standalone back
      // link with a full target since round 28 #9.
      "src/modules/account/access/components/RequestAccess.tsx",
      // The read-only account's hint, "Accept the Terms to change this.
      // Accept" (round 30 #4a), once per row.
      "src/modules/account/terms/components/AccountWhileBehind.tsx",
      // /how-it-works (#523): a link inside an answer's sentence (the
      // Strava agreement, the privacy policy), and "Have an account? Log
      // in" under the closing pill, as Landing's cross-link.
      "src/modules/account/terms/components/HowItWorksPage.tsx",
      "src/modules/account/terms/components/HowItWorksPage.tsx",
      // A link inside a legal text's sentence (ACC-13).
      "src/modules/account/terms/components/LegalPage.tsx",
      // The terms prompt's escape line, "…or go to your account to export
      // or delete it." (ACC-6; round 30 #4). Its Log out is a button, so it
      // keeps a full target, and "Read the Terms" has a line of its own.
      "src/modules/account/terms/components/TermsPrompt.tsx",
      // Au4's three foot lines: "Wrong address? Start over", "Carry on
      // without confirming? Log in", "You're signed in. Carry on to your
      // closet ›" (round 26 #11).
      "src/modules/account/verification/components/CheckEmail.tsx",
      "src/modules/account/verification/components/CheckEmail.tsx",
      "src/modules/account/verification/components/CheckEmail.tsx",
      // API tokens' behind-the-terms hint, round 30 #4a's line as the
      // read-only account's: "Accept the Terms to change this. Accept".
      "src/modules/auth/api-tokens/components/ApiTokens.tsx",
      "src/modules/auth/components/auth-page.tsx",
      // Au2's "No code? Request access" (round 26 #20).
      "src/modules/auth/components/auth-page.tsx",
      // Au2's "By creating an account you agree to the Terms and have
      // read the Privacy policy." (ACC-6, ACC-13; round 27 #12).
      "src/modules/auth/components/auth-page.tsx",
      "src/modules/auth/components/auth-page.tsx",
      // "Remembered it? Log in" (ACC-4).
      "src/modules/auth/components/ForgotPassword.tsx",
      // The landing's "Have a code? Create an account" (Round 55 · 175,
      // 176's cross-link wording).
      "src/modules/auth/components/Landing.tsx",
      // The reset's done screen (design 346): "…Revoke ones you don’t know
      // in Settings › Account › API tokens." in its sentence.
      "src/modules/auth/components/ResetPassword.tsx",
      // The signed-out 404's "No account? Request access", on the phone
      // (Round 55 · 174).
      "src/modules/auth/components/SystemState.tsx",
      // "Change emails in Settings › Notifications." and "All notification
      // settings › (asks you to log in)" (round 26 #19).
      "src/modules/email/components/UnsubscribeLanding.tsx",
      "src/modules/email/components/UnsubscribeLanding.tsx",
      // "Not now — leave it in the queue." (Product Screens A2).
      "src/modules/feed/attach/components/AttachKit.tsx",
      // The public pages' invite, "Have a code? Create an account" (Round
      // 55 · 176).
      "src/modules/feed/public-web/components/PublicFrame.tsx",
      // "…these free services can help stop it spreading: StopNCII.org if
      // the person in it was 18 or over…, Take It Down if they were under
      // 18." (D-147, round 41 #85): one anchor, rendered for each service
      // in the sentence.
      "src/modules/safety/components/ElsewhereHelp.tsx",
      // W1's way out, "Rather not use your account? Report it without
      // signing in" (round 37 #58k).
      "src/modules/safety/reports/components/ReportSheet.tsx",
      // The ban band's "Or write to desk@dialed.run.", whose address is a
      // mailto link (round 38 #62a).
      "src/modules/safety/runners/components/AccountClosed.tsx",
      // "Emails go to {address}. Change email" (round 26 #19).
      "src/routes/account/$section.tsx",
      "src/routes/runs/new.tsx",
      "src/ui/ProductLink.tsx",
      "src/ui/WeatherAttribution.tsx",
    ]);
    for (const element of exempt) expect(element.tag).not.toBe("button");
  });
});

describe("06 · the focus ring is never removed", () => {
  it("has no `outline-none` anywhere in src", () => {
    // The utility is what "never removed" looks like when it goes wrong,
    // and it went wrong five times: `TextField` and `ManualRunForm`'s four
    // hand-built fields each said "no ring" with nothing saying where the
    // ring had gone. `field-box` moves it to the box instead, in one
    // declaration block that cannot be half-applied.
    for (const [globPath, source] of Object.entries(sources)) {
      if (isInstrumented(source)) continue;
      expect([repoPath(globPath), withoutComments(source)]).not.toContain(
        "outline-none",
      );
    }
  });

  it("would notice one", () => {
    // The case above can only ever say "absent", so on its own it cannot
    // tell a working scan from one reading an empty string. This is the
    // shape it is looking for.
    expect(withoutComments('className="w-full outline-none"')).toContain(
      "outline-none",
    );
    expect(withoutComments("// outline-none is gone")).not.toContain(
      "outline-none",
    );
  });
});
