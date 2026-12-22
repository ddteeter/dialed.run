import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import betterTailwind from "eslint-plugin-better-tailwindcss";
import jsxA11y from "eslint-plugin-jsx-a11y-x";
import sonarjs from "eslint-plugin-sonarjs";
import unicorn from "eslint-plugin-unicorn";
import tseslint from "typescript-eslint";

import { batchGuarded } from "./eslint/batch-guarded.ts";
import { batchPrimaryReads } from "./eslint/batch-primary-reads.ts";
import { globalFetchFiles } from "./eslint/fetch-sinks.ts";
import { inListBounded } from "./eslint/in-list-bounded.ts";
import { measuresDoor } from "./eslint/measures-door.ts";
import { r2DeleteKeys } from "./eslint/r2-delete-keys.ts";
import { runZone } from "./eslint/run-zone.ts";
import { tableWrites } from "./eslint/table-writes.ts";

/**
 * `no-restricted-syntax` is REPLACED, not merged, when a later flat-config
 * block redefines it. Selectors therefore live in composed arrays rather
 * than in per-block rule definitions — a second block that "adds a rule"
 * silently deletes every selector defined before it, which is exactly the
 * bug that shipped the first draft of the auth-gate rules with the
 * redirect check quietly inert.
 */

/**
Phase 0 house rules (000 §2 typed URLs; CLAUDE.md parse-don't-cast).
*/
/**
 * The seconds-timestamp rule, kept separate from `baseRestrictions` only so
 * `src/lib/now.ts` — the one file that may do the division — can compose
 * the others without it. Filtering an array by message text would have
 * worked until someone reworded the message.
 */
const nowSecondsRestriction = {
  // Every timestamp column in src/db/schema*.ts stores whole unix
  // seconds, and `Math.floor(Date.now() / 1000)` had been written out 62
  // times across 36 files before `nowSeconds()` existed. That is a rival
  // truth of the cheapest kind: nothing makes two copies disagree
  // loudly, and the one that drifts — millis into a seconds column, a
  // `round` where the others `floor` — writes a value read back as a
  // date in the year 56000 rather than as an error. The repo already
  // carries a test named "stamps last_run_at in epoch seconds, not
  // milliseconds" because that exact thing was worth guarding once.
  //
  // Matches any division of `Date.now()`, not just the `floor` idiom, so
  // the near-misses are caught too. `src/lib/now.ts` is exempted below —
  // it is the one place the division belongs.
  selector:
    "BinaryExpression[operator='/'] > CallExpression[callee.object.name='Date'][callee.property.name='now']",
  message:
    "Use nowSeconds() from lib/now — dividing Date.now() by hand is how milliseconds reach a seconds column.",
};

const baseRestrictions = [
  nowSecondsRestriction,
  {
    selector: String.raw`JSXAttribute[name.name=/^(href|action)$/] Literal[value=/^\u002F/]`,
    message:
      "No string-literal app URLs. Use TanStack Router's typed <Link to> / navigate.",
  },
  {
    selector: String.raw`CallExpression[callee.name='fetch'] > Literal[value=/^\u002F/]:first-child`,
    message:
      "No string-literal app URLs in fetch. Call server functions directly.",
  },
  {
    selector:
      "TSAsExpression[expression.callee.object.name='JSON'][expression.callee.property.name='parse']",
    message:
      "Parse, don't cast: JSON.parse output goes through a zod schema in lib/codecs.",
  },
  {
    // `x as unknown as T` is the cast TypeScript itself refuses until it
    // is laundered through `unknown`: a claim the compiler has already
    // said it cannot check. `src/` refuses every assertion (below); this
    // holds the tests, fixtures and scripts to the double one (#1527).
    selector:
      "TSAsExpression > TSAsExpression.expression[typeAnnotation.type='TSUnknownKeyword']",
    message:
      "No `as unknown as`: build the value with its real type, or parse it with zod.",
  },
  {
    // The email binding is a workerd `Fetcher`: it answers any method name
    // as it is called, and once one line has called `send` about ten times
    // the engine remembers that lookup and never sees a spy put there
    // later. The real `send` runs, and "no email was sent" passes. Measured
    // on every kind of binding the tests spy on; only this one does it (owner's
    // grant, 2026-12-22).
    selector:
      "CallExpression[callee.property.name='spyOn'] > MemberExpression.arguments[property.name='EMAIL']",
    message:
      "Use emailSpy() from test/email-spy: a spy on env.EMAIL's own method goes unseen once a line has sent about ten emails.",
  },
];

/**
 * Cross-lane rules added after the PR #2–#5 review. Each encodes a
 * duplication four parallel lanes actually produced, not one they might.
 *
 */
