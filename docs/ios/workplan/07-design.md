# iOS plan: design track and design system

This file covers the iOS design track (the Design rounds that rule how the brand meets iOS)
and the Swift design system (tokens generated from the `design/` contracts, typography,
colour, icons, motion, primitives, lint and conformance). `docs/ios/README.md` is the index,
and `09-order.md` holds the order the packages run in.

## Status

| id      | title                                                    | status  | cut       | phase |
| ------- | -------------------------------------------------------- | ------- | --------- | ----- |
| DES-01  | Design trial                                             | dropped | –         | –     |
| DES-02  | Design home and import path                              | done    | –         | –     |
| DES-03  | Round iOS-1: send and import                             | open    | `friends` | P4    |
| DES-04  | Shared T1 parser (web side)                              | done    | –         | –     |
| DES-05  | Design contract generator and drift tests                | done    | –         | –     |
| DES-06  | Typography and fonts                                     | done    | –         | –     |
| DES-07  | Colour roles, grounds and theme                          | open    | `friends` | P4    |
| DES-08  | Icons: path parser, `Icon` view, template images         | open    | `friends` | P4    |
| DES-09  | Motion and haptics                                       | done    | –         | –     |
| DES-10  | iOS design lint pack                                     | open    | `friends` | P4    |
| DES-11  | Core content primitives and the announcement measurement | open    | `friends` | P4    |
| DES-12  | Form primitives                                          | done    | –         | –     |
| DES-13  | Scaffold, shell and sheets                               | open    | `friends` | P4    |
| DES-14  | Conformance, transcripts and styling-audit tooling       | open    | `friends` | P4    |
| DES-15  | Round iOS-2: send and import                             | open    | `friends` | P4    |
| DES-16a | App icon and launch screen                               | open    | `friends` | P6    |
| DES-16b | App Store screenshot capture                             | open    | `ios-v1`  | P8    |

## Done

- **DES-01** (dropped): overtaken; design rounds run on the Design artifact as the
  `coordinating-a-wave` skill describes.
- **DES-02** (done, `.claude/skills/coordinating-a-wave/SKILL.md`): overtaken; design rounds
  run on the Design artifact as the `coordinating-a-wave` skill describes.
- **DES-04** (done, design 381): `scripts/design/t1.ts`. The scan for a second pattern is in
  `test/scripts/t1.node.test.ts`, with the parser's own tests.
- **DES-05** (done, design 382): `ios/scripts/design-gen` writes `contract.json` and
  `DialedDesignCore/Generated/`. The font table and its check moved to DES-06, and the input
  hashes are in `contract.json` alone.
