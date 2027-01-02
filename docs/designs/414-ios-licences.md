# Design: 414 the licences of what the iOS app bundles

#2141. The app's fonts came with #2194.

## Problem

The iOS app ships three font families and four Swift packages. Each
licence asks that its notice reach the person holding the copy. The app opens
the website's `/open-source` for this (P-05, S-10), and that page lists only
what the web ships.

## Approach

**The app's list is a file of its own**, `account/open-source-ios.json`, written
by the generator that writes the web's (`scripts/open-source-list.ts`, through
`scripts/open-source/ios.ts`). It is made from `ios/` and the web's font names
alone, so an npm update never changes it, and the workflow that commits the
web's list for Dependabot, which accepts that file's four keys and no more,
stays as it is. It reads:

- **Fonts:** every `.ttf` in `ios/App/Resources/Fonts/`, with the notice from
  the `*-OFL.txt` beside it.
- **Packages:** every pin in `ios/Packages/Dependencies/Package.resolved` and,
  since #1959, in `DialedCrashReporting`'s, transitive ones included. No file means no packages. A pin's text
  is `ios/Packages/Dependencies/Licences/<identity>.txt`, and its NOTICE, if it
  has one, `<identity>-NOTICE.txt`: a Linux build has no SwiftPM checkout to
  read them from. `ios/Tools` only builds the app, so it is not read.
- **A pin with no text throws**, naming every pin that lacks one. So does a
  font with no licence beside it, and a licence the generator does not know.
- **A package that bypasses the pins throws:** one declared in `ios/project.yml`,
  or in the manifest with no resolved file.
- **Every pin counts, linked or not.** A resolved file can pin a package that
  only supports a build or a test. The first one that does gets an exclusion by
  name, with its reason.

**The page joins the two** (`account/terms/open-source.ts`). The app's pieces go
in the existing licence groups, with no label. A font both ship is one row, with
both notices where they differ: Archivo Black's upstream names 2019,
Omnibus-Type, and the web's names 2017, The Archivo Black Project Authors. A
package whose licence words differ from its group's keeps its own, as the web's
do.

**The live page stays true before a release.** `IS_IOS_APP_OUT` in
`account/terms/open-source.ts` is `false`, and the page is then what it is
today. It turns `true`, and deploys, before the first build goes to anyone
outside the team. The app's list is generated and tested either way, so a
missing licence fails when the package is added, not at release.

## Contract touches

- Schema, bindings, routes: **none**. No new words, no new layout.

## Test plan

- node, `test/ios/licences.node.test.ts`: the committed list is what the
  repo's files give; a made-up resolved file with one text missing fails and
  names it; the same file with every text passes; a NOTICE is carried; no
  resolved file is no packages; an unknown licence and a font with no licence
  fail.
- worker, `test/account/open-source.test.ts`: the page leaves the app's pieces
  out until the switch is on; on, they join their groups, a shared font is one
  row with both notices, and a new licence brings its own group and text.

## Issues

- Closes: #2141. Notes on #1967: the upload command refuses while the switch is
  off.

## Open questions

- A font the web does not serve has no display name or project link to read, so
  the generator throws and asks for one. Built when it happens.
