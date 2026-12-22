## Answered in round 73 (iOS-2, 2026-12-21)

The second iOS round (#2143), and the friends screens of round iOS-1 (#1943)
ruled again. Those were first drawn from older design boards, so they were
redrawn from captures of the website as it is today. Every ruling here is the
owner's, by dialog, on 2026-12-21, except items 21 and 22 (2026-12-22).

**The rule for all of it:** a friends screen has the website's words, in the
website's order. Each item lists only what differs. Where a board and the
website disagree on anything not listed, the website is right.

**The friends screens** (`design/iOS Screens Corrected.dc.html`)

- **iOS-2 item 1 · Log in.** The line "Log what you wore. Know what to wear
  next.", no Google button in the friends build, only Privacy policy from the
  footer links, and the arrow on what opens the website. A wrong password
  shows the website's "That password doesn't match this email." under the
  field.
- **iOS-2 item 2 · Closet.** The count is the title. "Add a piece" is in words
  beside Sort. One Filter button opens the filters (item 16).
- **iOS-2 item 3 · One piece.** "Piece" is the bar title. Edit, Retire and
  Delete are rows with the arrow, and "Wrong?" opens the website too. The
  first drawing's "Pairs with, when dialed" list is gone.
- **iOS-2 item 4 · Add a piece by link.** Full screen with Close, the system's
  menus, and "Add by hand" and "Paste several links" open the website. A page
  that can't be read opens the same form with "We couldn't read that page.
  Fill in what you know."
- **iOS-2 item 5 · Kit.** The website's black band stays at the top. It is
  part of the page and scrolls with it; Back and Close float on it, and the
  bar has no background or title of its own. No bell or tab bar in the flow.
- **iOS-2 item 6 · Verdict and Noted.** The same black band. Noted has Done.
- **iOS-2 item 7 · The Call.** Only the bell's round button differs. Before 15
  verdicts it is the website's count, with Log a run.
- **iOS-2 item 8 · Feed.** The line for a run waiting to be logged, no Useful
  button, and "Find a runner" opens the website.
- **iOS-2 item 9 · One entry.** "Run" is the bar title, there is no Useful
  button, and "Report this entry" opens the website.
- **iOS-2 item 10 · Photos.** The owner moved adding photos into the friends
  build, for pieces and for a run's kit (up to 4), from the camera or the
  library. Online only; offline states stay in the public version.
  - **10a** Add photo opens the system menu: Take Photo, Choose from Library.
    The camera is Apple's own.
  - **10b** "Check the blur" keeps the website's words, in a sheet with Close
    and no second Cancel. The hints drop file types and keyboard focus. With
    blur off, the photo stays in view; the website hides it.
  - **10c** The camera purpose string is "Take photos of your kit and your
    closet pieces." Take Photo after Don't Allow shows "Camera access is off"
    / "Turn it on in Settings, or choose a photo from your library.", with
    Open Settings, Choose from Library and Cancel.
  - **10d** A failed upload never loses the kit or the piece. The words are the
    website's: "The photo didn't upload. Your kit is attached — press Next to
    try again, or remove the photo to go on." and "Garment saved, photo
    didn't. Try again?"
  - **10e** A saved photo is taken down in the app
    (`design/iOS Round 2 Details.dc.html`, 6). On the runner's own run it is
    the website's button and its "Delete photo 1?" sheet. On a piece, Replace
    and Remove sit under the photo, and Remove asks first, which the website
    does not: "Remove this photo?" / "It comes off this piece. This can't be
    undone.", with Keep it filled and Remove photo outlined (round 72, 7i).

**The app around the screens** (`design/iOS Round 2.dc.html`)

- **iOS-2 item 11 · You.** A short list: Your runs, Your profile, Settings,
  Terms and Privacy policy, each opening the website. Below them, Sign out,
  for this iPhone or for every device, works in the app.
- **iOS-2 item 12 · Signed out in the middle of a form.** A sheet over the
  form: "You were signed out" / "Log in and carry on. What you typed is still
  here." The email is shown and can't be changed, so one runner's draft is
  never saved to another's account. The only other way out is "Not you? Sign
  out", which asks "Sign out?" / "What you typed will be lost." in the
  system's action sheet.
- **iOS-2 item 13 · Something to finish first.** One layout for "Pick a
  username", "Our terms changed", "Finish setting up" and "Keep your
  account?". Each opens its page of the website and is asked again when that
  closes, and each has Sign out.
- **iOS-2 item 14 · Update dialed.run.** The same layout, with one button that
  opens TestFlight and no arrow.
- **iOS-2 item 15 · No connection.** The closet shows its saved copy under
  "Your connection dropped.", with the time of the copy and Try again. The
  Feed and the Call have no copy and show the same words and Try again.

**The smaller pages** (`design/iOS Round 2 Details.dc.html`)

- **iOS-2 item 16 · Closet filters.** Not the website's row of filters: one
  Filter button, with the number of filters on, opens a half-height sheet with
  Group, Works at, Coverage, Retired and Clear filters. Retired is a switch,
  in its own row. Sort is the system menu: Group, Most dialed. When nothing
  matches, the words are the website's.
- **iOS-2 item 17 · Behind the kit and the verdict.** The yellow "Most likely"
  card, a category's full list and "Anything specific?" have the system Back
  button and a bar title.
- **iOS-2 item 18 · The Call's hour and other answers.** "Other time" opens the
  system time picker. "Borrowed call" and "No forecast" have no differences.
- **iOS-2 item 19 · Your conditions.** The friends build can't save a city, so
  the website's city box becomes "Where do you run?" / "Set your city and
  we'll match its weather.", with a "Set your city" button that opens the
  website. "No weather yet" and "Finding weather" have no differences.
- **iOS-2 item 20 · Photos full screen.** As on the website, plus pinch to zoom
  and a swipe down to close.

**Apple Health** (`design/iOS Round 2 Details.dc.html`; owner, 2026-12-22)

- **iOS-2 item 21 · A Health run with no distance.** The runner types it on the
  kit screen, before the kit can be attached. The website's "This run" card,
  which it shows on a computer, sits under the black band with the day, the
  start time, the duration and the conditions, and a field labelled "Distance
  (mi)" or "(km)", in the runner's own unit. The card shows only when Apple
  Health has no distance.
  - The field starts empty and opens the number keyboard, with Done above it.
    Once it is filled, the black band gains the distance, as for any run.
  - Next is never greyed out (round 72, item 7h). With the field empty, Next
    attaches nothing and goes back to the field with the website's "How far did
    you go?". The pieces picked stay.
  - Zero, or more than the website's limit (`RUN_METERS_MAX`), gets the same
    message when the runner leaves the field. The website says it on submit.
    A distance that is only unlikely is accepted, as on the website.
- **iOS-2 item 22 · The page before Health's sheet.** The app also asks to read
  Walking + Running Distance, so the list of what is read changes from round
  72's item 10f. Workouts reads "To spot a finished run, and its time." A new
  line follows it: Distance, "To fill in how far you ran." The rest of the page
  stays. `design/iOS Screens.dc.html` keeps the first list; section 8 of the
  board above is current.