- **DES-06** (done, #1946): seven static cuts in `ios/App/Resources/Fonts/`, and
  `Typography.swift`. Apple's audit calls four steps clipped that the screenshots show whole;
  `TypeSpecimenTests` names them.
- **DES-09** (done, #1949, design 418): `Motion.swift` holds the moves and the haptics. A test
  run asks for Reduce Motion with `-reduceMotion`.
- **DES-12** (done, design 407): `Forms/` in both design packages. The pressed secondary button
  and a Clear button are a Design ask (#2207).

## Design

### The idiom (D-261)

The app is a native iOS idiom wearing the dialed.run brand, not a port of the web layouts.

- **Brand inside a screen.** Icons, type, colour roles, bracket notation, breathing
  brackets and in-content motion (no springs, no bounce) come from the contracts in
  `design/`.
- **iOS for system chrome.** The app uses the system's tab bar, navigation bars and
  transitions, sheets, alerts, keyboard, scrolling, share sheet, search field and bar
  materials (Liquid Glass). Glass appears only in system chrome, never in content, and the
  brand never tints it. Source: the [Human Interface
  Guidelines](https://developer.apple.com/design/human-interface-guidelines/).
- **Cases in between are Design's** (S-36): the + Add entry point, the bell, navigation
  titles against the brand h1, sheets and detents, confirms against alerts, pull to refresh,
  Dynamic Type caps, the smallest mono size, haptics, and focus against announcements.
- **Where no iOS board exists**, the web board is the truth for a screen's content, copy and
  states (S-37); the iOS primitives and the iOS navigation table decide the layout.
- **Never measure an artboard.** Values come from the contracts (`design/tokens.js`,
  `design/motion.js`, `design/icons.js`, T1 in `design/Theme.dc.html`, and `design/ios.js`
  once Design writes it). Boards give composition, as on the web (`.claude/rules/ui.md`).
- Settled for v1 (S-17, S-34): portrait only; no Increase Contrast variants; no in-app
  haptics switch (haptics follow the system setting); no pixel snapshot baselines.

### How iOS rounds run

A round runs exactly as `.claude/skills/coordinating-a-wave/SKILL.md` describes (§2 "Running
it", the Design rounds bullet): numbering, the work-order format, reading the rulings from
the Design artifact, and writing them to `docs/design-deltas/round-<N>.md`. This file does not
restate it. What is iOS-specific:

- An iOS item is a `Needs Design` issue labelled `platform:ios`, so the Design batch view
  splits web from iOS.
- iOS rounds share the web's round sequence and item numbering. An iOS round may go out
  together with web items, each in its own group.
- iOS boards are drawn 402 wide, in light and dark. New iOS-only values live in a new
  contract file, `design/ios.js`, drawn on a `design/iOS Contract.dc.html` board; a value
  that changes an existing contract goes into that contract.
- Round iOS-1 is DES-03 and round iOS-2 is DES-15. Screens outside the friends cut (D-251)
  get later rounds, one per `ios-v1` wave.

### What carries and what needs a ruling

| Contract                              | Source                                              | On iOS                                                                                                                                                                                                                          |
| ------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colour roles (T1) and fixed roles     | `design/Theme.dc.html` T1                           | Generated, identical values per column. Hover roles become the pressed state only.                                                                                                                                              |
| Grounds (`data-ground="ink"` inverts) | Theme T2; `src/ui/tokens.css`                       | A SwiftUI environment value `Ground` (`.page`, `.inverted`, `.panel`, `.night`); lookup is `(colorScheme, ground) → T1 column`. Never done by overriding `colorScheme`, which would also flip system controls in the block.     |
| Light, dark, theme switch             | Theme T3; `src/ui/ThemeSwitch.tsx`, `ThemeSync.tsx` | SYSTEM / LIGHT / DARK set `preferredColorScheme(nil / .light / .dark)` at the window root, following the account's preference. A cut, no animation.                                                                             |
| Type steps and the mono ramp          | `design/tokens.js` `TYPE`, `MONO`                   | px to pt one for one; each step is `Font.custom(_:size:relativeTo:)`; tracking is em times the scaled size. The `relativeTo` style, the caps, the mono floor and the field step are rulings (DES-03).                           |
| Weights                               | `design/tokens.js` `WEIGHT`; `docs/product.md`      | The two disagree (400/600/700 against 400/600/800). iOS registers static cuts, so it must choose, plus the cut each weight moves to under Bold Text. A ruling before the generator is built.                                    |
| Spacing, heights, radii               | `design/tokens.js` `SPACE`, `HEIGHT`, `RADIUS`      | Spacing carries and does not scale with Dynamic Type. Heights become minimums that grow. `RADIUS.sheet` does not carry (system sheets draw their corners). Square still means statement, not control.                           |
| Measures and breakpoints              | `design/tokens.js` `MEASURE`, `BREAKPOINT`          | Not used in v1 (portrait iPhone). Emitted as data marked iPad-only.                                                                                                                                                             |
| Elevation                             | `design/tokens.js` `ELEVATION`                      | Only on brand-drawn floating surfaces; system floats keep system shadows.                                                                                                                                                       |
| Durations, eases, travel, stagger     | `design/motion.js`                                  | Carry for in-content motion only, as `Animation.timingCurve` with the same control points.                                                                                                                                      |
| The 900 ms breathing loop             | `design/motion.js` `SURFACES` prose only            | Must become a token in `motion.js` so both platforms read one value. A ruling before the generator is built.                                                                                                                    |
| `SURFACES`, `NAV`, `NEVER`            | `design/motion.js`                                  | Tab switch, sheet, navigation and scroll are system chrome and exempt. `NAV` is replaced by an iOS navigation table (push, sheet, full-screen cover, tab change, root swap); "assign by analogy, add the row, flag it" carries. |
| Reduced motion                        | `design/motion.js` `REDUCED_MOTION`                 | Under `accessibilityReduceMotion` every brand move is a 90 ms opacity change, the breathe holds still, digit rolls swap instantly.                                                                                              |
| Icons and foreign marks               | `design/icons.js` `ICONS`, `FOREIGN_MARK_PARTS`     | Each `d` becomes a SwiftUI `Path`, stroked by rendered size with square caps and miter joins. Not SF Symbols: the glyphs are strokes.                                                                                           |
| Bracket notation and mono             | `docs/product.md` §Brand application                | Carries: measured values in mono, in brackets; never a garment name, a username or prose; no mono or brackets in error copy. The brackets are hidden from VoiceOver; the label is the value alone.                              |
| Accessibility contract                | `design/Accessibility Contract.dc.html`             | Every rule maps (below). Its Dynamic Type entry is marked "NOT DECIDED HERE"; iOS-1 asks for it first.                                                                                                                          |
| Forms and failure                     | `docs/product.md` §Forms & failure                  | Content rules carry. The client pre-check comes from constraints generated from the OpenAPI spec, or is server-only.                                                                                                            |
| Voice and lexicon                     | `docs/product.md` §Lexicon                          | Every string, including purpose strings, notification bodies and alert titles.                                                                                                                                                  |

Accessibility on iOS, rule by rule from the contract: hue never alone (watch red swipe
actions and red tab badges); contrast measured over the generated palette; 44 pt targets
through `contentShape` and `frame(minWidth:minHeight:)`; one h1 per screen with
`.accessibilityHeading(.h1)`; native roles (`Toggle`, `Picker`, `Button`, never
`onTapGesture` as an action); focus drawn by the system, with order and moves through
`AccessibilityFocusState`; never disabled in content (a guard in the action, breathing
brackets in flight); one polite announcement per screen through a `StatusAnnouncer`; every
graphic has words.

### Token pipeline

**Generate, do not port.** Every iOS design value is produced from the same `design/` files
the web reads, so the drift check is "regenerating changes nothing". The web's own index of
what may be typed stays `src/styles.css`'s `@theme inline` block over `src/ui/tokens.css`, a
hand port pinned by `test/ui/tokens.dom.test.tsx`; the iOS generator does not read the web's
CSS.

```
scripts/design/t1.ts                    # new: the one T1 parser (DES-04)
scripts/design/ios-design-gen.ts        # new: the generator, run with tsx (DES-05)
ios/scripts/design-gen                  # new: shell wrapper; --check, --report-provisional
ios/DesignContract/
  provisional.json                      # iOS-only guesses until design/ios.js rules them
  contract.json                         # canonical JSON of every generated value
  unused.txt  icons-allowlist.txt
ios/Packages/DialedDesignCore/          # pure, builds on macOS, under D-258's bar
  Sources/DialedDesignCore/Generated/   # Type, Space, Height, Radius, Elevation, Palette,
                                        # Motion, Icons, Fonts, IOSContract (.swift)
ios/Packages/DialedDesignSystem/        # iOS-only views and primitives
ios/App/Resources/Fonts/  Colors.xcassets/  Icons.xcassets/
```

- **Inputs:** `design/tokens.js`, `design/motion.js`, `design/icons.js`, `design/ios.js`
  when present, and `parseT1` over `design/Theme.dc.html`.
- **Provisional values.** An iOS-only value Design has not ruled comes from
  `provisional.json`, with the item that asks for it; `--report-provisional` lists them.
  Round iOS-1's are ruled and in `design/ios.js`, so the list is empty (design 382).
- **Hard failures, no fallback:** the breathe token missing from `design/motion.js`, or a
  `WEIGHT` with no font file.
- **Headers.** Every output starts "generated, do not edit" with the SHA-256 of each input.
- **Package layout** belongs to `05-testing.md` and `06-repo.md` (TEST-02); this file only
  names what goes in it.

### Lint bans

Scope: feature and app code under `ios/`. Excluded: the two design packages, `Generated/`,
and `ios/guardrails/chrome-allowlist.txt`, which Design reviews.

| Ban                                                                                                                                                                                               | Mechanism                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Raw colours (`Color(red:`, `Color(.sRGB`, `Color(hue:`, `Color(white:`, named colours, `UIColor(`, `Color("…")`, system semantic colours in content)                                              | SwiftLint `custom_rules`                                                                       |
| Raw fonts (`.font(.system(`, `Font.system(`, `.font(.custom(`, system text styles)                                                                                                                | SwiftLint `custom_rules`                                                                       |
| Spacing and size literals in `.padding`, `.frame`, `.offset`, `spacing:`, `.position`, `EdgeInsets(`                                                                                              | ast-grep (S-38), with a nearest-call constraint                                                |
| `Image(systemName:`, `systemImage:`                                                                                                                                                               | SwiftLint; exceptions only through the chrome allowlist, checked against `icons-allowlist.txt` |
| `ProgressView(`; `.refreshable` outside where the pull-to-refresh ruling allows                                                                                                                   | SwiftLint                                                                                      |
| `.disabled(` in content                                                                                                                                                                           | SwiftLint; chrome allowlist for toolbar buttons if Design confirms                             |
| Animation outside `Motion`: bare `withAnimation {`, `.spring`, `.bouncy`, `.snappy`, `.smooth`, `.easeIn`, `.easeOut`, `.easeInOut`, `.linear(`, `.symbolEffect(.bounce`, `matchedGeometryEffect` | SwiftLint for names; ast-grep for `withAnimation` whose argument is not a `Motion` call        |
| `onTapGesture` as an action                                                                                                                                                                       | SwiftLint, short allowlist                                                                     |
| Feature code setting a `dr                                                                                                                                                                        | ` accessibility identifier (reserved for primitives)                                           | ast-grep |
| Hand edits to `Generated/`                                                                                                                                                                        | Vitest text scan of the header SHA, plus the regenerate check                                  |

Runtime checks cover what lint cannot: unlabelled icon buttons and images
(`performAccessibilityAudit`), more than one h1 or announcer per screen, mono used for prose.
The lexicon gate over the string catalog is TEST-04's.

### Primitives before feature lanes

Feature lanes compose only these, plus tokens and bracket text.

| Primitive                                                                                                                                                                                                          | Web counterpart                                                                       | Package          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ---------------- |
| Generated tokens, `Typography`, `Role` / `Ground` resolver, `Theme`                                                                                                                                                | `tokens.css`, `fonts.css`, `ink.css`                                                  | DES-05 to DES-07 |
| `Icon(name:size:)`, template images                                                                                                                                                                                | `icons.tsx`                                                                           | DES-08           |
| `Motion`, `.breathe()`, `Haptics`                                                                                                                                                                                  | `motion.css`, `motion.ts`                                                             | DES-09           |
| `MonoText`, `Bracketed`, `RollingDigits`, `.spoken(_:)`, `Heading`, `IconButton(name:label:)`, `Wordmark`, `VerdictMark`, `CoverageMark`, `Skeleton`, `SlowLabel`, `ListSection`, `StatusAnnouncer`, focus helpers | `Mono`, `Bracketed`, `Digits`, `Spoken`, `Wordmark`, `Marks`, `Skeleton`, `SlowLabel` | DES-11           |
| `FormModel`, `FormField`, `SecureFormField`, `FieldMessage`, `ErrorSummary`, `FailureBand`, `SubmitButton`, `ChoiceChips`, `Segmented`, `BrandToggle`, `ControlAction`                                             | `form.tsx`, `use-form-submit.ts`                                                      | DES-12           |
| `Screen`, `AppShell`, `ScreenChrome`, `BellButton`, `BrandSheet`, `ConfirmSheet`, `SheetReceipt`, `PermissionPrimer`                                                                                               | `TabBar`, `PhoneBell`, `Sheet`, `ConfirmSheet`, `SheetReceipt`                        | DES-13           |

Anything else is built by the screen package that first needs it (`08-screens.md`). Nothing
from the Desk is built (D-250).

### Placeholder protocol on iOS

A lane meeting a screen or state with no iOS board builds it from `DialedDesignSystem`
primitives, generated tokens and bracket text only (never a new glyph, SF Symbol, emoji,
colour or font; a text label is always the right placeholder); takes content, copy and
states from the web board; assigns a navigation type by analogy for a new edge, adds the row
and flags it; and opens or extends a `Needs Design` issue labelled `platform:ios`, listed
under "Design deltas" in the PR body. Lanes never wait on Design: they build on the guess,
and a ruling arrives as a regenerate.

## Packages

### DES-03 Round iOS-1: send and import

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** round iOS-1 is answered and imported: `design/ios.js` and
  `design/iOS Contract.dc.html` are in `design/`, the rulings are in
  `docs/design-deltas/round-<N>.md`, and each ruling is relayed to the lanes it touches.
- **Paths:** `design/` (imported boards and contract files);
  `docs/design-deltas/round-<N>.md` (new); `Needs Design` issues labelled `platform:ios`.
- **Depends on:** nothing. Runs in parallel with every foundation.
- **Steps:**
  1. File one issue per item below, numbered as the skill says, labelled `platform:ios`.
  2. Write the work order from those issues, in the skill's format. The NOTICES block carries
     only owner calls already recorded (D-250, D-251, D-261) and nothing else.
  3. When Design answers, import and relay as the skill says. Read each ruling against the
     provisional value and the code before relaying it.
  4. One docs PR lands the imported files and the round's deltas file.
- **Items, in this order** (each says what is built and the guess, then "Ask:"):
  Every item is ruled except the boards of item 10 that show the website's content. The text of record is `docs/design-deltas/round-72.md`, and the values
  are in `design/ios.js` unless an item says otherwise.
  1. **Weights and Bold Text** (ruled). Archivo 400/600/700. Bold Text moves each up one, to
     600/700/800, and Plex Mono 400 to 500; Archivo Black stays (`BOLD_TEXT`).
  2. **The breathe token** (ruled). `LOOP.breathe` in `design/motion.js`: 900 ms for the whole
     cycle.
  3. **Dynamic Type map and caps** (ruled). The map is `DYNAMIC_TYPE`. Display, title and
     `MONO.lg` stop at AX2; reading text grows to AX5. What stacks from AX1 up is
     `ACCESSIBILITY_LAYOUT`.
  4. **Smallest mono size** (ruled). 11 pt on iOS (`MONO_FLOOR`); the web keeps 10.
  5. **`TYPE.field` on native** (ruled). Stays 16, from `design/tokens.js`.
  6. **Navigation model** (ruled). `NAVIGATION` and `NAVIGATION_NOTES`: push for every web push;
     full-screen cover for Log a run and Add a piece, their steps pushed inside; sheet for every
     web panel; cut for tabs, deep links and notification taps.
  7. **Chrome** (ruled as round 72's items 7a to 7i; the permission primers are 10f). Four
     system tabs and, just above the bar, a wide "+ Log a run" button (round 73, item 26); our own title on tab roots, a small system title on pushed screens; the brand
     `ConfirmSheet` for destructive actions and the system action sheet, never an alert, for
     "Discard what you typed?"; opaque system sheets sized to their content; pull to refresh on
     the feed only; press-and-hold menus on garments, posts and runs from the friends build, no
     row swipes; haptics as `HAPTICS` says; and the keyboard, focus, never-disabled, number and
     icon rules.
  8. **App icon and launch screen** (ruled; for DES-16a). The website's [d] on ink, in both the
     default and dark appearances, as three layers from `public/favicon.svg`; iOS makes the clear
     and tinted ones. The launch screen is `--ground` alone.
  9. **The Health run prompt's notification** (ruled). "What did you wear?" / "Your run is ready
     to log."; "Run ready to log" with previews hidden. No action buttons (S-15), standard sound.
  10. **Boards.** `design/iOS Screens.dc.html`, 402 wide, light and dark. What is particular to
      the iPhone is ruled (round 72's items 10a to 10l). The closet, piece, kit, verdict, Call,
      feed and entry boards are still being ruled; until then the website is the truth (S-37).
- Screens outside the friends cut go to later rounds.
- **Verification:** the round's rulings file parses into item, verdict and answer for every
  item; once DES-05 exists, `ios/scripts/design-gen --check` fails until regenerated and then
  passes, and `--report-provisional` lists only items deferred to iOS-2.
- **Done when:** the round is imported, and every item's issue carries its ruling and is
  closed or moved on.
- **Stop and ask:** the NOTICES wording before sending; a ruling that changes a web contract
  (relay it to the web lanes too); a ruling that contradicts a D-row; a step of the skill's
  import that does not work as written (the fix goes into the skill).

### DES-04 Shared T1 parser (web side)

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** one module reads T1, so the web and the iOS generator read it one way. Today the
  same regex is written twice: `T1_ROW` in `e2e/support/conformance.ts` and in
  `test/ui/contrast.dom.test.tsx`.
- **Paths:** `scripts/design/t1.ts` (new), `e2e/support/conformance.ts`,
  `test/ui/contrast.dom.test.tsx`, `test/scripts/t1.node.test.ts` (new).
- **Depends on:** nothing.
- **Steps:**
  1. Move the regex into `scripts/design/t1.ts` as `parseT1(html)`, returning role, light and
     dark per row.
  2. Switch both callers to import it.
  3. Unit test: every T1 row parses from `design/Theme.dc.html` with both values.
  4. A text-scan test fails if a T1 regex appears outside `t1.ts`.
- **Verification:** `npm test` and the conformance e2e project pass unchanged.
- **Done when:** no T1 regex remains outside `t1.ts`.
- **Stop and ask:** `scripts/` is a protected path; ask for the `owner-approved` label at
  dispatch.

### DES-05 Design contract generator and drift tests

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** every iOS design value is generated from `design/`, and drift fails the build.
- **Paths (all new):** `scripts/design/ios-design-gen.ts`; `ios/scripts/design-gen` (a shell
  wrapper: `06-repo.md` allows no `ios:*` npm scripts); `ios/DesignContract/`
  (`provisional.json`, `contract.json`, `unused.txt`, `icons-allowlist.txt`);
  `ios/Packages/DialedDesignCore/Sources/DialedDesignCore/Generated/*`;
  `ios/Packages/DialedDesignCore/Tests/DialedDesignCoreTests/ContractTests.swift`;
  `test/ios/design-gen.node.test.ts`, `test/ios/design-use-sites.node.test.ts`; a
  generated-header test in `test/architecture/`.
- **Depends on:** DES-04; the weights and breathe rulings (DES-03 items 1 and 2); TEST-02 (the
  iOS package skeleton).
- **Steps:**
  1. Check that `design/tokens.js`, `motion.js` and `icons.js` import under `tsx` with no
     browser globals. The web reads `tokens.js` off disk by regex today; if an import fails,
     stop.
  2. Read the inputs and `parseT1`; emit `contract.json` only; test it.
  3. Emit the Swift files from `contract.json`, each with the input SHA-256 header. Measures
     and breakpoints go under an `IPadOnly` namespace.
  4. Add `provisional.json` with the iOS-1 guesses and `--report-provisional`.
  5. Add the hard failures: no breathe token; a weight with no font file.
  6. Drift tests in three layers: regenerate and diff (`--check`, naming each differing file
     and value); Swift `ContractTests` decoding `contract.json` against every constant; a use-
     site scan failing when a role, step or glyph has no use under `ios/` and is not in
     `unused.txt`.
- **Verification:** `ios/scripts/design-gen --check` exits 0; changing one value in a scratch
  copy of `tokens.js` makes the regenerate test fail naming that value; `swift test --filter
DialedDesignCoreTests` passes on macOS.
- **Done when:** committed outputs regenerate byte-identical and the web tests stay green.
- **Stop and ask:** a contract file that does not import in Node; a T1 role with no dark
  value; the `owner-approved` label for `scripts/` and `test/architecture/`.

### DES-06 Typography and fonts

- **Status:** done.
- **Goal:** fonts are registered, and every type and mono step renders with Dynamic Type,
  tracking from the scaled size, line height, uppercase where the step says, and Bold Text cuts.
- **Paths (new):** `ios/App/Resources/Fonts/` with `SOURCES.md`; the XcodeGen `project.yml`
  `UIAppFonts` key; `DialedDesignSystem/Typography.swift`; tests; a debug specimen screen.
- **Depends on:** DES-05.
- **Steps:**
  1. The app bundles static cuts of Archivo (the ruled weights and their Bold Text cuts),
     Archivo Black, and IBM Plex Mono Regular and Medium, taken from the upstream releases
     (S-38). The web's WOFF2 subsets are not reused. Record each file's source URL and version
     in `SOURCES.md`.
  2. Typography modifiers per step: `Font.custom(_:size:relativeTo:)`, `.lineHeight`,
     `.tracking(em × scaled size)`, `.textCase(.uppercase)` where the step says, and a cut
     switch on `legibilityWeight`.
  3. A specimen screen with every type and mono step.
- **Verification:** every PostScript name resolves; the scaled size at each
  `DynamicTypeSize` follows the generated map and cap (this is also the check on the guessed
  AX sizes); the audit's `.dynamicType` and `.textClipped` on the specimen at the default size,
  and the AX5 checks from `05-testing.md`, in both themes.
- **Done when:** the specimen is clean in light and dark at Large and AX5.
- **Stop and ask:** confirm the licence covers app embedding; an upstream release lacking a
  ruled weight as a static cut.

### DES-07 Colour roles, grounds and theme

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** a `Role` resolver over `(colorScheme, Ground)`, the `.ground(_:)` modifier, theme
  preference plumbing, colour assets, and the contrast test in Swift.
- **Paths (new):** `DialedDesignCore/Palette.swift`, `Ground.swift` (pure);
  `DialedDesignSystem/Theme.swift`; generated `Colors.xcassets` (only `AccentColor` and the
  launch background, with light and dark); `DialedDesignCoreTests/ContrastTests.swift`.
- **Depends on:** DES-05.
- **Steps:**
  1. The pure resolver; then the environment value and modifier.
  2. Port the WCAG ratio test from `test/ui/contrast.dom.test.tsx` for every body-text pair on
     every ground in both themes.
  3. Theme preference at the window root (SYSTEM / LIGHT / DARK), following the account's
     setting.
  4. Elevation on brand floats: a shadow in light, a `--hairline-2` edge in dark; compare it
     side by side with the web in a styling audit.
- **Verification:** every role in all four columns equals `contract.json`; ratios pass; the
  audit's `.contrast` on a specimen.
- **Done when:** an inverted block resolves like `[data-ground="ink"]` in both themes.
- **Stop and ask:** none expected.

### DES-08 Icons: path parser, `Icon` view, template images

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** every glyph in `design/icons.js` renders from its path data with stroke by size;
  system slots get template images.
- **Paths (new):** `DialedDesignCore/Icons/PathParser.swift`; `DialedDesignSystem/Icon.swift`;
  generator additions for `Icons.xcassets`; `ios/scripts/render-icons.swift` (fallback).
- **Depends on:** DES-05.
- **Steps:**
  1. A hand-written SVG path parser in the pure package: M, L, H, V, C, S, Q, T, A, Z,
     absolute and relative, including compact arc flags (`a2 2 0 114 0`).
  2. `Icon(name:size:)` strokes at the width the icon contract gives for the rendered size, so
     the rule holds as Dynamic Type scales icons.
  3. Check on the simulator whether a stroked SVG template image renders correctly in the tab
     bar. If not, render PDFs from the Swift `Path` with `ImageRenderer`.
- **Verification:** the parser at D-258's bar; every glyph inside the 3 to 21 live area; one
  tab bar screenshot reviewed by the owner.
- **Done when:** all glyphs render, and the generator emits the template images.
- **Stop and ask:** neither SVG nor PDF template images render correctly.

### DES-09 Motion and haptics

- **Status:** done.
- **Goal:** the `Motion` API is the only way to animate brand content; Reduce Motion collapses
  it; `.breathe()`, `RollingDigits` support and `Haptics` exist.
- **Paths (new):** `DialedDesignSystem/Motion.swift`, `Breathe.swift`, `Haptics.swift`, tests.
- **Depends on:** DES-05.
- **Steps:**
  1. `Motion` builds `Animation.timingCurve` from the generated durations and control points;
     no system default animation (it is not one of the brand's curves).
  2. Under `accessibilityReduceMotion`, every move is a 90 ms opacity change and the breathe
     holds still.
  3. `Haptics` maps named events to `sensoryFeedback` from the generated table.
- **Verification:** a unit test samples each curve against its control points; every animation
  the API builds is at most 0.4 s and becomes 0.09 s opacity under Reduce Motion; haptic
  events match the table.
- **Done when:** no animation in `DialedDesignSystem` is built outside `Motion`.
- **Stop and ask:** none expected.

### DES-10 iOS design lint pack

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** the lint bans in Design are enforced, each with fixtures.
- **Paths (new):** `ios/.swiftlint.yml` (`custom_rules`), `ios/guardrails/ast-grep/*.yml`,
  `ios/guardrails/fixtures/{bad,good}/*.swift`, `ios/guardrails/chrome-allowlist.txt`, the
  fixture test.
- **Depends on:** DES-05; GR-13 (this repo runs the Swift pack's SwiftLint and ast-grep
  analyzers, guardrails-core 0.23.0).
- **Steps:**
  1. One rule at a time, each with a `bad` and a `good` fixture, in the manner of
     `LINT_FIXTURES` in `design/tokens.js`.
  2. The SF Symbol allowlist check: an allowlisted symbol may not duplicate a brand glyph.
  3. A text-scan test bans inline disables of design rules; tighten a noisy rule instead.
- **Verification:** the fixture test passes; the rule list maps one to one to the table.
- **Done when:** a lane cannot land `.padding(16)`, `Color.red`, `.font(.system(size:))`,
  `Image(systemName:)`, `ProgressView()`, `.disabled(true)` or `withAnimation {}` in feature code.
- **Stop and ask:** a rule whose false positives on `DialedDesignSystem` would need broad
  exclusions; any change to the guardrails config (forbidden zone).

### DES-11 Core content primitives and the announcement measurement

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** the content primitives in the Design table, and a written measurement of
  "announce, then move focus" under VoiceOver.
- **Paths (new):** `DialedDesignSystem/Primitives/*`; UI test host screens; the design doc
  `docs/designs/<NNN>-ios-primitives.md` holding the measurement.
- **Depends on:** DES-06 to DES-09; TEST-05 (the simulator UI harness).
- **Steps:**
  1. `MonoText` and `Bracketed`: measured values only; the brackets hidden from VoiceOver.
  2. `Heading` is the only way to draw a heading style and adds the header trait;
     `IconButton(name:label:)` takes a label with no default.
  3. Primitives set a debug-only identifier `dr|<step>|<role>` for the conformance signature.
  4. Measure whether an announcement followed by a focus move is cut off; file a Design ask
     if it conflicts with the announce-once rule.
  5. Check that `.textCase(.uppercase)` leaves the spoken label in normal case.
- **Verification:** accessibility-tree assertions (labels, traits, hidden brackets); audits
  clean at Large and the AX5 checks clean, in both themes; transcripts committed.
- **Done when:** a specimen exists per primitive and the measurement is written up.
- **Stop and ask:** none; a conflict goes to Design.

### DES-12 Form primitives

- **Status:** done.
- **Goal:** the forms contract on iOS, with the submit state machine in the pure package.
- **Paths (new):** `DialedDesignCore/Forms/FormModel.swift`; `DialedDesignSystem/Forms/*`.
- **Depends on:** DES-11. The error shape it reads exists: API problem details carrying `code`
  and `issues` (`src/lib/contracts/api-v1/`).
- **Steps:**
  1. `FormModel` maps a problem's `issues` to field messages and the summary.
  2. Never disabled: in flight the form is read-only and the button breathes, at a fixed width.
- **Verification:** `FormModel` at D-258's bar; UI tests for the status sentences, focus moves,
  fixed button width and read-only in flight; audits clean.
- **Done when:** a sample form reproduces every rule of `docs/product.md` §Forms & failure.
- **Stop and ask:** none expected.

### DES-13 Scaffold, shell and sheets

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** `Screen`, `AppShell`, `ScreenChrome`, `BellButton`, `BrandSheet`, `ConfirmSheet`,
  `SheetReceipt` and `PermissionPrimer`, built as ruled in iOS-1.
- **Paths (new):** `DialedDesignSystem/Scaffold/*`; the app's composition root.
- **Depends on:** DES-11, DES-12, DES-03 (the chrome rulings and the frame and shell boards).
- **Steps:**
  1. `Screen`: ground, safe areas, `SPACE[5]` gutters from the safe area, one h1, one
     announcer, scroll.
  2. `AppShell` on the system `TabView` with the + Add entry point as ruled.
  3. Sheets: focus to the sheet's heading on open, return focus on close, the swipe-dismiss
     confirm.
  4. Add the placeholder protocol to the iOS rule file (`06-repo.md`), or as an iOS section in
     `.claude/rules/ui.md` until that file exists.
- **Verification:** UI tests for one h1 per screen, Add never current (or never a tab), sheet
  focus, the escape gesture closing a sheet, the tab announced as a tab; a run with Reduce
  Motion on; audits.
- **Done when:** an empty app with every friends tab destination runs with the shell as ruled.
- **Stop and ask:** a ruling that needs brand type in system bars that iOS does not honour.

### DES-14 Conformance, transcripts and styling-audit tooling

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** board-to-build composition compare, accessibility transcripts, and an iOS section
  in the styling audit.
- **Paths:** `ios/UITests/Support/Signature.swift`, `Transcript.swift` (new);
  `e2e/support/conformance.ts` (export the board extractor);
  `scripts/design/ios-conformance-compare.ts` (new); `.claude/skills/styling-audit/SKILL.md`.
- **Depends on:** DES-11, DES-13; TEST-05.
- **Steps:**
  1. Signature: walk the tree, record label, frame origin, step and role per text element,
     grouped by row and ordered by x. The board side reuses the web's extraction, run at the
     board's drawn width. Compare relations, not pixels.
  2. Transcripts (S-34): dump each visited screen's tree under `ios/UITests/Transcripts/` in
     the format `05-testing.md` fixes; committed and diffed in PRs; the `a11y-judgment`
     criteria apply.
  3. Runtime audits on every screen visited, light and dark, at the default size, with the AX5
     checks at the largest size.
  4. The styling-audit iOS section: captures through `xcrun simctl ui` (appearance, content
     size) and `xcrun simctl io … screenshot`, or attachments exported from the result bundle.
     Shots go to the scratchpad, never the repo. Never a gate.
- **Verification:** the tab-shell board and the built shell compare clean; a swapped row fails
  with a readable diff; a capture produces light, dark and AX5 shots.
- **Done when:** conformance runs in CI for every screen with an iOS board.
- **Stop and ask:** the `owner-approved` label for `scripts/`.

### DES-15 Round iOS-2: send and import

- **Status:** open. **Cut:** `friends`. **Phase:** P4.
- **Goal:** round iOS-2 is answered and imported, and no provisional value remains.
- **Paths:** as DES-03.
- **Depends on:** DES-03, and the build's questions from DES-05 to DES-13 so far.
- **Steps:** as DES-03, with one step first: **capture the website's live screen before drawing
  it.** Run the specs that reach the screen with `AUDIT_SHOTS` set (skill `styling-audit`), on
  current `main`, and draw from those shots. A board in `design/` shows what was ruled at the
  time, not what ships now. In round iOS-1 some screens were drawn from old boards and had to be
  ruled twice. The round's content is the questions the friends screens raised while being
  built, filed as `platform:ios` issues. The `ios-v1` screens (onboarding, settings, sign-up,
  account deletion, blocking, the notifications list and the rest) get later rounds, one per
  `ios-v1` wave.
- **Ruled early.** The friends screens' questions were asked on #2143 before the build started
  and ruled on 2026-12-21: `docs/design-deltas/round-73.md`, with the boards
  `design/iOS Screens Corrected.dc.html`, `design/iOS Round 2.dc.html` and
  `design/iOS Round 2 Details.dc.html`. What is left here is the provisional check below, and
  any question the build itself raises.
- **Verification:** `ios/scripts/design-gen --report-provisional` prints nothing after
  regenerating.
- **Done when:** the design entry criterion for friends feature lanes is met.
- **Stop and ask:** as DES-03.

### DES-16a App icon and launch screen

- **Status:** open. **Cut:** `friends`. **Phase:** P6.
- **Goal:** the layered app icon and the launch screen, so the TestFlight build carries them.
- **Paths (new):** the Icon Composer file under `ios/App/Resources/` (check its extension when
  it is made); `project.yml`; the launch background colour asset.
- **Depends on:** DES-03 (the icon and launch-screen rulings); the TestFlight pipeline in
  `03-platform.md` and `06-repo.md` (PLAT-09a, REPO-11).
- **Steps:**
  1. The owner assembles Design's layers in Icon Composer.
  2. The launch screen is a colour asset following light and dark, as ruled.
- **Verification:** the icon in its default, dark, clear and tinted appearances on the
  simulator Home Screen, reviewed by the owner; the launch screen in both themes.
- **Done when:** the assets are committed and the TestFlight build shows them.
- **Stop and ask:** the Icon Composer assembly is the owner's.

### DES-16b App Store screenshot capture

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** a script that captures App Store screenshots from seeded journeys.
- **Paths (new):** `ios/scripts/store-shots.sh`.
- **Depends on:** DES-15 and the later rounds for the screens shown; TEST-08 (seeded journeys).
- **Steps:** capture at the sizes App Store Connect asks for, from seeded data only, in light
  and dark, into the scratchpad on demand.
- **Verification:** each shot's pixel size matches the size App Store Connect lists.
- **Done when:** the script produces a full set on demand.
- **Stop and ask:** App Store copy and which screens are shown (owner wording).
