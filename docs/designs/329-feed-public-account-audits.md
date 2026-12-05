# Design: 329 feed, public pages, notifications and account audits (wave 26, lane 26c)

## Problem

The 2026-11-26 a11y-judgment audit and the third styling re-run left
findings on the feed (E1, D, E2, G, H, search), the public pages
(`/@handle`, `/kit`, the not-public page), M, and Account and Settings.
This lane fixes both kinds on those screens: #1119, #1120, #1138, FEED-01
of #1139, 361.2, 361.4 and 361.5 of #1141, and this area's bullets of
#1123–#1128. Re-read on main e622d5e30: every finding still stands.

## Approach

| item           | change                                                                                                                                                                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #1119          | `HIDDEN_WHILE_WE_CHECK.detail` drops "edit" until #405 (wording: owner).                                                                                                                                                                                                                                                        |
| #1120          | `useControlAction` takes an optional `succeeded` sentence and sets it in `status` before `onSuccess` ("announce, then move"). `MarkAllRow` says it and moves focus to the count line (`tabIndex={-1}`), which stays when the button leaves.                                                                                     |
| #1125 Follow   | `useFollowToggle` takes the handle and says the success sentence through the same option.                                                                                                                                                                                                                                       |
| #1125 Show all | `aria-describedby={group.id}` on each "Show all #".                                                                                                                                                                                                                                                                             |
| #1123          | The owner's rule (2026-12-03): where the status region is the announcement, the drawn copy is `aria-hidden`. CityFinder's field message and "Weather for …" stay as `aria-describedby` targets, which a hidden element still serves. RunnerSearch's "No runner called" paragraph is hidden. CityFinder is shared with O1 (26a). |
| #1124          | The photo counter is hidden in a list of the photos (D's pager, `/kit`'s), where the list says "1 of 2", and is said "Photo 1 of 2" on E1's card. Open source's tallies are said "57 packages" (wording: owner, 2026-12-03).                                                                                                    |
| #1126          | The middle dots on G's counts line and in `COUNT_SUFFIX` are hidden, as `RunRow`'s `Separator` is. The 404 kicker is hidden. `reflowed()` drops MPL's `* … *` frame lines and the leading `#` runs; no licence word changes.                                                                                                    |
| #1127          | D's "Kit" becomes an `h2` and E2's "What they wore" an `h3` under "N runners logged this", both drawn exactly as now.                                                                                                                                                                                                           |
| #1128          | The owner's renames (2026-12-03): the desk glyph and Feed's action are both "Find a runner"; the footer says "Privacy policy"; Settings says "Not counted in totals". "›" stays as is. M's bell is Design 402 (#1507).                                                                                                          |
| #1138          | FEED-02: the eyebrow's separators are `BOUND_SEPARATOR`, with a no-break space in "3 days". FEED-03: `/@handle`'s desk row keeps its 4 gap under the chip. FEED-05: `/kit`'s piece rows put 600 on the name only, so the type word is MONO.xs regular.                                                                          |
| #1139 FEED-01  | `PART_GUTTER` uses `SignedOutFrame`'s `px-5`, one content edge with the bar (R57·263).                                                                                                                                                                                                                                          |
| 361.2          | `BACKS` gains `account`. Email, password and username go back to "‹ Account"; behind on the terms they still go back to the gate.                                                                                                                                                                                               |
| 361.4          | `PublicKitRow` gains `indoor`, read from the run. `/@handle`'s row says INDOOR where the conditions sit, as G, H and D do (`stripConditions`'s rule). Round 62 rules `/@handle` only, so `/kit` is unchanged.                                                                                                                   |
| 361.5          | One T2 chip, `ui/VerdictChip`, replaces `VerdictBadge` (E1, D, E2's band runs) and PublicFrame's chip: `verdictHue`'s fill everywhere, and the outlined pill goes. E1 and D keep their `verdict-badge` part name.                                                                                                               |

## Contract touches

- Schema changes: **none**. `indoor` is a column `runs` already has. The
  public shapes gain one display field that 361.4 rules.
- New route files: **none**. `src/routes/account/username.tsx` passes the new back.
- New bindings, queues or crons: **none**.
- Screens: E1, D, E2, G, H, M, `/feed/search`, `/@handle`, `/kit`, the not-public page, `/open-source`, U1 sub-pages, Account's sub-pages, the signed-out footer.

## Test plan

- dom tests (vitest `ui`), each written failing first, for every row above:
  the status sentences and the focus move (`use-control-action`,
  `NotificationList`, `Follow`), each `aria-hidden` and `aria-describedby`,
  the headings, the back link's target and label, INDOOR, the chip's
  classes, the bound eyebrow, and the class strings for FEED-03, FEED-05
  and FEED-01.
- `licence-text` unit test (`worker`): the MPL box and Blue Oak's `##` reflow with every word kept.
- `public-profile` worker test: `indoor` read and shaped, and conditions win over it.
- No new e2e spec. The transcripts regenerate through `e2e:ci`, and the
  transcript diff is the a11y evidence, reviewed with skill
  `a11y-judgment`. Conformance specs change only where a selector or a
  look they pin changed (the verdict badge).

## Issues

- Closes: #1119, #1120, #1138 (all three are this lane's), and #1141 or
  #1139 if this is the last lane on them.
- Part of: #1123, #1124, #1125, #1126, #1127, #1128, #1139, #1141.
- Opens: anything a ruling leaves open (M's bell, below).

## Open questions

All answered (2026-12-03):

- **361.5's "headline (G, H)"**: G and H show no verdict at TYPE.display,
  so this is Design 401 (#1506). G and H's rows keep R55·210's T2 word;
  only the chip changed.
- **M's bell** (#1128): Design 402 (#1507). Nothing is built for it.
- **CityFinder's failure band** (#1123): 26d's bands take `isHeard`.
  Whichever of this PR and 26d's audit PR merges later wires the
  lookup-failed band; the PR body says which.
- **Wording**: the owner answered every proposal in one dialog; the rows
  above carry the answers.