/**
 * Arbitrary values on a scale property (docs/proposals/113): `text-[11px]`,
 * `rounded-[10px]`, `duration-[250ms]`. The scale is design/tokens.js,
 * ported in src/styles.css; 93 of these accumulated because nothing said no.
 * The scale properties only, not a catch-all for `-[`: `[grid-area:1/1]` is
 * an arbitrary *property* and `has-[:focus-visible]` a variant, and neither
 * is a value on a scale, and neither is a grid track template
 * (`grid-cols-[auto_1fr]`), which is composition. `env(…)` is the device
 * telling us a number; `var(…)`, or a `calc(…)` over one, is a token.
 * Raw hex is `test/architecture/palette-only.test.ts`'s, which also reads
 * inline styles, so it is not repeated here.
 */
const arbitraryValue = String.raw`(?<![\w-])(text|tracking|leading|font|rounded|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|space-x|space-y|gap|gap-x|gap-y|w|h|min-w|min-h|max-w|max-h|size|basis|inset|inset-x|inset-y|top|bottom|left|right|border|border-t|border-b|border-l|border-r|bg|fill|stroke|outline|outline-offset|ring|shadow|decoration|underline-offset|col-span|row-span|aspect|translate-x|translate-y|scale|rotate|duration|delay|ease|z|opacity)-\[(?!env\(|var\(|calc\([^\]]*var\()`;
const noArbitrary =
  "No arbitrary values. The scale is design/tokens.js, ported in src/styles.css — pick a step (text-body, rounded-card, px-4), or raise a design delta if none fits.";

const crossLaneRestrictions = [
  // A class string reaches the DOM as an attribute literal, an attribute
  // template, or a const — `SubmitButton`'s worst offenders were a template
  // literal, which a `Literal` selector does not see at all.
  {
    selector: `JSXAttribute[name.name='className'] Literal[value=/${arbitraryValue}/]`,
    message: noArbitrary,
  },
  {
    selector: `JSXAttribute[name.name='className'] TemplateElement[value.raw=/${arbitraryValue}/]`,
    message: noArbitrary,
  },
  {
    selector: `VariableDeclarator > Literal[value=/${arbitraryValue}/]`,
    message: noArbitrary,
  },
  {
    selector: `VariableDeclarator > TemplateLiteral > TemplateElement[value.raw=/${arbitraryValue}/]`,
    message: noArbitrary,
  },
  {
    // Four copies across three lanes had already become three different
    // error types (Error / UnauthenticatedError / AuthRequiredError), so
    // no caller could reliably tell "signed out" from "broken".
    selector:
      "FunctionDeclaration[id.name=/^(requireUserId|requireUser|requireSession)$/], VariableDeclarator[id.name=/^(requireUserId|requireUser|requireSession)$/]",
    message:
      "Don't redefine the auth gate. Import { requireUserId } from modules/auth (server functions) or { requireSession } from modules/auth/functions (route loaders).",
  },
  {
    // routes/feed/photo.$.tsx reached past the module for a session, which
    // is how a fifth idiom starts.
    selector:
      "CallExpression[callee.property.name='getSession'][callee.object.property.name='api'][callee.object.object.name='auth']",
    message:
      "Don't call auth.api.getSession directly. Use requireUserId / requireSession / getSession from modules/auth.",
  },
  {
    // The redirect-to-login dance is the guard's job, once.
    selector:
      "CallExpression[callee.name='redirect'] Property[key.name='to'][value.value='/auth/login']",
    message:
      "Use requireSession() from modules/auth/functions instead of hand-rolling getSession + redirect.",
  },
  {
    // Casing is presentation. The brand's uppercase display type is real
    // (docs/product.md §Brand) but belongs in CSS: a shouted string
    // literal also becomes the accessible name, and a screen reader cannot
    // tell a shouted word from an initialism. <Bracketed> applies
    // `uppercase` itself. The 5-character floor spares genuine
    // initialisms and units — GPX, TCX, FIT, KM, MIN.
    selector: String.raw`JSXElement > JSXText[value=/^\s*[A-Z][A-Z ]{4,}\s*$/]`,
    message:
      "Uppercase with a CSS class (or <Bracketed>), not in the string — the literal becomes the accessible name.",
  },
  {
    selector: "JSXExpressionContainer > Literal[value=/^[A-Z][A-Z ]{4,}$/]",
    message:
      "Uppercase with a CSS class (or <Bracketed>), not in the string — the literal becomes the accessible name.",
  },
];

