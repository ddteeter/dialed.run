# Design: 382 the iOS design contract (wave 33, lane 33-ios)

## Problem

The app draws with the web's type, colour, motion and glyphs, and D-261 has
every value come from the contracts in `design/`. DES-05 (#1945) generates
them, so no Swift file holds a value somebody typed and a changed contract
fails the build. DES-06 to DES-09 (#1946 to #1949) draw with the result. The
spec is `docs/ios/workplan/07-design.md`.

## Approach

`scripts/design/ios-contract.ts` is one pure function from the contracts'
exports, T1 and the guesses to `ios/DesignContract/contract.json`.
`ios-contract-files.ts` reads and hashes the inputs, and
`ios/scripts/design-gen` is the door from `ios/` (`--check`,
`--report-provisional`). The Swift is then written from `contract.json`
alone.

`scripts/design/ios-swift.ts` writes that Swift, ten files in
`DialedDesignCore`'s `Generated/`.

**Two PRs.** The contract first, with no Swift. The Swift, its
`ContractTests` and the use-site scan follow once Swift may be written here
(D-258).

### Decisions

- **Untyped input, parsed.** `design/*.js` imports in Node as it is. Nothing
  typechecks it, so each export is `unknown` until a zod schema reads it, and
  a contract that changes shape stops the generator at the field.
- **Three colours T1 states in words.** Teal as a surface and ink on an
  accent have no row, and `--hiviz-text`'s light cell is overruled by its own
  note. The generator derives all three from other cells, as
  `src/ui/tokens.css` does, and a test holds the notes to the Theme board.
- **Guesses are marked, not blocking.** `provisional.json` holds a guess,
  with its item, until its ruling lands in `design/ios.js`. It is empty now:
  round iOS-1 ruled them all. It stays for the values later rounds ask for. `design/ios.js` is read strictly: a ruling the generator does
  not know yet stops it, so none goes unused.
- **Ruled already** (owner, 2026-12-21, round 72): items 1 to 7. The weights
  and their Bold Text map, the Dynamic Type map (display, title and `mono-lg`
  stop at AX2), the 11 pt mono floor, the navigation table and the haptics are in
  `design/ios.js`; the breathe loop is `LOOP.breathe` in `design/motion.js`.
  Its 900 ms is the whole cycle, so a SwiftUI animation that autoreverses
  runs 450 ms each way. One action gives one tap: verdict lock and
  run logged together are felt once.
- **Rules in words stay in `design/ios.js`.** The generator reads
  `ACCESSIBILITY_LAYOUT` and `NAVIGATION_NOTES` and copies neither.
- **Left out on purpose:** `MARKETING` (never in-app), `RADIUS.sheet` (the
  system draws a sheet's corners), and the web's `NAV` and `SURFACES`.
  Breakpoints and measures sit under `iPadOnly`.
- Sheet detents are ruled in words (item 7f) and have no value here: a short
  sheet is as tall as its content, a longer one opens at half and drags to
  full.

## Contract touches

- Schema changes: **none**. Routes: none. Bindings, queues, crons: **none**.
- Protected path, for the owner's label: `scripts/`.
- No screens. Nothing in `design/` is edited.

## Test plan

- `test/ios/design-gen.node.test.ts` (vitest, `node`: it reads the disk):
  the committed contract is what `design/` says; a token moved in a scratch
  copy is named with both values; each contract the generator cannot read
  stops it by name; the report lists every guess.
- With the Swift: `ContractTests` decodes `contract.json` against every
  constant, both ways; the committed files are what the contract gives, byte
  for byte, with no other file beside them; and the use-site scan.

## Issues

- Closes: #1945 with the Swift PR; #1946 to #1949 after it.

## Open questions

None.

## The Swift

No new package: `DialedDesignCore` (from `_template-logic`, under the bar) and
`DialedDesignSystem` (from `_template-ios`, exempt). One new edge,
`DialedDesignSystem` on `DialedDesignCore`. `Generated/` is exempt by path.

| issue | public types                                                                                                   | package      |
| ----- | -------------------------------------------------------------------------------------------------------------- | ------------ |
| #1945 | (built) `TypeStep`, `Role`, `Shadow`, `Curve`, `Breathe`, `Glyph`, `HapticEvent`, and generated tables of them | core         |
| #1946 | `FontWeight`, `FontCut`, `FontFamily`; `.typeStep(_:_:)`                                                       | core; system |
| #1947 | `Theme`, `Ground`, `Surface`; `.role(_:)`, `.ground(_:)`, `.lifted(in:)`                                       | core; system |
| #1948 | `PathCommand`, `Glyph.commands()`, `Glyph.strokeWidth(atSize:)`; `Icon(_:size:beside:)`                        | core; system |
| #1949 | `Move`, `MotionPlan`; `.flips`, `.moves`, `.breathes`, `.haptic`, `Arrival`                                    | core; system |

- **The generator writes data, never logic.** Each generated file is a table
  of a type somebody wrote and tested, so the exempt folder has nothing to
  mutate.
- **A name is a constant of its type** (`Role.ink`, `TypeStep.body`,
  `Glyph.feed`), and `all` lists them. The first draft had an enum for each,
  which needs a switch over 83 glyphs to reach a value.
- **The input hashes stay in `contract.json`.** The workplan put them on every
  generated file, so any change in `design/` would touch all ten. The check
  compares the files whole, which a hash on them adds nothing to.
- **`unused.txt` lists the names no screen draws yet**, which is all of them
  today. A name leaves it when it is first used, and the scan fails until it
  does. There is no `icons-allowlist.txt`: item 7h allows no system symbol in
  our own content.
- **Not in Swift:** `navigation` and `foreignMarks`, which no code would read.
- **The generator holds the table of font files**, by PostScript name, and
  stops on a weight no file draws. A test on macOS then opens the bundled files
  and reads each one's own family and weight, so a wrong file under a right
  name fails too.
- **One modifier, `.typeStep(.body, .semibold)`**, not one a step: the step is
  data. A family with no cut at the weight is drawn in its regular one. The
  text-size cap sits outside the modifier that reads the size, so the line
  height and tracking stop growing with the font.
- **The line height is exact points**, the scaled size times the step's ratio,
  as CSS reads it.
- **The specimen is a debug screen**: a Debug build launched with
  `DIALED_SPECIMEN=type` shows it in place of the app.
- **Fonts are upstream's static files**, unmodified, with their licences
  beside them (`ios/App/Resources/Fonts/SOURCES.md`). The owner confirmed
  bundling them on 2026-12-21. Where a person reads those licences is #2141.
- **A `Ground` on a page gives a `Surface`**, which answers every role's colour,
  the edge the block needs, and how it lifts. An inverted block is the other
  column on a light page. On a dark one it keeps the dark column, moves its
  ground to `panel` and takes a hairline (R50·143.1), which the workplan's
  "`data-ground="ink"` inverts" leaves out.
- **Four grounds: page, ink, press and paper.** `night` is the Desk's, which
  the app does not have.
- **A role is a `ShapeStyle`**, `.foregroundStyle(.role(.muted))`, that reads
  the ground and the theme where it is drawn, so no view picks a colour.
- **`Colors.xcassets` holds only what iOS draws without our views**: the launch
  screen, which is `ground`, and the accent of its own controls, which is
  `ink` (item 7a). `design-gen` writes it, and `--check` holds it.
- **No theme preference yet.** The friends build follows the device
  (`08-screens.md`); the setting is FEAT-09b's, with the screen that sets it.
- **`mono-xs` is drawn at 11 points**, the iOS floor (item 4). The generator
  applies it; `contract.json` keeps the web's 10 beside the floor.
- **Reduce Motion is decided in core**, so the 90 ms rule is tested on macOS
  and the view only plays the plan. As on the web, what would travel is in its
  place at once and fades in.
- **Six moves, named for what they do** (`flip`, `arrive`, `leave`, `shift`,
  `collapse`, `payoff`), each the duration and curve `motion.js` gives its
  surfaces. A view names a move and cannot give a time or a curve.
- **A silent haptic plays nothing**, so an event the contract keeps silent can
  be named at its call site like any other.
- **Stroke width** follows `src/ui/icons.tsx`: 2 from 28, 1.75 from 20, else
  1.5, on the glyph's own 24-point square, asked with the size after Dynamic
  Type.
- **The parser reads what the icons use**: M, L, H, V, C, S, A and Z, and only
  arcs of a circle. Q and T, which the workplan lists, are in no glyph, so
  they are an error like any other letter.
- **An icon grows with a named step**, `Icon(.feed, beside: .body)`, to that
  step's cap (`ICON_SCALING`, item 10l), and VoiceOver skips it.
- **Six glyphs are also images**, the four tabs, "+" and the bell, since a
  system bar draws only an image. `design-gen` writes them as template SVGs.
  The Call tab is the `call` glyph, as the ruled board draws it (item 7a);
  the web still draws `verdictPending` there.

Tests, all Swift Testing on macOS unless named:

- #1946: every step's scaled size at each Dynamic Type size follows the map
  and stops at its cap. On a simulator: every font name resolves.
- #1947: every role on every ground in both themes; the WCAG ratios of
  `contrast.dom.test.tsx`.
- #1948: each path command, absolute and relative; compact arc flags; a bad
  path is an error with its position; every glyph parses and
  its line stays on its square.
- #1949: each curve's control points; nothing over 400 ms; every move under
  Reduce Motion is 90 ms of opacity, and the breathe holds still.

`DialedDesignSystem` declares iOS alone since guardrails 0.27.1, so it may use
iOS-only APIs, and `swift test` does not run it: no logic goes there.
