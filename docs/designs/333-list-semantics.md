# Design: 333 list semantics, and "Account closed" heard once

## Problem

Safari drops the list role from an `<ol>` or `<ul>` that is styled without
markers, so VoiceOver on Safari reads the items as plain text, with no
"list, 3 items" and no positions (#1544). The fix is `role="list"`, but the
JSX a11y preset refuses it as redundant. Separately, on the sign-in page a
closed account hears "Account closed" twice: once from the notice's
kicker and once from the status region (#1547, the last bullet of #1123).

## Approach

**Lists (D-225, and the owner's answer of 2026-12-05 on #1544).**

- `eslint.config.js`: `jsx-a11y-x/no-redundant-roles` with
  `{ ol: ["list"], ul: ["list"] }`, which D-225 granted.
- Which lists: Tailwind's preflight sets `list-style: none` on every `ol`
  and `ul`, so a list has no markers unless its own class names some.
  Parsed on main: 65 list elements under `src/`, 63 without markers and 2
  with (LegalPage's `list-disc` and `list-decimal`). Keying on `list-none`
  would miss the Call ladder's `sr-only` list, which has no class saying
  `list-none`, and would have to follow the six lists that take their class
  from a constant or a prop.
- The guard is a `lists` group in the primitives' `no-restricted-syntax`
  selectors, which the owner chose (2026-12-05). It reports an `<ol>` or
  `<ul>` without `role="list"` unless its own `className` literal names
  `list-disc` or `list-decimal`. Because it is a selector, the stop gate
  reports a list without the role at its line, in the turn that writes it.
- Sweep: add `role="list"` to all 63 lists. In files another lane is
  changing, the attribute is the only edit.

**Heard once (D-221).** `NoticeBand` gets `isKickerHeard` (default
false), which hides its kicker through `Mono`'s `isUnheard`.
`AccountClosed` always passes it. This is the same argument as
`GoogleBand`'s constant `isHeard`: the notice is drawn only on the sign-in
pages, only while `isClosed`, and `auth-page.tsx` then sets the region to
`CLOSED_SAID` ("Account closed."). The sentence and the appeal lines stay
heard, because the region says only the kicker. The drawn kicker has no
full stop and the said one does; both are the same words.

## Contract touches

- Schema changes needed: **none**
- New route files: none
- New bindings/queues/crons: **none**
- Screens: no visible change. Every screen with a list gains the role;
  Au1 and Au2's closed notice loses its second "Account closed" for a
  reader.
- Protected paths: `eslint.config.js` (the option and the selector) and
  `test/architecture/primitive-restrictions.node.test.ts`, under the
  `owner-approved` label.

## Test plan

- `primitive-restrictions.node.test.ts` (node): the `lists` selector
  reports a literal `list-none` list, a class from a constant or a prop, a
  split attribute line, a bare list, and a role on a child instead of the
  list. It passes `role="list"`, `list-disc`, `list-decimal`, a
  `<summary className="list-none">` and other elements. A further case
  checks that `role="list"` passes `no-redundant-roles` as the config sets
  it.
- `npm run lint` over `src/`: the sweep leaves zero reports.
- `account-closed.dom.test.tsx` (ui): the kicker is drawn and
  `aria-hidden`, and the sentence and appeal lines are not.
- `notice-band.dom.test.tsx` (ui): the other notices keep their kicker
  heard.
- `auth-page.dom.test.tsx` (ui): with the region saying "Account closed.",
  the notice's kicker is hidden, for both the password and the Google
  paths.
- Transcripts: a full both-leg regeneration. The safety journey's
  "Account closed" at line 10 goes. Chromium keeps the list role already,
  so no other transcript should move; any that does is reviewed with
  `a11y-judgment`.

## Issues

- Closes: #1544, #1547.
- Opens: none so far.

## Open questions

None. D-225's text says "a test keeps the role on every `list-none`
list", and the owner's answer widens that to every markerless list. That
is noted for the coordinator's docs pass.
