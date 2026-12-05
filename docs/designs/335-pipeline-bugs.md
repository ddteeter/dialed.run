# Design: 335 pipeline bugs (wave 27, lane 27c)

## Problem

Four background paths miss what their stories promise. They were found by the diagram audits of design 229.

- **#1190** The hourly screening sweep stops at the first photo whose storage read or database write fails. The kit and garment uploads fail on the same error, even though the photo is already saved.
- **#1198** If an import fails again after a Desk Retry, its runner is not told.
- **#1199** The weather retry handles a run twice when a duplicate import points at it.
- **#1205** A Remove, or a removal request's takedown, decides from a read whether a copyright hold keeps its subject. A hold that opens between that read and the batch is ignored, and the held material is deleted.

## Approach

- **#1190: the first fix: catch each photo.** The other fix would weaken the story, and law 5 and the sweep's own doc comment ask for this one.
  - `deferOnFailure(photo, attempt, report)` in `screening.ts` runs one photo's screening. If it throws, it reports the photo's scope and id to Sentry (law 7: ids only) and answers `deferred`.
  - `screenPhoto` runs inside it, so it now never throws, which the comments in both uploads already claim. Both uploads keep their call unchanged and return the saved photo.
  - The sweep runs each `screenOne` (the R2 read and the screening) inside it. A photo that throws is counted `deferred`, is named in the "still pending" line, and is reported. That firing does not send it to `escalateStuck`: a read that threw says nothing about whether the file is there, and a Review row must say `missing_file` or `unscreened`, since only `missing_file` offers Clear photo. The first firing that reads it sends it with the right source. A photo whose read throws every hour stays out of Review, and Sentry has it, by id, each hour (second-model review).
  - Nothing is half-written. The verdict is one batch, and a `held_back` is one insert.
- **#1198: re-raise the notice.** `failImportWrites` uses `notificationRaise` in place of `notificationInsert`. A second failure raises the import's row unread again, with the new sentence and the new time. The `import-failure` guard still decides whether anything lands: a redelivery of the same failure misses the guard, `runGuarded` rolls the batch back, and nothing is raised. The Retry deletes nothing, so `eslint/table-owners.ts` is unchanged.
- **#1199: join only the import that made the run.** `retryPendingWeather` adds `imports.status = 'done'` to its left join. Only one import is `done` for a given run. A `duplicate` import, including one that matched a run typed by hand, adds no row and no creation time.
  - Cost, from `EXPLAIN QUERY PLAN` on the migrated schema: today the read scans all of `runs` (nothing indexes `weather_status`). It also builds an automatic index over all of `imports` (nothing indexes `run_id`). The fix keeps that shape, with a partial automatic index. A correlated subquery would scan `imports` once for each of the 50 rows, so it would cost more. The scans already happen today and this lane does not add them; they are reported to the coordinator for D1 query volume (#565, lane 27b).
- **#1205: the first fix: refuse inside the batch, then record the take-down as held.**
  - `takeDownHoldOf`'s `none` returns the statements its delete must carry. For a Remove or a removal request's takedown, that is `failsWhileHeld(covering(subject))`. It is the same hold set `isKept` reads, and it is the statement the runner's own delete carries. A quarantine carries nothing (D-70), as now.
  - `moderateContent` puts that statement in its batch. If a live hold refuses the batch (`isHeldRefusal`), nothing was written. It then plans once more from the primary. The new plan reads the hold and returns `keep`, and the take-down lands as `keep` does today: its `held_take_downs` row, the hide, the settled Review rows, the audit row, the fingerprint, and the author's notice. No bytes are owed.
  - It plans once more, not in a loop (law 3). A second refusal throws, and the Desk sees an error.
  - If the second plan finds the take-down already recorded, the answer is `already_removed`.
- **One PR.** Each fix is a few lines, and the PR spends one push slot. `--astra` review is required, because #1205 changes what a take-down deletes.
- **Diagrams.**
  - `screening.c4`: upload and sweep notes: a storage or database error is caught for each photo.
  - `removals.c4`: the decision and hold notes: the keep is decided as the batch runs.
  - `import.c4`: `importRecovery` says a failure after a Retry raises the notice again.
  - `weatherStory` holds as written.

## Contract touches

- Schema changes: **none**. New routes, bindings, queues, crons: **none**. Queue messages: unchanged.
- Protected paths: none expected.
- Screens: none. The import-failed bell row shows again, unread.

## Test plan (all vitest `worker`; no e2e: nothing on screen changes)

- `test/safety/retry.test.ts`: R2 rejects one photo of two; the sweep screens the other, counts one `deferred`, names it, and reports it. A day-old photo whose read throws is not sent to the Desk by that firing, and goes as `missing_file` once a read finds no file (`test/safety/stuck-photos.test.ts`). A rejected verdict batch (a trigger refuses `photo_screenings`) is deferred.
- `test/feed/photos.test.ts`, `test/closet` photo tests: a refused verdict batch still answers the saved photo, `pending`, and reports.
- `test/runs/consumer.test.ts` + `writes.test.ts`: fail, read, Retry, fail again. The notice is unread, with the second sentence and a later time. A redelivered failure raises nothing.
- `test/weather/retry.test.ts`: a pending run with a duplicate import is attached once and gets one Gave-up row with the window's tries. The window dates from the `done` import.
- `test/safety/copyright-holds.test.ts` (`racedBy`): a hold opens between a Remove's read and its batch, and between a removal request's read and its batch. The photo and the kit stay stored, with a `held_take_downs` row, no media debt, and `removed`. A quarantine raced the same way still deletes.

## Issues

- Closes: #1190, #1198, #1199, #1205.
- Opens: none yet. The two full scans in #1199 go to the coordinator, who decides whether #565 takes them.

## Open questions

- None that block. Guess: a screening failure reported to Sentry but not to the digest is enough, since the "still pending" line already names the photo.
