# 398: A clean-up keeps a photo still uploading (#2161)

## What was wrong

An upload stores its files in R2, then writes its row. Taking a photo off, or
replacing one, clears every file under the kit's or the piece's prefix that no row
names. Run between an upload's two steps, it deleted the new photo's files, and the
upload then answered that it had worked.

Both paths had it: another photo taken off the same kit, and a Remove or a second
upload on the same piece.

## What changes

A file no row names is kept when all three are so:

- it was put within the hour (`UPLOAD_ENDS_WITHIN_S`; an upload takes seconds);
- no press's key names it (`idempotency_keys`, design 321);
- its kit or piece is still there, and the clean-up is not the account's.

Everything else goes at once, as before. The key is what tells the two cases apart:
an upload writes its key's row in the batch that writes its photo, and that row
outlives the photo. So a photo added and taken off a moment later still leaves
storage straight away, and so does one the Desk removes.

The keys are read before the rows that name live photos. An upload that lands
between the two reads is on its way in the first and live in the second.

**Not chosen.** Naming the removed photo in the debt: two uploads replacing one
photo would each name the same old one, and the first of them would stay. Holding
back every recent file: a photo just taken off would stay until the next clean-up.

## What is left

A clean-up that leaves a file is not finished: it answers `OWED_AGAIN`, so its debt
stays and the daily drain takes the file once the hour is up, if nothing names it.
Without that, two files of a removed photo could have stayed: a second copy of its
upload that died before clearing itself, and one with no key's row (stored before
2026-12-01) put back from the backup within the hour. Those go at that drain, not at
once.

An upload that dies with no clean-up after it leaves its files, as it did (R-27).

## Contract touches

Schema, queue messages, bindings, screens: **none**. The clean-up reads the keys only
when a file was put within the hour, and the kit only when one of those has no key.

## Test plan

All vitest, `worker`.

- `test/feed/photos.test.ts`, `test/closet/photos.test.ts`: the race made on purpose,
  by taking a photo off (or sending a second) from inside the upload's own put. Each
  fails without the fix. A kit retracted mid-upload still leaves no file.
- `test/ops/outbox.test.ts`: each of the three conditions alone, for both; a debt that
  left a file stays, and the drain settles it.
- `test/safety/files-left-for-the-drain.test.ts`: both files above go at a later drain
  after the Desk's Remove or Quarantine, and one whose upload finished is kept.
- Fixtures that store a photo by hand now write its key too, as an upload does.

## Issues

- Closes #2161.
