## Built for shell motion (wave 30, design 368)

**NAV's 620 and 1040 columns** (#1739, #1738), Round 12, built from
`BREAKPOINT.wide` up. Every row's wide columns are `swap`, `panel` or
`cut`, and `cut` exactly where the 390 column cuts, so the router plays
`swap` for every edge that moves and `cut` for the rest. Closet → Garment
detail and Feed / Profile → Post detail now fade at width, as NAV draws
them, instead of playing the phone's push.

**Built on guesses, each waiting on Design:**

- **Design 432** (#1751): NAV's `panel` rows play `swap` at width.
  R54·168.1 and R56·245 withdrew the centred panels at width, so those
  screens render in the one column, and `nav-panel` has no CSS (it would
  be the browser's full-page crossfade).
- **Design 433** (#1754): when a closet filter keeps some tiles and adds
  others (a group to All), the kept tiles travel under the new ones.
  They used to paint over them, so the old first tile was drawn over the
  new one and slid off across the rest. The other reading is that the new
  tiles appear once the kept ones land.

**Closet filter, as the doctrine already says** (#1736): only the
garment tiles move. The Add cell is in no surface of the map. It no
longer slides after a switch, and it is not drawn while every tile on
screen is leaving. A leaving tile now folds all the way: it stopped at
its link's 44px tap target.