/**
 * Shared primitives re-typed by hand (#793, #794; owner grant 2026-11-17).
 * Fallow's `dupes` has a size floor that a three-line span passes under,
 * so a copy of `Bracketed` or a pill constant had nothing to say no. One
 * group per primitive, each landing at zero, each with its own files
 * exempt by name below.
 */
const bracketMessage =
  "Draw bracket notation with <Bracketed> (or <BracketHeadline>) — a typed [ or ] is read aloud (D-150), and a hand copy of Bracketed's markup drifts from it.";
const bracketRestrictions = [
  // `[` or `]` typed as JSX text: heard as "left bracket" (D-150), or a
  // re-typed `Bracketed` (#790's GarminImport) if it is hidden.
  {
    selector: String.raw`JSXText[value=/[\[\]]/]`,
    message: bracketMessage,
  },
  // `{`[${tag}]`}`: the Desk heads' form of the same thing (#792).
  {
    selector: String.raw`JSXExpressionContainer > TemplateLiteral > TemplateElement:first-child[value.raw=/^\[/]`,
    message: bracketMessage,
  },
  {
    selector: String.raw`JSXExpressionContainer > Literal[value=/^\[/]`,
    message: bracketMessage,
  },
];

/**
 * `font-mono` spelled out in a class string (#794): the mono ramp is
 * `Mono`, or `MONO_CLASS` / `MONO_CASED_CLASS` for a link, a button, a
 * field or a paragraph, which a span cannot be. Not under `src/ui`, where
 * the ramp is defined and its primitives compose it. A breakpoint's
 * `desk:font-mono` is left alone: a switch of face at a width is not a
 * step the constants can name (VerdictBacklog's slot word).
 */
const handTypedMono = String.raw`(?<![\w:-])font-mono(?![\w-])`;
const monoMessage =
  "Use <Mono>, or MONO_CLASS / MONO_CASED_CLASS from ui for a link, button or field — font-mono typed by hand drifts from the ramp.";
const monoRestrictions = [
  { selector: `Literal[value=/${handTypedMono}/]`, message: monoMessage },
  {
    selector: `TemplateElement[value.raw=/${handTypedMono}/]`,
    message: monoMessage,
  },
];

/**
 * A pill control typed by hand (#793; owner, 2026-11-17): `rounded-pill`
 * with a hit area (`target` or `cursor-pointer`) and a label's weight,
 * which every ruled kind sets (R58·308) — the ink pill, the hairline pill,
 * the Desk's chalk and quiet pills, all in `src/ui/form.tsx`. `rounded-pill`
 * is also the only full-round radius, so chips, badges, avatars, dots and
 * round icon buttons wear it too; they set no weight and are not pills.
 * A template is read a quasi at a time, so the three marks have to meet
 * in one stretch of literal text between `${…}`s to be seen.
 */
const handTypedPill = String.raw`^(?=.*(?<![\w-])rounded-pill(?![\w-]))(?=.*(?<![\w-])(?:target|cursor-pointer)(?![\w-]))(?=.*(?<![\w-])font-(?:bold|semibold)(?![\w-]))`;
const pillMessage =
  "Use the pill constants from ui (INK_PILL, SECONDARY_PILL, CHALK_PILL, QUIET_PILL) — a hand-typed pill drifts from its kind (R58·308).";
const pillRestrictions = [
  { selector: `Literal[value=/${handTypedPill}/]`, message: pillMessage },
  {
    selector: `TemplateElement[value.raw=/${handTypedPill}/]`,
    message: pillMessage,
  },
];

/**
 * A list drawn without markers keeps `role="list"` (D-225; owner,
 * 2026-12-05, #1544): Safari drops the list role from a list styled
 * `list-style: none`, and VoiceOver then reads its items as plain text.
 * Tailwind's preflight strips the markers from every `ol` and `ul`, so a
 * list has none unless its own class names `list-disc` or `list-decimal`.
 * Keyed on the element, not on `list-none`, which a list may take from a
 * constant or a prop, or leave to the preflight (the Call ladder's
 * `sr-only` list).
 */
const listRestrictions = [
  {
    selector: String.raw`JSXOpeningElement[name.name=/^(ol|ul)$/]:not(:has(> JSXAttribute[name.name="role"][value.value="list"])):not(:has(> JSXAttribute[name.name="className"][value.value=/(^|\s)list-(disc|decimal)(\s|$)/]))`,
    message:
      'Give a list drawn without markers role="list": Safari drops its list role (D-225). Only a list whose own class names list-disc or list-decimal goes without.',
  },
];

