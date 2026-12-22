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
- **iOS-1 item 3 · ruled (owner, 2026-12-21).** Each step scales with an
  Apple text style (`DYNAMIC_TYPE` in `design/ios.js`). Reading text grows
  to AX5. Display, title and `MONO.lg` stop at AX2, not at the work order's
  xxxLarge: there a title at AX5 is 30.5 pt over 49 pt body text. From AX1
  up the verdict scale is five full-width rows, the closet is one column,
  rows stack, chips wrap and buttons go full width.
- **iOS-1 item 4 · ruled (owner, 2026-12-21).** The smallest mono size is
  11 pt on iPhone, Apple's minimum (`MONO_FLOOR`). The web keeps 10 px.
- **iOS-1 item 5 · ruled (owner, 2026-12-21).** `TYPE.field` stays 16.

**Navigation**

- **iOS-1 item 6 · ruled (owner, 2026-12-21).** Log a run and Add a piece
  open full screen and close only by Cancel or by finishing; their steps are
  pushes inside. Web pushes are pushes, web panels are sheets, tabs cut,
  signing in or out swaps the root, and a deep link or notification tap cuts
  to its screen with the tab's root behind it (`NAVIGATION`). Confirms are
  item 7's.

**Chrome**

- **iOS-1 item 7a · ruled (owner, 2026-12-21).** Four system tabs, Feed,
  Closet, Call and You, with our glyphs. Log a run is a separate round glass
  "+" button beside the bar, never a tab, and VoiceOver says "Log a run".
  The current tab is marked in ink, tabs carry no red system badge, and the
  bar does not minimise on scroll.
- **iOS-1 item 7b · ruled (owner, 2026-12-21).** A tab's first screen has our
  own title with the bell beside it, no system title and no large title. The
  bell is a toolbar button with our pink count. A pushed screen has the
  system Back button and a small system title. The wordmark is on signed-out
  screens only.
- **iOS-1 item 7c · ruled (owner, 2026-12-21).** Retire and delete ask in our
  own confirm sheet. Closing a form with unsaved input asks "Discard what
  you typed?" in the system action sheet, not the alert the work order
  guessed; with nothing typed, nothing is asked.
- **iOS-1 item 7d · ruled (owner, 2026-12-21).** Haptics: selection on each
  verdict choice, success on verdict lock and on run logged, felt once when
  both land together, and none on navigation (`HAPTICS` in `design/ios.js`).
- **iOS-1 item 7e · ruled (owner, 2026-12-21).** Pull to refresh is on the
  feed only, with the system spinner: the one exception to "no spinners".
- **iOS-1 item 7f · ruled (owner, 2026-12-21).** Sheets are the system's,
  with its corners and grabber, filled with opaque `--panel`, not glass. A
  short one is as tall as its content; a longer one (a picker, the report
  form) opens at half height and drags to full. `RADIUS.sheet` is not used.
- **iOS-1 item 7g · ruled (owner, 2026-12-21).** Press and hold on a garment,
  a post or a run opens a context menu, from the friends build on. The work
  order guessed none. The menu repeats actions already on that item's own
  screen, a destructive one last and still through the confirm sheet, and an
  action the build does not have is left out, not dimmed. No row swipes.
- **iOS-1 item 7h · ruled (owner, 2026-12-21).** Return moves to the next
  field and submits on the last. A failed submit moves focus to the error
  summary; a success is one announcement, and focus stays. Buttons in content
  are never disabled. Changing numbers use the system numeric transition, an
  instant swap under Reduce Motion. Glyphs in content are ours; system
  symbols appear only in parts iOS draws itself.
- **iOS-1 item 7i · ruled (owner, 2026-12-21).** What 7a to 7h left open,
  found by reading them against Apple's guidelines:
  - A notification tap or deep link that would leave a form with typed input
    asks "Discard what you typed?" first. Discard goes on to the new screen,
    Keep editing stays.
  - When the action can't be undone, such as deleting an entry, the confirm
    sheet fills the keep button and outlines the action. Retire keeps the
    action filled. iPhone only; the web's sheet is unchanged.
  - The feed also reloads by itself when the runner returns to the app or the
    Feed tab and it is more than 5 minutes old, keeping their place
    (`FEED_STALE_MINUTES` in `design/ios.js`).
  - Discard in the action sheet, and a destructive item in a context menu,
    have the system destructive role, so iOS colours them. Our own sheets and
    screens gain no red.
  - The grabber shows only on a sheet that can be resized.
  - The return key reads Next, then the form's action on the last field.
- **Still open in item 7:** the permission primers for Health and
  notifications, drawn with item 10's Health boards.
