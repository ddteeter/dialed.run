# Design: 413 the iOS photo loader

## Problem

The closet, kit and entry screens show photos that only the signed-in runner
may fetch. They need one way to load a photo with the session, and copies on
disk so that scrolling back does not fetch it again (FEAT-05a, #1973).

## Approach

**`DialedMedia`** is a logic package with one public type to call:

```swift
let loader = PhotoLoader(source: client, folder: caches, clock: clock)
let bytes = try await loader.photo(.piece(id: id, size: .card, version: version))
try await loader.forgetAll()
```

- `PhotoAddress` names a piece's photo or a kit's. The server decides which
  bucket it is in, so the plan's "knows public from private photos" is not
  needed.
- `PhotoSource` is what fetches the bytes. The API client becomes one when
  #1960 merges; tests use their own.
- It throws `PhotoFailure.missing` when there is no photo or it is not this
  runner's to see, `.unavailable` when asking again may work, and
  `CancellationError`.

**How long a copy is shown without asking**

| photo                                    | life                           |
| ---------------------------------------- | ------------------------------ |
| a piece's, with its version              | until the version changes      |
| a piece's, with no version               | never kept                     |
| a kit's                                  | one hour from when it was read |
| any, after the server says 403, 404, 410 | dropped at once                |

With no signal, a copy still inside its life is shown. One past it is not. A
pull to refresh passes `again: true`, which asks the server first.

**Whose copies they are.** `forgetAll()` removes the whole folder. It is called
on every `SessionState` change (signed in, signed out, ended by the server)
before the next screen shows. A photo still on its way when that happens is
neither kept nor shown.

**The folder** is in the app's Caches, which iOS may empty when the phone is
full, so the loader sets no size limit. It is also marked as left out of
backups. File names are hashes, so nothing the server sends names a path.
A copy's age is its file's modification date, so the privacy manifest gives
Apple's reason C617.1, for files in the app's own container.

**The views** are in `DialedDesignSystem`. A screen gives each one a
`PhotoItem`, an id and a closure that loads the bytes, so no view knows the
loader.

- `PhotoSlot`: 4:5 or square. It holds its shape while the photo loads, and
  shows the hatch and "Photo didn't load" when it does not (R55·206, 207).
  Missing and unavailable look the same.
- `PhotoPager`: a run's photos, turned with a swipe. A press opens the one
  shown.
- `PhotoViewer`: the whole screen (R56·249.1), with pinch to zoom and a pull
  down to close (iOS-2 item 20). Zoomed in, a drag moves the photo and neither
  turns the page nor closes. It counts as zoomed from the moment it grows, and
  stops when the fingers let go of one that shrank back: neither waits for the
  bounce. A slot at its foot takes what can be done with the
  photo. The photo does not fly from its thumbnail.

## Contract touches

- Schema, routes, bindings, queues, crons, `/v1`: **none**. No new third-party
  package.

## Test plan

- `PhotoLoaderTests` (macOS), on a real folder: each row of the table, on both
  sides of the hour; a clock that moved back; no signal; everything forgotten,
  also while a photo is on its way; the backup mark; a full disk.
- `PhotoPlaceTests`, `PullToCloseTests` and `PhotoZoomTests` (macOS); `PhotoSpecimenTests`
  (simulator): each photo's name, one that fails, turning, zooming and closing.
- A journey that shows a seeded piece's photo comes with the closet screen.

## Issues

- Part of #1973. The views and the client close it.
- #1970 calls `forgetAll()`, where it swaps the app's root.

## Open questions

- None.
