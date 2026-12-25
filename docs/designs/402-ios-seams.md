# Design: 402 the iOS seams, before three lanes build screens

## Problem

Three lanes will build the friends screens, and every screen adds to the same
files: `ios/project.yml` (which needs the owner's grant), the composition root
and the strings. One PR first makes each lane its own places.

## Approach

**Eight empty packages** from the two templates, for the first three screens
(sign-in, the gates and the closet list): `Features/<Name>` and
`FeatureUI/<Name>FeatureUI` for Auth, Gates and Closet; and the logic packages
`DialedClosetStore` and `DialedMedia`. Each logic package has a placeholder and
its test. No screens.

**Eleven more come with their first screens**: Runs, Log, Feed, Call and Media,
each with its views, and `DialedRunStore`. Making all nineteen now would slow
every gate. Measured on 2026-12-22, two build jobs at low priority:

| one package | from nothing | after a change in `DialedDomain` |
| ----------- | ------------ | -------------------------------- |
| logic       | 12 to 13 s   | 1 to 3 s                         |
| views       | 18 to 20 s   | 2 to 5 s                         |

So nineteen add about 5 minutes to a fresh worktree or a CI run, and up to a
minute otherwise. The Stop gate stops at 4 minutes. Eight add about 2 minutes
and half a minute.

**`project.yml`** lists the eight, plus `DialedAPI`, `DialedOutbox` and
`Dependencies`, which the app reaches through them. It links all but
`Dependencies` to the app, and the three features to the hosted tests, and adds
`NSCameraUsageDescription` (round 73, item 10c).

**Shared Swift**

- `CopyKey` becomes a struct that holds its words. The words are in
  `DialedDomain/Copy/`, one enum per feature whose raw values are the words, and
  one per set no feature owns. As one enum, `CopyKey` would conflict on nearly
  every PR.
- `ScreenID` stays one enum, because the coverage tools read that file.
- `CompositionRoot` keeps the dependencies. Each feature's models are made in
  its own extension file, in `ios/App/Composition/`.

**Photos.** `DialedMedia` holds the loader and its cache. The photo view and the
pager go in `DialedDesignSystem`, taking a closure that loads a photo, since one
feature's views may not import another's. #1973 writes both.

The seed scenarios were split by feature in #2165.

## Contract touches

- Schema, routes, bindings, queues, crons, `/v1`: **none**.
- Owner: the grant for `ios/project.yml` (2026-12-22), which also covers the
  other eleven packages' lines when they come; and the
  `owner-approved` label for `test/architecture/ios-lexicon.node.test.ts`,
  which read one strings file and now reads the folder.

## Test plan

- `ios-package-graph` (node) passes unchanged over the new packages.
- `ios-lexicon` (node) fails on a file with no words and on a case with none.
- `CopyKeyTests` and `PlaceholderModelTests` (macOS).
- The app and its test targets build; the hosted tests pass.

## Issues

- Advances #1970. Closes none.

## Open questions

- None.
