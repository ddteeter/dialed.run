# Design: 460 a city typed with "UK" or "D.C.", and saving How you run

## Problem

Two small bugs, both found by reading the code. Find can't find "London, UK" or
"Washington, D.C." and blames the spelling (#2281). In Settings, How you run, a
runner with a saved city who changes only their answer can't save (#2284).

## Approach

**#2281, `src/modules/weather/cities.ts`.** A typed country is matched against
GeoNames' name and its ISO codes, and the United Kingdom's are GB and GBR, so "UK"
matches nothing. A typed region loses its full stops as every name does, so "D.C."
is compared as "d c" and never equals the code DC.

- `countryIs` reads "uk" as the code "gb". It is the one country whose everyday
  short form is not its code or name that the issue names; others are not added.
- `readTypedPlace` joins a region or country that is only single letters: "d c" is
  "dc", "u s a" is "usa", "u k" is "uk". The city part is left alone, because its
  key has to equal the one the load wrote.

**#2284, `src/modules/onboarding/components/CalibrateForm.tsx`.** Settings sends only
what changed, and tells a kept place by it being the same object as `start.place`.
The router shows a page it holds and reads it again behind it, so an open form is
handed a new `start` with an equal place in a new object. The kept place then reads
as changed and is sent with no stamp from Find, which the server refuses. The form
now keeps the `start` it was filled from, and measures changes from that. The same
fix stops it sending back units that were newer in the page read again.

```mermaid
sequenceDiagram
  Runner->>Form: reopens the page (held copy, place A)
  Router->>Form: the page read again (place A, a new object)
  Runner->>Form: changes the answer, Save
  Note over Form: before: A is not the new A, so it is sent unstamped, refused
  Note over Form: after: A is the place it started from, so only the answer is sent
```

## Contract touches

- Schema, bindings, queues, crons, new routes: **none**
- Words: none new
- Screens: O1 and Settings, How you run

## Test plan

- `test/weather/cities.test.ts` (`worker`): a British city by "UK", "uk", "U.K." and
  after a region; "Washington, D.C.", alone and before "U.S.A."; a region with one
  single-letter word keeps its space.
- `test/onboarding/calibrate-form.dom.test.tsx` (`ui`): the page read again under
  the open form, then only the answer changed, sends only the answer; newer units in
  the page read again are not sent back.
- No Playwright spec: a dom test reaches both.

## Issues

- Closes: #2281, #2284

## Open questions

None.
