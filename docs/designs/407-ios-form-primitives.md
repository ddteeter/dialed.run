# Design: 407 the iOS form primitives (wave 33, lane 33-ios)

## Problem

DES-12 (#1952). `docs/product.md` §Forms & failure is one contract for every
form. The iOS app needs it as parts that cannot be used wrongly, with what
happens after a submit in a package that `swift test` covers.

## Approach

- **`FormModel` (DialedDesignCore)** is a form between its submits: the marks,
  the failure, whether it is sending, and how the last submit ended.
  `ControlModel` is the same for a control outside a form.
- **`FormStack` (DialedDesignSystem)** draws the list of fixes, the fields, the
  failure band and the button in the contract's order. When a submit ends it
  says one sentence, waits `MotionDuration.instant`, then moves focus.
  `ifItFails` sets the words that open a failure. They are "Nothing saved"
  unless the form saves nothing, as signing in does.
- **The fields** take the scope `FormStack` hands them, so a field outside a
  form does not compile.
- **`ChoiceChips`** is a field of a form. **`Segmented`**, **`BrandToggle`** and
  **`ControlAction`** save at once and need no form.

## Decisions

- **The words are the app's.** A problem's `issues` carry a path and a code and
  no sentence, so the screen gives each field its sentence for a code, from
  `CopyKey`. The web's come from its schema.
- **No check before sending.** The web runs the server's own schema first. The
  app has no copy of it, and a rule written by hand would be a second truth.
- **One fix takes focus itself; two or more give it to the list.** Item 7h says
  a failed submit moves focus to the summary. The contract draws no summary for
  one fix, so with one there is nothing else to move to.
- **Issues that name no field of the form are a failure**, never "0 fields need
  a fix".
- **Read-only while sending.** SwiftUI has no read-only field, and `.disabled`
  drops focus. The field's binding refuses the change. A field keeps showing
  a refused letter until its text changes, so it shows a draft, which is put
  back.
- **The whole box takes a tap.** SwiftUI's field is as tall as its text, too
  small to aim at, so the box behind it moves the keyboard to it.
- **A message is the field's hint as well as text under it**, since iOS has no
  invalid state to say. Hints can be turned off, so the text stays reachable.
- **Return skips a field that is not typed in**, such as a row of chips.

## Not measured yet

Where VoiceOver's focus lands, and whether the move cuts the sentence off, take
ears and an iPhone: design 406's check settles both parts for forms too.

## Tests

`FormModelTests`, `ControlModelTests` and `WrapTests` at the coverage bar;
`FormSpecimenTests` on a simulator, with `DIALED_SPECIMEN=form`. The specimen
prints each sentence the announcer is given, because XCUITest hears nothing.
