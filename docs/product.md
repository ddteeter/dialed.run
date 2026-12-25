# dialed.run — Product Spec (v1)

What the app is, which screens ship in v1, and the brand rules every lane
renders under. The hi-fi visual truth lives in `design/*.dc.html`; this doc
maps it to the build. Divergences from those artboards are catalogued in
`docs/design-deltas.md`; the reasoning is in `docs/decisions.md`.

## Thesis

> Every run has an outfit. Log it.

A virtual wardrobe for runners: log what you wore, on which run, in which
weather. V1 is **social-first** — the closet, the log, and a reference feed.
The recommendation ("the call") is the first post-MVP epic; every v1 schema
and surface decision is recommender-ready so it lands without migrations.

Product principles (from the Brand Brief, all still binding):

1. Logging must be cheaper than remembering (pre-fill; correct, don't compose).
2. Weather is never typed by a human (auto from GPS+time; manual is a flagged
   last-resort fallback, excluded from aggregates).
3. Recommend, don't present options (call epic).
4. The feed is reference, not performance ("useful", no follower-count culture).
5. Gear talk stays honest (no commerce in v1 at all).
6. Running on the surface, sport-agnostic underneath (no run-only assumptions
   in the data model; pace-per-mile is a display concern).
7. **The closet is specific things, not categories** (D-26/D-27). A garment is
   ideally a product — "Janji Rover Half-Zip", not "a long sleeve" — because
   products behave differently and because the specific gear is what people
   share. Generic entries are scaffolding with a visible upgrade path, never
   the destination. Brand shows everywhere it exists (text, no logos/links).

## Navigation (v1)

Five tabs — the design's structure, with one v1 substitution:

| Tab    | V1 content                                                           | Screens                         |
| ------ | -------------------------------------------------------------------- | ------------------------------- |
| Feed   | Following + "Your conditions" (E2-lite consensus block)              | E1, E2-lite, D (no comments), H |
| Closet | Grid, condition filters, garment detail, add/edit                    | C, F                            |
| + Add  | Upload file / manual entry → attach kit → verdict                    | A1, A2, A2b, A3                 |
| Call   | **Teaser: the coverage ladder** — "N verdicts until your first call" | new screen (design delta)       |
| You    | Profile, notifications, settings/privacy                             | G, settings (needs design)      |

Onboarding runs once outside the tab bar: O1 (thermal level + location) →
tap-list closet seeding (P2) → **P2.5: name the pieces you actually reach
for** (brand autocomplete + model name, or paste a product link; skippable;
D-27) → "now go run" (P3). O2 (photo capture) and O4 (seed history) are
call-epic screens.

## Screen inventory → lanes

| ID     | Screen                          | V1?     | Lane      | Notes                                                                                                                                                                                                                                                            |
| ------ | ------------------------------- | ------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1     | Calibrate the body              | yes     | 105       | writes thermal_level, city/lat/lng, units                                                                                                                                                                                                                        |
| O2     | Shoot the closet                | no      | call epic | vision capture                                                                                                                                                                                                                                                   |
| O3     | Fill the long tail (tap-list)   | yes     | 105       | cohort-frequency list is static-per-climate v1 (curated lists, not learned); product-link extractor deferred                                                                                                                                                     |
| O4     | Seed the history                | no      | call epic | bulk import cut from v1 (D-13)                                                                                                                                                                                                                                   |
| O5/O6  | First call / ladder             | partial | 105       | ladder ships as the Call-tab teaser; no call                                                                                                                                                                                                                     |
| A1     | Upload & auto-conditions        | yes     | 102       | + indoor flag, manual-temp fallback, dupe warning                                                                                                                                                                                                                |
| A2/A2b | Attach the kit / category sheet | yes     | 104       | pre-fill from nearest-conditions prior entry                                                                                                                                                                                                                     |
| A3     | The verdict                     | yes     | 104       | 5-state + tags + per-item flags; share toggle                                                                                                                                                                                                                    |
| B1/B2  | The call                        | no      | call epic |                                                                                                                                                                                                                                                                  |
| C      | The closet                      | yes     | 101       | condition filters from real verdict data                                                                                                                                                                                                                         |
| D      | Post detail                     | yes¹    | 104       | ¹ no comments (D-04); "try this kit" deferred with kits                                                                                                                                                                                                          |
| E1     | Following feed                  | yes     | 104       |                                                                                                                                                                                                                                                                  |
| E2     | Your conditions                 | lite    | 104       | consensus block only (D-16)                                                                                                                                                                                                                                      |
| F      | Add a piece                     | yes¹    | 101, 318  | ¹ a pasted product link leads, and its read fills the empty fields as it arrives (Design 390.1–390.3); "Add by hand" puts category and type first, then brand autocomplete + name (round 35 #52b; was identity-first, D-27); optional photo; no vision auto-read |
| —      | P2.5 upgrade step               | yes     | 105       | new (D-27); needs design                                                                                                                                                                                                                                         |
| G      | Your profile                    | yes¹    | 104       | ¹ no kits row, no calls-dialed%                                                                                                                                                                                                                                  |
| H      | Someone else's profile          | yes¹    | 104       | ¹ no offset-translation block (needs cohort math)                                                                                                                                                                                                                |
| I      | Discovery                       | no      | post-MVP  | v1: username search + follow-from-posts                                                                                                                                                                                                                          |
| —      | Product enrichment (invisible)  | yes     | 107       | URL → snapshot + extraction ladder; no dedicated screen — results appear as pre-filled, editable fields                                                                                                                                                          |
| J      | Gear gaps                       | no      | post-MVP  |                                                                                                                                                                                                                                                                  |

## The v1 logging loop (the product)

1. **Intake**: drop a GPX/FIT/TCX, or manual entry. Conditions auto-attach
   (design A1). Indoor runs skip conditions. Strava-connected users get a
   reminder notification when they finish a run — the retention hook.
2. **Attach the kit** (A2): pre-filled from the nearest-conditions previous
   entry ("MOST LIKELY · FROM 43° DAMP, AUG 14"); "That's it" is the whole
   interaction on a normal day. Otherwise the condition-filtered picker with
   the A2b category sheet: it filters on the run's feels-like temperature
   and says so ("feels 37° damp", #1256), and a piece in the kit always
   shows on A2, filtered or not (#1257). Optional photos (≤4). Picker chips show brand +
   model where known, category noun where generic (D-28).
3. **Verdict** (A3): one tap on the 5-point scale, optional tags, optional
   per-item flags. The "noted" confirmation shows the updated band count —
   proof the logging did something.
4. **Share**: on by default (per-entry toggle; global default in settings).
   Public entries feed E1/E2 and the in-app consensus aggregates. Published
   anonymous totals (the marketing guides and reports) count private runs too,
   under D-108's conditions, unless the runner opts out. The one opt-out
   covers both: a runner who turns totals off leaves the in-app consensus
   block as well (U2's pool folded in, owner 2026-10-12), and the block
   still works for them.

Target: under 15 seconds from file to logged verdict. Any added step must
justify itself against that number.

## System states (define once in `ui/`, use everywhere)

- **Loading**: chalk skeletons at real content dimensions. No spinners.
- **Offline**: v1 is online-required; failures surface inline with retry
  ("You're offline — dialed needs a connection to log"). No fake queueing.
- **Error**: inline at the point of failure, one retry + one escape. Own it
  plainly; no apology paragraphs, no error codes in the primary line.
- **Stale**: conditions older than 30 min show their age in mono.
- **Permissions**: location denied → manual city entry. Camera denied →
  file-picker upload. Nothing is permission-gated into uselessness.
- **Units**: set from locale at onboarding, changeable in settings. Storage
  is always metric.

## Empty states (from the Flow Map — copy is binding)

- Closet, 0 pieces: "Nothing in here yet. Add the five things you actually
  reach for — the rest can wait." Single CTA.
- Feed, 0 follows: land on Your conditions; Following shows a search prompt.
- Your conditions, no matches: "Nobody near you has logged 8° and windy yet.
  You'll be the first." (Widen the window before declaring empty.)
- Runs, 0 logged: "Drop in a GPX and we'll figure out the weather for you."
  Explain where a GPX comes from.
- Garment, 0 runs: show the attribute-estimated range with [UNTESTED],
  never an empty chart.
- Closet with generic items: quiet nudge — "5 of 8 pieces are still generic.
  Name the ones you reach for." Never a blocking prompt (D-27).

## Brand application (from the Brand Brief — binding for all UI work)

**Tokens** (`src/ui/tokens.css`):

```
--course-pink: #FF2D8A   brand, CTAs, "dialed" state
--hi-viz:      #F5FF3D   the app telling you something (call epic; sparingly in v1)
--split-teal:  #00E0C6   measured conditions, data, social counts
--night-run:   #0B0B0E   ink, hero fields, feed shell
--chalk:       #F4F3EF   surfaces, cards, reading
```

Rules: 60% ink/chalk, 30% one accent, 10% the other two; never three accents
in one viewport. Teal always means measured conditions; yellow always means
the app is telling you something; pink is brand and approval. Ink type on
accents, never chalk on pink/yellow at body sizes. Accents step back wherever
a user photo appears.

**Type**: Archivo Black for display (uppercase, ≤5 words); Archivo 400/600/700
for interface; IBM Plex Mono for every measured value (pace, distance,
weather, timestamps, wear counts) — mono is the tell that a number came from
a sensor, not a person.

**Bracket notation**: bounded, measured values wear square brackets in mono —
`[38–46°]`, `[8 OF 9]`, `[LOW CONFIDENCE]`, `[UNTESTED]`, `[INDOOR]`.
Never a garment name, username, or prose. Brackets are pink only when the
wordmark is the subject; elsewhere they inherit text color. Build `Mono` and
`Bracketed` primitives in `ui/` and use them exclusively — no ad-hoc styling
of measured values. The brackets are drawn, not said: a screen reader
announces the value alone (D-150).

**Wordmark**: `[dialed.run]` lowercase always, including sentence-initial.

**Voice**: declarative, numeric when numbers help, one dry observation max.
Never a hype coach, never a fashion app, never hedging. Words we use: kit,
layer, worked, too warm, conditions, wore, reach for, dial in. Words we
don't: outfit of the day, look, style, curate, fit check, journey, unlock,
optimize.

The voice's rules (owner, 2026-12-24, after a read of every sentence the
website says; design 464):

1. Write it the way you'd say it to a running friend, in American English.
2. Use the normal word: deleted, expired, created.
3. Short is fine, but use whole sentences for anything that went wrong.
4. Use runners' words, not ours: "these temps", not "this band".
5. Clothes don't learn, teach or remember.
6. One name for each thing: kit, piece, username, log in.
7. Say "nothing changed" only when someone might worry that it did.

For whoever rewrites a sentence: don't swap one habit for another. No new
dashes, no jokes, and no "Something went wrong" where the real cause is
known. The copy rules for errors (§6 below) still hold.

**Lexicon** (UI copy; internal identifiers unchanged): the Closet, a Kit,
a Piece, the Call, Verdict (way cold · a bit cold · dialed · a bit warm ·
way warm), Conditions, Mileage. The reaction is **"useful"**. Since the
2026-12-24 read each of these is the only name for its thing:

- **kit**, never outfit or entry, for what a runner wore on a run. The one
  exception is the front page's line "Every run has an outfit.", which stays.
- **piece** for one thing in the closet.
- **username**, never handle.
- **log in** and **log out**, never sign in or sign out. "Sign in with
  Google" is Google's own wording for its button and stays.

The code's names are unchanged: the table is still `outfit_entries`.

## Forms & failure (from the Form Contract — binding for all UI work)

Imported 2026-09-07 with `design/Form Contract.dc.html`. Written because
four lanes shipped four different answers to "the save failed": the
register carried it as R-17, and this closes it.

### 0. The position

A failed submission is not an alarm. It is a **measurement that came back out of
range** — same posture as "you were too cold on this run." The form tells you what
did not happen, marks where the fix is, and stays still while you fix it.

Two failures, two different things:

|               | Field failure                            | Form failure                                |
| ------------- | ---------------------------------------- | ------------------------------------------- |
| Means         | The form is intact; the fix is inside it | Nothing was saved; the fix is not inside it |
| Cause         | zod issue on one or more fields          | Network died, 500, expired session          |
| Marked at     | The fields                               | The submit button                           |
| Fields marked | Yes                                      | **No** — never mark a field for a 500       |
| Recovery      | Edit and re-submit                       | `Try again` re-submits the same values      |

They currently look identical. That is the bug this section closes.

### 1. Where a message renders

Field messages and the summary are **not** an either/or. The rule is by count, so
every implementation lands in the same place:

- **1 field error** → field message only. Focus moves to that field.
- **2+ field errors** → summary block at the top of the form (`Nothing saved.
Three fields need a fix.` + one focus button per field) **and** every field
  message. Focus moves to the summary.
- **Form failure** → the failure band above the submit button. No summary, no
  field marks.

The summary's list items are `<button type="button">`, each focusing its field.
Not anchors — a form is not a document.

#### The screen-reader path (this is the part every lane missed)

Every form renders exactly one `<FormStatus />`: a permanently-mounted
`role="status" aria-live="polite"` region. It is empty until a submit resolves,
then it receives **one sentence, every time, on every outcome**:

| Outcome        | Sentence                                  |
| -------------- | ----------------------------------------- |
| 1 field error  | `Nothing saved. One field needs a fix.`   |
| n field errors | `Nothing saved. {n} fields need a fix.`   |
| Form failure   | `Nothing saved. Your connection dropped.` |
| Success        | `Run logged.`                             |

Then focus moves (field, summary, or the retry button). Announce, then move —
never move without announcing.

A failure's sentence goes on the runner's first input inside that form,
silently: no focus move, and nothing announced about the clearing (owner,
2026-11-06, R-179). Left in place, browse mode met it again on every pass.
The field messages and the summary stay until the field is fixed or the form
is sent again; a success's sentence stays.

Field messages themselves are **not** live regions. They are wired with
`aria-describedby` and the input carries `aria-invalid="true"`. Two live regions
firing at once means one of them is lost.

### 2. What a field error looks like

It is **marked, not reddened**. No new hue enters the palette, and the mark is
never carried by color alone.

- **Input:** border `1px #DCDBD2` → `2px #0B0B0E` (dark surface: `1px #2A2A31` →
  `2px #F4F3EF`). Weight is the signal. The value is never cleared or
  re-formatted.
- **Message:** flush beneath the input, on a `#F5FF3D` band, ink text, 13px
  Archivo, sentence case. Same band on both surfaces.
- **Label:** unchanged. One mark per field.
- **Accent pink `#FF2D8A` is action, not failure.** Never use it for an error.

#### Motion: none

The Motion Doctrine already answers this — _Offline / error: nothing,
deliberately static_, and `NEVER` bans overshoot. So:

- The error does **not** animate in. No fade, no slide, no height transition.
- **No shake.** A shake is a spring wearing a costume.
- The only motion in the failure path is the button leaving its pending state:
  the brackets stop breathing. That is the whole animation budget.

Layout shift is real and accepted: the message pushes content down instantly.
Reserving empty space under every field to avoid it costs more than it saves.

#### Error clears on input, not on blur

`onChange` on a marked field clears that field's error and removes its summary
row immediately, with no re-validation. Nothing stays marked while you are
fixing it. The next submit is the next verdict.

### 3. Client-side pre-validation: yes — same schema, run twice

It exists, and it cannot drift, because **there is only one schema**.

- Every form's rules live in one module under `src/lib/schemas/`, importing
  nothing from `src/server/`. The server function imports it for its trust
  boundary; the form imports the same object for its pre-check. No new
  dependency — zod is already there.
- **A hand-written client rule is a bug.** No `if (!email.includes('@'))` in a
  component, ever. If the client needs a rule, add it to the schema.
- **Error copy lives in the schema**, in zod's `message`. Components never author
  error strings. One rule, one sentence, one place.
- The pre-check runs **on submit only** — not on keystroke, not on blur. It saves
  a round trip; it is not a live critic.
- If the pre-check fails, render exactly as a server field failure and skip the
  request. Identical output, identical code path.
- The server check always runs. It is the gate. The pre-check is a courtesy.

#### Server-only rules

Rules the client physically cannot evaluate stay server-side and surface through
the same field-error path. Keep this list current:

- Garment name uniqueness within a closet
- Ownership of the garment / run being edited
- Session validity and rate limits
- Anything reading another user's data

A server-only rule that returns a field error renders like any other field error.
The user cannot tell which side answered, and should not need to.

### 4. What a form failure looks like

A bordered band directly **above the submit button** — where the eyes already
are, not the top of the form.

- `1px solid #0B0B0E` on paper, `1px solid #F4F3EF` on ink. No fill. No yellow —
  yellow means "the fix is here" and it isn't.
- Kicker in `MONO.xs`, ink, caps: `NOTHING SAVED` (design round 30 #1).
- One sentence naming what happened in the user's terms: `Your connection
dropped.` / `Our end failed. Nothing about your run changed.`
- A script that failed to load is neither: `The app needs a reload.` (owner,
  2026-11-29, #1251). On a failed screen (X2) the app reloads once by itself
  and, if that comes back failed too, the band says this with `Reload` in
  place of `Try again`.
- A `Try again` button that re-submits the same values. Values are never cleared
  on a form failure.
- **Never a toast.** A toast takes the retry with it when it leaves.
- Static, per the doctrine. A broken connection should not feel alive.

Session expiry is the one exception to "stay put": every signed-in form routes
to sign-in carrying its page and the runner's email, and Log in returns to the
page as a fresh form. What was typed is not kept, and Au7's notice says so
(D-155).

### 5. Submitting: the button

- **Never the `disabled` attribute.** Disabled buttons drop focus and stop
  announcing. Use `aria-disabled="true"` + `aria-busy="true"` and a re-entry
  guard in the handler. Double-submit is prevented in the handler, not the DOM.
- **Pending lasts until the page has gone, or the form is done.** A success
  that navigates keeps the button pending until the next page is up, and one
  that stays comes to rest once its aftermath settles (owner, 2026-11-28,
  #1254). A form's `onSuccess` returns its navigation so the hook can wait on
  it.
- **The button does not resize.** Idle and pending labels are stacked in one
  grid cell, so width is fixed by the longer label.
- **Pending = breathing brackets flanking the label** (`[ Logging ]`, 900ms
  opacity loop) — the product's one waiting device. No spinner, ever. The
  brackets are the device; the label text stays plain, since bracket _notation_
  is reserved for measured values.
- **Inputs go `readOnly` while in flight, never `disabled`** — keeps focus,
  keeps the value announced.
- Label pairs are fixed. Verb, no ellipsis, no "Please wait":

| Idle            | Pending    |
| --------------- | ---------- |
| `Log run`       | `Logging`  |
| `Save`          | `Saving`   |
| `Add to closet` | `Adding`   |
| `Retire`        | `Retiring` |
| `Send`          | `Sending`  |

- On success the button returns to idle and the **screen** moves on. No green
  check state, no success toast on a form that navigates.

### 6. Copy rules for errors

- Name the fix, not the rule. `Pick a temperature between -40 and 140.` — not
  `Value out of range.`
- One sentence, under ten words, sentence case, ends in a period.
- Banned: `please`, `invalid`, `error`, `oops`, exclamation marks, and any
  reference to a field being "required" in the abstract — say what to put in it.
- **No mono, no brackets in error copy** — including the numbers inside it.
  Bracket/mono notation marks measured values in the product's own voice; an
  error sentence is prose.
- The lexicon holds: **useful**, never **like**.

### 7. The primitive

`src/ui/FormField.tsx` ships the whole contract: `useFormSubmit`, `FormField`,
`FormStatus`, `FormErrorSummary`, `FormFailureBand`, `SubmitButton`. A form that
uses them cannot get this wrong; a form that hand-rolls any of them is a review
failure. Rendered spec: `Form Contract.dc.html`.

## Launch posture

Dogfood privately with invited runners as soon as lanes land: sign-up needs
an invite code (decision D-39), and codes come from the Desk. Public sign-ups
open at the stage 2 gate (`docs/launch/deployment-plan.md` §11), which
includes deciding CSAM coverage for public content; the dashboard's scanning
tool sees nothing while photos stay private behind sign-in (decision D-69).
Launch narrow — seed one or two cities so the
conditions consensus (and later the cohort prior) has density; this is an
ops/marketing decision the code doesn't depend on.
