# Design: 464 the wording the owner accepted

> Wave 34. The owner read every sentence the website says against a new voice and
> accepted a list of changes on 2026-12-24, with no edits. This branch builds the
> list, on top of design 463's. It also builds #2299, #2300 and #2301, whose
> answers are on the list.

## Problem

The app's sentences were written by many lanes over four months. They name one
thing three ways (outfit and kit, handle and username, sign in and log in), use
our words where a runner has their own ("this band"), and in places say something
that is no longer true. The owner's read settled each one.

## Approach

**The voice.** Seven rules, the owner's, now in `docs/product.md` beside the
lexicon they extend. The lexicon's own entries change where one name is now the
only name: kit, username, log in.

**The list.** Each accepted item is a sentence as it reads now and as it should
read, with the places it is written and the tests that pin it. The build is
mechanical for most of them: an exact replacement in the source and in every
vitest file and e2e spec that asserts the sentence. The replacements were
prepared as lists, each checked against the files before anything was written
(every old text must occur exactly as many times as the list says), and applied
by one script. The lists and the script are not in the repo: they are made from
the owner's review page, which is not published.

**What a replacement may touch.** User-facing words only. No wire value, API
field, route, column, enum value, test id or identifier changes, even where it
holds an old word: the stored colour is still `grey`, a runner's `username`
column was always that, and `/auth/login` was always that. A comment changes only
where it quotes the screen.

**What is left alone.**

- The Terms, the privacy policy and the other policies. They get their own
  review, and the owner approves each change to them.
- `ios/`. The app's copy follows later. A sentence the app receives through
  `/v1` is not changed here unless nothing on the app's side pins it.
- A sentence that uses an old word and is not on the list. Those are listed for
  the owner, not guessed.
- The screen-reader transcripts under `e2e/transcripts/`, which a browser run
  regenerates before this ships.

**Items that need code.** Fifteen items change what a screen does, not only what
it says, and three more are this lane's open bugs:

- #2299: a failed Accept on the Terms prompt says "Your connection dropped." and
  no more.
- #2300: a borrowed Call with other runners behind it counts nothing, as the one
  with none behind it already does.
- #2301: the desk side card's heading drops the rain word; its rows stay matched
  on the temperature band. A design delta, since the board draws the word.

Each of these is its own commit with its own failing-first test.

## Contract touches

None intended. No schema change, binding or queue message.

## Test plan

Vitest: every changed sentence's pins change with it, and the touched test files
run before each commit. `test/architecture` and `test/lib` run in full at the
end, since the copy scans live there. The e2e specs are edited with the sources
and run in the browser slot, where the transcripts are regenerated.

## Issues

Closes #2299, #2300, #2301.

## Open questions

- The sentences with an old word that the list does not cover (kept by the
  coordinator for the owner).