/**
 * Every inline script is the framework's (#849, design 366; owner's grant,
 * 2026-12-10). The Content-Security-Policy admits an inline script only by
 * the request's nonce or, on a page the edge stores, by the hash of a
 * script carrying the render's marker (`lib/csp-nonce`,
 * `ops/edge/inline-script-hashes`), and the router stamps both on what it
 * writes. A script written any other way has neither, and the enforced
 * policy refuses it. A head script goes in a route's `head().scripts`, as
 * the root route's are.
 */
const inlineScriptRestrictions = [
  {
    selector: `JSXOpeningElement[name.name="script"]:not(:has(> JSXAttribute[name.name="src"]))`,
    message:
      "No inline <script> in JSX: the CSP refuses it, since it carries no nonce. Put it in a route's head().scripts, which the router stamps (#849).",
  },
  {
    selector: `JSXAttribute[name.name="dangerouslySetInnerHTML"]`,
    message:
      "No dangerouslySetInnerHTML: markup from a string is how a script the framework never wrote reaches the page (#849).",
  },
];

/**
 * A script element built at runtime: inline unless it loads a `src` the
 * policy names, which a selector cannot see, so the one loader that does
 * is exempt by name (below).
 */
const SCRIPT_ELEMENT_MESSAGE =
  "No script elements built at runtime: an inline one carries no nonce and the CSP refuses it. A third-party script loads from a src the policy names, as ui/Turnstile.tsx's does (#849).";

/**
 * `document.createElement("script")`, exactly: the one form
 * `src/ui/Turnstile.tsx` uses, kept apart so its exemption covers nothing
 * else.
 */
const scriptElementRestrictions = [
  {
    selector: `CallExpression[callee.object.name="document"][callee.property.name="createElement"][arguments.0.value="script"]`,
    message: SCRIPT_ELEMENT_MESSAGE,
  },
];

/**
 * A first argument that names the script element, in any case, as a
 * string or a template with no holes.
 */
const namesScript = (index) =>
  `:matches([arguments.${index}.value=/^script$/i], [arguments.${index}.type="TemplateLiteral"][arguments.${index}.expressions.length=0][arguments.${index}.quasis.0.value.raw=/^script$/i])`;

/**
 * Every other way to make a script element that runs: any other
 * `createElement` or `createElementNS` of one, the JSX runtime's own calls,
 * and the two ways HTML from a string runs its scripts. Nobody is exempt
 * from these.
 */
const scriptBuilderRestrictions = [
  {
    selector: `CallExpression:matches([callee.name=/^(createElement|jsx|jsxs|jsxDEV|_jsx|_jsxs)$/], [callee.property.name=/^(createElement|jsx|jsxs|jsxDEV)$/])${namesScript(0)}:not([callee.object.name="document"][callee.property.name="createElement"][arguments.0.value="script"])`,
    message: SCRIPT_ELEMENT_MESSAGE,
  },
  {
    selector: `CallExpression:matches([callee.name="createElementNS"], [callee.property.name="createElementNS"])${namesScript(1)}`,
    message: SCRIPT_ELEMENT_MESSAGE,
  },
  {
    selector: `CallExpression[callee.property.name="createContextualFragment"]`,
    message:
      "No markup parsed from a string into the page: a fragment's scripts run when it is inserted, with no nonce (#849). Build the elements, or render them.",
  },
  {
    selector: `CallExpression[callee.object.name="document"][callee.property.name=/^(write|writeln)$/]`,
    message:
      "No document.write: what it writes is parsed as the page, scripts and all, with no nonce (#849).",
  },
];

/**
 * The groups, by name, for `primitiveExemptions`: every set of selectors
 * that holds application source and that one file may be exempt from.
 */
const primitiveGroups = {
  lists: listRestrictions,
  brackets: bracketRestrictions,
  mono: monoRestrictions,
  pills: pillRestrictions,
  inlineScripts: inlineScriptRestrictions,
  scriptElements: scriptElementRestrictions,
  scriptBuilders: scriptBuilderRestrictions,
};

/**
 * Files exempt from a group, by literal path (not a glob), each with the
 * groups it is exempt from and why. One block per file, generated: a file
 * matched by two exemption blocks would keep only the later one's
 * selectors, since `no-restricted-syntax` is replaced, not merged.
 */
