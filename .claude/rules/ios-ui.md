---
paths:
  - "ios/Packages/FeatureUI/**"
  - "ios/Packages/DialedDesignSystem/**"
  - "ios/Packages/DialedDesignCore/**"
  - "ios/Packages/_template-ios/**"
  - "ios/**/*.xcassets/**"
---

# iOS screens: tokens, brand, accessibility

Loaded when you touch a view, the design system or an asset catalogue. The
full design is `docs/ios/workplan/07-design.md`. Some rules here have no
lint yet (DES-10, TEST-04, TEST-06 bring it); they hold now.

## What a view is

- A view binds its model, lays out primitives and calls intents. It holds no
  networking, storage, date maths, formatting, validation or literal string.
- Feature views compose `DialedDesignSystem` primitives. A new primitive
  goes in the design system, not in a feature.

## Values come from the contracts

- Colour, type, spacing, motion and icons are generated from the files in
  `design/` (`tokens.js`, `motion.js`, `icons.js`, `ios.js`, and T1 in
  `Theme.dc.html`). Never type a raw colour, font, size or animation, and
  never port a value by hand.
- **Never measure an artboard.** Boards give composition.
- Icons are the brand's own strokes. No SF Symbols and no emoji in content.
- Motion inside a screen has no springs and no bounce. Under Reduce Motion a
  move is an opacity change.
- System chrome (tab bar, navigation, sheets, alerts, share sheet) stays the
  system's. Glass appears only there, and we never tint it.
- Loading is a skeleton at real size or breathing brackets, never a spinner.

## Brackets and mono

A measured value is mono, in brackets, per `docs/product.md`. Never a
garment name, a username, prose or an error. VoiceOver reads the value
alone, without the brackets.

## Accessibility

The contract is `design/Accessibility Contract.dc.html`, and it binds the
app (D-260).

- **Dynamic Type**: every text scales, and wraps rather than truncates. No
  fixed height on text, no line limit. The step map and its caps are
  `DYNAMIC_TYPE` in `design/ios.js`.
- **VoiceOver**: every control and graphic has words. An icon-only button
  takes a label. One h1 per screen, with the header trait. Announce one
  thing once.
- **Targets** are at least 44 by 44 points.
- An action is a `Button`, `Toggle`, `Picker` or `Link`, never
  `onTapGesture`.
- Never `.disabled` on a control in content: guard in the action, and show
  brackets while it works.
- Colour never carries meaning alone.

## No board yet

Build from primitives, tokens and text, with the content, copy and states of
the web board. Never invent a glyph, colour or font; a text label is always
the right placeholder. Open a `Needs Design` issue labelled `platform:ios`,
list it under "Design deltas" in the PR, and don't wait for the ruling.
Before you ask the owner a design question, use the `apple-standards` skill.
