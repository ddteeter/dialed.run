## Answered in round 72 (iOS-1, opened 2026-12-21)

The first iOS round (#1943). The boards are drawn in a Claude Code session
on the Design artifact, as the page `iOS Contract.dc.html`, and the owner
rules on each item there or in the session. Items carry the numbers of the
work order in `docs/ios/workplan/07-design.md` §DES-03.

**Contract values**

- **iOS-1 item 1 · ruled (owner, 2026-12-21).** Archivo is 400, 600 and 700,
  as `WEIGHT` in `design/tokens.js` and the shipped CSS already say;
  `docs/product.md` said 800 and is corrected. With Bold Text on, Archivo
  moves 400 → 600, 600 → 700 and 700 → 800, and Plex Mono 400 → 500.
  Archivo Black stays. Archivo 800 ships in the app for Bold Text only. The
  map is `BOLD_TEXT` in `design/ios.js`.
- **iOS-1 item 2 · ruled (owner, 2026-12-21).** The breathing brackets take
  900 ms for the whole cycle, 1 to 0.35 opacity and back, linear, as the web
  ships. They hold still under Reduce Motion.
- **The breathe token's home · ruled (owner, 2026-12-21).** One added export,
  `LOOP.breathe`, in `design/motion.js`, by the owner's exception to the
  archive rule. It is not in `DURATION`, which holds one-time moves capped at
  320 ms. Nothing on the web changes.