const primitiveExemptions = {
  // The primitives themselves: each is the one place its glyphs belong.
  "src/ui/Bracketed.tsx": ["brackets"],
  "src/ui/BracketHeadline.tsx": ["brackets"],
  // The lockup's brackets are the brand's colour, not notation.
  "src/ui/Wordmark.tsx": ["brackets"],
  // `PendingWords`: the waiting device's breathing brackets; and where the
  // pill constants are defined.
  "src/ui/form.tsx": ["brackets", "pills"],
  // The verdict scale's brackets close on the chosen cell: a motion
  // device of their own, hidden from a reader.
  "src/modules/feed/entries/components/VerdictForm.tsx": ["brackets"],
  // react-email: inline styles only, no Tailwind and so no Bracketed.
  "src/modules/email/EmailLayout.tsx": ["brackets"],
  // A satori card is an image: nothing reads its brackets aloud.
  "src/modules/ops/public-web/og/cards.tsx": ["brackets"],
  // Google's own button spec, not one of ours.
  "src/modules/auth/components/google-button.tsx": ["pills"],
  // Ruled exceptions, drawn as their own: A2's ink-edged Change and its
  // pair on the hi-viz card (R58·308), and AF1's outline-to-filled
  // audience toggle (R55·171).
  "src/modules/feed/attach/components/AttachKit.tsx": ["pills"],
  // A field's action: Find, the hairline pill at the field's own height
  // beside it (R58·308), and Use this under the place it found; neither
  // is a column's button, so 167.2's width rule does not reach them.
  "src/ui/CityFinder.tsx": ["pills"],
  "src/modules/feed/entries/components/OwnerAudience.tsx": ["pills"],
  // Turnstile's widget loads from Cloudflare by `src`, an origin the CSP's
  // `script-src` names; it is never an inline script.
  "src/ui/Turnstile.tsx": ["scriptElements"],
};

/**
 * Every primitive group but the ones named.
 */
function primitiveRestrictions(without = []) {
  return Object.entries(primitiveGroups).flatMap(([group, restrictions]) =>
    without.includes(group) ? [] : restrictions,
  );
}

/**
 * The whole set for one exempt file: what the blocks above give it, less
 * its groups. The auth module takes no cross-lane rules (its block below).
 */
function exemptBlock(path, without) {
  return {
    files: [path],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...baseRestrictions,
        ...(path.startsWith("src/modules/auth/") ? [] : crossLaneRestrictions),
        ...primitiveRestrictions(
          path.startsWith("src/ui/") ? [...without, "mono"] : without,
        ),
      ],
    },
  };
}

/**
 * What an acceptance spec's body may not contain (#1039 group 2, design
 * 282; owner's grant, 2026-11-26, selectors only and no
 * `@vitest/eslint-plugin`, which cannot see `spec()` as a test block). A
 * spec is a straight line of DSL steps and assertions, so it states one
 * behaviour the same way on every surface. The plugin's other rules are
 * covered elsewhere: an assertion that matters by the sabotage drivers
 * (`test/architecture/acceptance-sabotage.test.ts`), a unique title by
 * `registryOf()`, and no stray `expect` by `acceptance-specs-speak-dsl-only`.
 */
const acceptanceSpecMessage = (what) =>
  `${what} An acceptance spec is a straight line of DSL steps and assertions (#1039 group 2, design 282).`;

const acceptanceSpecRestrictions = [
  {
    selector:
      "ForStatement, ForInStatement, ForOfStatement, WhileStatement, DoWhileStatement",
    message: acceptanceSpecMessage(
      "No loops: each step is written out, or is a DSL step.",
    ),
  },
  {
    selector:
      "IfStatement, ConditionalExpression, SwitchStatement, LogicalExpression",
    message: acceptanceSpecMessage(
      "No conditionals: a spec that branches asserts different things on different runs.",
    ),
  },
  {
    selector: "TryStatement",
    message: acceptanceSpecMessage(
      "No try: a refusal is a Result to assert, and anything else fails the spec as itself.",
    ),
  },
  {
    selector: "CallExpression[callee.name=/^(setTimeout|setInterval)$/]",
    message: acceptanceSpecMessage("No timers: a driver does the waiting."),
  },
  {
    selector:
      "CallExpression[callee.object.name='Date'][callee.property.name='now'], NewExpression[callee.name='Date'][arguments.length=0], CallExpression[callee.object.name='Math'][callee.property.name='random']",
    message: acceptanceSpecMessage(
      "No clock and no randomness: a spec's inputs are written in it.",
    ),
  },
  {
    selector:
      "CallExpression[callee.property.name=/^(locator|getBy[A-Z][A-Za-z]*|click|fill|goto)$/]",
    message: acceptanceSpecMessage(
      "No surface calls: a screen belongs to its driver.",
    ),
  },
  {
    selector: String.raw`Literal[value=/^(\[data-testid|#[A-Za-z][\w-]*$|\.[A-Za-z][\w-]*$|\/\/)/]`,
    message: acceptanceSpecMessage(
      "No selectors: a screen belongs to its driver.",
    ),
  },
  {
    selector:
      "Program > VariableDeclaration, Program > FunctionDeclaration, Program > ClassDeclaration",
    message: acceptanceSpecMessage(
      "No module state: a spec gets everything from its context, and another runner only from newRunner().",
    ),
  },
  {
    selector: "CallExpression[callee.name='spec'] > :first-child:not(Literal)",
    message: acceptanceSpecMessage(
      "A spec's title is a string literal, so a host names its test by it.",
    ),
  },
];

