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
- The permission primers for Health and notifications are item 10f.

**The friends screens: what is particular to the iPhone** (`design/iOS Screens.dc.html`)

These rulings are about how the iPhone app behaves. The content of the
closet, piece, kit, verdict, Call, feed and entry screens is the website's,
and their boards are still being ruled (#1943). Until then the website is the
truth for them (S-37).

- **iOS-1 item 10a · ruled (owner, 2026-12-21).** Log in has one line under
  the wordmark: "Log what you wore. Know what to wear next." "Privacy
  policy" is at the foot, and again as the last row of the You tab. Both
  open the web. The friends build has no Google button.
- **iOS-1 item 10b · ruled (owner, 2026-12-21).** On the Closet, "Add a
  piece" is a text link on the line that counts the pieces, always at the
  top. The web's dashed tile is not used, and the round "+" keeps meaning
  Log a run.
- **iOS-1 item 10d · ruled (owner, 2026-12-21).** Add a piece is full screen
  with Close: paste a link, then check what the page filled, set size and
  colour, and save. "Add by hand" and "Paste several links" open the web. If
  the page can't be read, the app says "We couldn't read that page. Fill in
  what you know." and opens the same form empty, with the link kept.
- **iOS-1 item 10e · ruled (owner, 2026-12-21).** Whatever opens the web
  carries a small diagonal arrow (`openWeb` in `design/icons.js`, a new
  glyph) at the end of its row or beside its link, and VoiceOver adds "opens
  the web". The one exception is the Visual Crossing credit, which has an
  underline and no arrow; VoiceOver still says it.
- **iOS-1 item 10f · ruled (owner, 2026-12-21).** The "+" opens Log a run.
  Before Health is set up it offers "Get your runs from Apple Health", with
  Set it up. A page of ours comes before Health's sheet, and another before
  the notification question. Each has one button, Continue, and no way to
  skip, which is Apple's rule for a screen before a permission request.
  Health's page says that a logged run's time, distance and effort are saved
  to dialed.run and that the runner chooses who sees it. It keeps its list
  of what is read, although Apple's sheet lists the same types, because ours
  gives the reasons. After that, the screen lists the runs ready to log, or
  says "No runs to log yet" and where to check the Health setting, since iOS
  never says that reading was refused, with an Open Settings button beside
  the words. Where that button lands, and the path in the words, must be
  checked on a real iPhone. "Enter a run by hand" opens the web. The board
  has the words. Round 73, item 22, changes the list of what is read.
- **iOS-1 item 10g · ruled (owner, 2026-12-21).** A waiting Health run shows
  as one line at the top of the Feed, such as "6.2 mi today is ready to
  log", until it is logged or 12 hours have passed.
- **iOS-1 item 10h · ruled (owner, 2026-12-21).** Kit and verdict each have
  Close at the top right as well as Back, so the runner can leave from any
  step.
- **iOS-1 item 10i · ruled (owner, 2026-12-21).** Noted gains a Done button,
  because the flow covers the tabs that end it on the web. Done and Close
  both return to the tab the runner came from, and Noted never closes by
  itself.
- **iOS-1 item 10k · ruled (owner, 2026-12-21).** The feed and an entry are
  read-only in the friends build, with no Useful button. "Report this entry"
  is the last row and opens the web.
- **iOS-1 item 10l · ruled (owner, 2026-12-21).** An icon that carries
  meaning, such as the arrow, grows with the text beside it (`ICON_SCALING`
  in `design/ios.js`).

**Icon, launch screen and notification** (`design/iOS Screens.dc.html`)

- **iOS-1 item 8 · ruled (owner, 2026-12-21).** The app icon is the
  website's [d] on ink, in both the default and dark appearances. Its layers
  are the ground, the brackets and the letter, from `public/favicon.svg`;
  iOS makes the clear and tinted ones. The launch screen is `--ground`
  alone, following light and dark.
- **iOS-1 item 9 · ruled (owner, 2026-12-21).** The notification after a run
  is titled "What did you wear?", with "Your run is ready to log." below. With
  previews hidden it says "Run ready to log". It has no buttons, plays the
  standard sound, and names nothing about the run. The title keeps its
  sentence case and question mark, against Apple's advice, to match the
  screen it opens.
