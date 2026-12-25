# Design: 460 a city typed with "UK" or "D.C."

## Problem

Find can't find "London, UK" or "Washington, D.C." and blames the spelling (#2281).
Found by reading the code.

## Approach

In `src/modules/weather/cities.ts`, a typed country is matched against GeoNames' name
and its ISO codes, and the United Kingdom's are GB and GBR, so "UK" matches nothing. A
typed region loses its full stops as every name does, so "D.C." is compared as "d c"
and never equals the code DC.

- `countryIs` reads "uk" as the code "gb". It is the one country whose everyday
  short form is not its code or name that the issue names; others are not added.
- `readTypedPlace` joins a region or country that is only single letters: "d c" is
  "dc", "u s a" is "usa", "u k" is "uk". The city part is left alone, because its
  key has to equal the one the load wrote.

## Contract touches

- Schema, bindings, queues, crons, new routes: **none**
- Words: none new
- Screens: wherever Find is offered

## Test plan

- `test/weather/cities.test.ts` (`worker`): a British city by "UK", "uk", "U.K." and
  after a region; "Washington, D.C.", alone and before "U.S.A."; a region with one
  single-letter word keeps its space.
- No Playwright spec: a module test reaches it.

## Issues

- Closes: #2281

## Open questions

None.
