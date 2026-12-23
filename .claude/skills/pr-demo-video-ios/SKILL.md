---
name: pr-demo-video-ios
description: Use when opening a PR that changes anything a user of the iOS app would see — a new or altered screen, or one whose behaviour changed behind an unchanged look. Covers writing a throwaway UI test scoped to the change, recording the lane's simulator while it runs against the seeded local Worker, checking the video for real data, and attaching it to the PR.
---

# PR demo videos for the iOS app

A short recording of **what this PR changed** in the app, for a reviewer who
won't build it. Whether a PR needs one, and why the video is a scratch test
and not the feature's journey, is as skill `pr-demo-video` says. A change to
the website is recorded with that skill; a PR that changes both attaches both.

## Write the scratch test

Write `ios/UITests/Scratch/Scratch<Change>Tests.swift`. The folder is
gitignored, so the test is never committed. Delete it once the video is
attached: the architecture tests read it from disk.

- **Seed straight to the state.** Take a fresh account and its rows from the
  seed server, and launch signed in, as the journeys do
  (`docs/ios/workplan/05-testing.md`, Design section 7). Don't tap through
  screens the PR didn't change.
- **Assert what you show.** Wait for each element before moving on, so the
  recording fails when the screen isn't what the PR says.
- **Hold each screen** about two seconds, so a viewer can read it. A sleep is
  fine here and nowhere else: `ios-uitests.node.test.ts` refuses it while the
  file exists.
- **One test, under a minute.** Light appearance and the default text size,
  unless the change is about another.

## Record

The lane is up (`ios/scripts/lane-up`), and `npm ci` has run, since the Worker
needs it. In the background, because it can wait for a simulator slot:

```bash
ios/scripts/build
ios/scripts/sim boot
ios/scripts/video -- ios/scripts/journeys --only Scratch<Change>Tests
```

Build first, or the video opens with the build: a new scratch test always makes
the last one stale. Don't pass `--fresh`, which shuts the simulator down while
it records.

It prints `VIDEO <file.mp4>`, under `ios/.derived/results/`. It opens on the
home screen while Xcode starts the test, for several seconds. Cut that off,
with the second the app appears:

```bash
ffmpeg -ss <second> -i <file.mp4> <change>.demo.mp4
```

There is no narration and no sound: say in the PR body what each part shows.

A failed test leaves a video too. Attach only one whose run ended
`RESULT journeys passed`. `docs/ios/testing.md` has the commands and exit codes.

## Watch it before you attach it

The attachment is public and permanent (`.claude/rules/publishing.md`).

- Every name, run, photo and place in it is seeded.
- It was recorded on the lane's simulator, never on a phone or a simulator
  signed in to a real Apple or dialed.run account.
- No token, key, TestFlight link or device identifier is on screen.

If any of these fails, record again. Don't crop or blur it.

## Attach

```bash
npm run ship -- --body-file=pr-body.md --attach=<file.mp4>
```

Give a video no alt text. The rest is skill `pr-ready`, §Pushing.