export default tseslint.config(
  {
    ignores: [
      "dist/",
      "coverage/",
      ".guardrails/",
      // Every stryker run leaves a full copy of the project in a sandbox
      // under here, so linting it means linting the repo N+1 times — which
      // OOMs the eslint process rather than failing cleanly. Gitignored,
      // but flat config does not read .gitignore.
      ".stryker-tmp/",
      // Claude Code's git worktrees, each a full checkout of another
      // branch: `npm run lint` in the primary checkout linted ~2,200 extra
      // files per worktree (measured 2026-10-24) and reported other
      // branches' errors as this one's. Gitignored — the same trap.
      ".claude/worktrees/",
      // The iOS app (D-257, design 375): Swift and shell only, never a
      // `.js` or `.ts` (ios-layout.test.ts), and once built it holds
      // SwiftPM's `.build/` and DerivedData, which this would walk.
      "ios/",
      // Scripts bundled with a skill, beside its SKILL.md. They are agent
      // tooling, not code the app ships, and a Workflow script cannot meet
      // these rules at all: it ends in a top-level `return` and calls
      // globals the harness supplies (`agent`, `pipeline`, `args`). Ignored
      // so a skill can carry its script as a file instead of a fenced block
      // in Markdown (owner, 2026-11-14). tsc still checks any `.ts` here.
      ".claude/skills/",
      // `stage:mediapipe` copies four files out of node_modules so the
      // browser can fetch them from our own origin, and two are minified
      // dependency glue: ~2,900 errors between them, which buries every
      // real finding in the run. Gitignored, but flat config does not read
      // .gitignore — the same trap as `.stryker-tmp/` above. CI was green
      // only by step ordering (lint runs before the `pretest`/`prebuild`
      // that stage), so anyone who ran the suite first saw the wall.
      "public/mediapipe/wasm/",
      "src/routeTree.gen.ts",
      "worker-configuration.d.ts",
      "design/",
      "plan/",
      ".dependency-cruiser.cjs",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  unicorn.configs.recommended,
  sonarjs.configs.recommended,
  {
    // A rule comment in a file changes nothing, and ESLint warns that it
    // has no effect: the rules are the ones this file sets.
    linterOptions: { noInlineConfig: true },
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "no-restricted-syntax": ["error", ...baseRestrictions],
      // A drizzle builder is a thenable, not a Promise, and typescript-eslint
      // v8 skips thenables by default — so `db.insert(t).values(v);` with no
      // `await` and no `batch()` sent nothing and linted clean. Measured: 0
      // existing violations when this was turned on.
      "@typescript-eslint/no-floating-promises": [
        "error",
        { checkThenables: true },
      ],
      // TanStack Router's documented way to navigate from a loader or
      // `beforeLoad` is `throw redirect(...)`, and its `Redirect` is a
      // `Response`, not an `Error`. Allowed by name, so the throw needs no
      // `as unknown` to get past the rule (#1527).
      "@typescript-eslint/only-throw-error": [
        "error",
        {
          allow: [
            {
              from: "package",
              package: "@tanstack/router-core",
              name: "Redirect",
            },
          ],
        },
      ],
      // New in strict at typescript-eslint 8.71, and wrong here as of 8.72:
      // `SQLiteUpdateSetSource<T>` inside a generic function is a mapped
      // type over T's columns that has no members until T is known, so the
      // rule calls it `{}`. Every caller passes a real table, where the type
      // checks column names and values (`setOnSubject`, `didClaim`). Back on
      // when upstream skips deferred mapped types (R-168).
      "@typescript-eslint/no-generated-empty-object-type": "off",
      // Workers/React codebase adjustments to unicorn defaults:
      "unicorn/prevent-abbreviations": "off",
      "unicorn/name-replacements": "off",
      // New in recommended at unicorn 79: it rejects the ` * ` gutter of a
      // JSDoc block, which is this repo's comment style in over 1,100
      // files. A formatting preference, not a defect (owner, 2026-11-01).
      "unicorn/no-asterisk-prefix-in-documentation-comments": "off",
      "unicorn/filename-case": [
        "error",
        { cases: { kebabCase: true, pascalCase: true } },
      ],
    },
  },
  {
    // Application source only.
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/modules/auth/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...baseRestrictions,
        ...crossLaneRestrictions,
        ...primitiveRestrictions(),
      ],
    },
  },
  {
    // Parse, don't cast (CLAUDE.md): in shipped code a type is earned from
    // a zod parse, a type guard or a declaration, never asserted. `as
    // const` is not an assertion of a type and stays allowed (#1527).
    files: ["src/**/*.ts", "src/**/*.tsx"],
    rules: {
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "never" },
      ],
    },
  },
  {
    // Only registered files reach the network (law 4; owner's grant,
    // 2026-12-11). Every file that uses the global `fetch` has a row in
    // `eslint/fetch-sinks-data.ts` saying where it calls, how long it waits and
    // where the answer is parsed. The exceptions below are that list, read
    // from it rather than restated here.
    files: ["src/**/*.ts", "src/**/*.tsx"],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message:
            "Only the files in eslint/fetch-sinks-data.ts call the network. Call one of them, or add this file's row there: its hosts, its timeout and where it parses the answer.",
        },
      ],
    },
  },
  {
    files: globalFetchFiles(),
    rules: { "no-restricted-globals": "off" },
  },
  {
    // Where the mono ramp is defined: `Mono` and the primitives that
    // compose it spell `font-mono`.
    files: ["src/ui/**/*.ts", "src/ui/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...baseRestrictions,
        ...crossLaneRestrictions,
        ...primitiveRestrictions(["mono"]),
      ],
    },
  },
  {
    // The auth module skips the cross-lane rules (it is where the auth
    // gate is defined), but not the primitives'.
    files: ["src/modules/auth/**/*.ts", "src/modules/auth/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...baseRestrictions,
        ...primitiveRestrictions(),
      ],
    },
  },
  {
    // The one file allowed to divide `Date.now()`, because it is the
    // function everything else is required to call. Re-stated rather than
    // filtered: `no-restricted-syntax` is REPLACED by a later block (see
    // the note at the top), so this has to name every selector that should
    // still apply here.
    files: ["src/lib/now.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...baseRestrictions.filter(
          (restriction) => restriction !== nowSecondsRestriction,
        ),
        ...crossLaneRestrictions,
        ...primitiveRestrictions(),
      ],
    },
  },
  ...Object.entries(primitiveExemptions).map(([path, without]) =>
    exemptBlock(path, without),
  ),
  {
    /**
     * Which module writes which table (design 261 ruling 5, design 263).
     * The owner map is `eslint/table-owners.ts`; the rule reads each
     * write's table from its type, follows helpers to their callers, and
     * checks an update's columns where the map lists a column group.
     * And a list of R2 keys is deleted through `deleteKeys` (#1525), an
     * IN list read at run time is chunked, a subquery, or states what caps
     * it (#1584), a measure's text comes from the measures door (design
     * 339), and a run's zone comes through `runZoneOf` or `runDayOf`
     * (design 338).
     */
    files: ["src/**/*.ts", "src/**/*.tsx"],
    plugins: {
      dialed: {
        rules: {
          "table-writes": tableWrites,
          "batch-guarded": batchGuarded,
          "batch-primary-reads": batchPrimaryReads,
          "r2-delete-keys": r2DeleteKeys,
          "in-list-bounded": inListBounded,
          "measures-door": measuresDoor,
          "run-zone": runZone,
        },
      },
    },
    rules: {
      "dialed/table-writes": "error",
      "dialed/batch-guarded": "error",
      "dialed/batch-primary-reads": "error",
      "dialed/r2-delete-keys": "error",
      "dialed/in-list-bounded": "error",
      "dialed/measures-door": "error",
      "dialed/run-zone": "error",
    },
  },
  {
    /**
     * Tailwind drops a class it does not know in silence — no error, an
     * unstyled element and a green suite (docs/proposals/082). This asks
     * Tailwind v4's own `candidatesToCss` against our compiled theme, so
     * `text-sm` (cleared by task 113) is reported, not just typos.
     */
    files: ["src/**/*.ts", "src/**/*.tsx"],
    plugins: { "better-tailwindcss": betterTailwind },
    settings: {
      "better-tailwindcss": {
        entryPoint: "src/styles.css",
        detectComponentClasses: true,
        // Fully anchored, or the pattern matches nothing and fails open:
        // the const is never linted and the run is green.
        variables: [
          ["^classNames?$", [{ match: "strings" }]],
          ["^.*CLASS(ES)?$", [{ match: "strings" }]],
          ["^.*[Cc]lass(es)?$", [{ match: "strings" }]],
        ],
      },
    },
    rules: {
      "better-tailwindcss/no-unknown-classes": [
        "error",
        {
          // Hand-written CSS hooks, not utilities, and they must stay
          // unlayered: `.field-box` was an `@utility` once, and the layer
          // let `input:focus-visible` win and draw a second ring on every
          // field (PR #104; src/ui/a11y.css). `.photo-hatch` shares the
          // hatch rule with `.ink-partial` (src/ui/ink.css).
          ignore: ["^field-box$", "^photo-hatch$"],
        },
      ],
    },
  },
  {
    /**
     * Plan 161, step 7: the JSX accessibility rules at `recommended`, on
     * what the app renders. It catches at the keyboard what the e2e a11y
     * fixture only sees on a screen a spec reaches.
     *
     * The es-tooling fork, not `eslint-plugin-jsx-a11y` itself: upstream's
     * last release declares ESLint 9 at most, and the fork carries the
     * same rules with ESLint 10 as its peer (owner, 2026-11-03). The rule
     * names are upstream's, so moving back is the import and the prefix.
     */
    ...jsxA11y.configs.recommended,
    files: ["src/**/*.tsx"],
  },
  {
    /**
     * A region may take focus, beside `recommended`'s `tabpanel`: a row
     * that scrolls has to be reachable by keyboard (axe's
     * scrollable-region-focusable), and a labelled region is what it is
     * (owner, 2026-11-14, #659). Every other option is `recommended`'s.
     */
    files: ["src/**/*.tsx"],
    rules: {
      "jsx-a11y-x/no-noninteractive-tabindex": [
        "error",
        {
          tags: [],
          roles: ["tabpanel", "region"],
          allowExpressionValues: true,
        },
      ],
      // A list drawn without markers says `role="list"`, which the rule
      // calls redundant: Safari drops the implicit role (D-225, #1544).
      "jsx-a11y-x/no-redundant-roles": [
        "error",
        { ol: ["list"], ul: ["list"] },
      ],
    },
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ["**/*.test.ts"],
    rules: {
      "sonarjs/no-duplicate-string": "off",
    },
  },
  {
    /**
     * `@cloudflare/workers-types` declares the D1 bindings (`D1Database`,
     * `D1PreparedStatement`, `D1DatabaseSession`) as ambient abstract
     * classes. The runtime hands them to us, and no constructor is reachable
     * from code. So a wrapper over a binding, or a fake of one, can only
     * match them structurally. That is what this rule (typescript-eslint
     * 8.73, `strictTypeChecked`) reports, and it takes no options. It stays
     * on everywhere else, where a class instance can be made properly
     * (owner's grant, 2026-11-24).
     */
    files: ["test/**", "e2e/support/**", "src/lib/sql/d1-session.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-class-instance-assignment": "off",
    },
  },
  {
    /**
     * The two recorders, named rather than a blanket. Each holds a recorded
     * video still while its narration plays (`scene()` in the PR demos,
     * `show()` in the diagram walkthroughs), so a span of time is the
     * condition, not a stand-in for one. Rewriting the hold as a
     * `setTimeout` would only hide it from the rule. It stays on everywhere
     * else, where a fixed wait in a test means a missing synchronisation
     * (owner's grant, 2026-12-07, #1679).
     */
    files: ["e2e/support/demo.ts", "scripts/diagram-record.ts"],
    rules: {
      "sonarjs/no-fixed-wait-in-tests": "off",
    },
  },
  {
    /**
     * Two test files, named rather than a `test/**` blanket, because the
     * exemption is about one specific fact and should not spread quietly.
     *
     * `useFormSubmit` *parses* a rejection instead of using `instanceof`,
     * because a server function's rejection has crossed a structured clone
     * and arrives as a plain object with no prototype. These tests must
     * therefore reject with the shapes production actually produces —
     * plain objects, bare strings, malformed payloads. Wrapping them in an
     * `Error` to satisfy the rule makes every one of them assert a case
     * that cannot occur, which is worse than not testing at all.
     *
     * Turning it off here rather than dodging it: the tests previously
     * routed through a helper that `throw`s (allowed, since
     * `only-throw-error` permits an `unknown` throw) purely to sit outside
     * this rule. A construct that exists to avoid a rule invites being
     * "corrected" — a fixer did exactly that, rewriting a rejection to
     * `Object.assign(new Error(), { issues })` and silently destroying
     * what the test proved.
     */
    files: [
      "test/ui/form.dom.test.tsx",
      "test/modules/verdict-form.dom.test.tsx",
    ],
    rules: {
      "@typescript-eslint/prefer-promise-reject-errors": "off",
    },
  },
  {
    // Last of the blocks that set `no-restricted-syntax` for these files,
    // since a later one would replace this list rather than add to it.
    files: ["acceptance/specs/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...baseRestrictions,
        ...acceptanceSpecRestrictions,
      ],
    },
  },
  prettier,
);
