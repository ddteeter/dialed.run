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

**Two PRs.** The contract first, with no Swift. The Swift files, their
`ContractTests`, the use-site scan with `unused.txt` and
`icons-allowlist.txt`, and the font table follow once Swift may be written
here (D-258).

### Decisions

- **Untyped input, parsed.** `design/*.js` imports in Node as it is. Nothing
  typechecks it, so each export is `unknown` until a zod schema reads it, and
  a contract that changes shape stops the generator at the field.
- **Three colours T1 states in words.** Teal as a surface and ink on an
  accent have no row, and `--hiviz-text`'s light cell is overruled by its own
  note. The generator derives all three from other cells, as
  `src/ui/tokens.css` does, and a test holds the notes to the Theme board.
- **Guesses are marked, not blocking.** `provisional.json` holds round
  iOS-1's guesses, each with its item. The workplan makes a missing breathe
  token a hard failure; the coordinator's call (2026-12-21) is to stand on
  the 900 ms loop `SURFACES` describes, marked, until Design adds the token.
- **A ruling retires its guess.** A `DURATION.breathe` beside the guess, or a
  `design/ios.js`, stops the generator and says what to read and remove.
- **Left out on purpose:** `MARKETING` (never in-app), `RADIUS.sheet` (the
  system draws a sheet's corners), and the web's `NAV` and `SURFACES`.
  Breakpoints and measures sit under `iPadOnly`.
- Sheet detents have no guess in the work order, so none is made up here.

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
  constant, the use-site scan, and a generated-header test.

## Issues

- Closes: #1945 with the Swift PR; #1946 to #1949 after it.
- Waits on round iOS-1 (#1943): items 1 to 4, 6 and 7.

## Open questions (proceeding on the marked guesses)

- Design: the font weights. `design/tokens.js` says 400/600/700 and
  `docs/product.md` 400/600/800; the contract outranks, so 400/600/700 is
  what is generated. Bold Text moves each up one, so `bold` goes to 800,
  which is a cut to bundle only for that.
- Design: the breathe token, and the rest of `--report-provisional`.
