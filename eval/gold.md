# Gold labels for the design-318 eval

`gold.json` holds one entry per URL in `corpus.json`, in the same order. It
is what `eval/arms/score.ts` scores every arm against. This file is the
rubric the labels were written by; the scoring code implements the matching
rules below and nothing else.

## What the labels judge

- **The text the arms are shown, not the live page.** Every label was read
  from `pageTextFor(html)` of the cached page (`eval/pages/`), the same
  text every arm gets. If a fact is on the shop's site but not in that
  text, it is "not stated" here (design 107: check what the model was shown
  first).
- **Two corpus pages no longer hold their product.** The Satisfy URL
  (p05) now redirects to the shop's home page, and the Smartwool crew
  (p12) is a 404 page. Their gold is "not stated" for every field except
  the brand, where the shop's name or an abstention are both right. They
  stay in the corpus as abstention tests.
- **Short facts only.** The repo is public, so a label is a name, an enum
  value or a boolean. The one exception is a composition's `verbatim`, a
  single line of fibre content copied from the page.

## Accepted answers and "not stated"

Every field is a list of accepted answers. `null` in the list means
abstaining is right.

- `[null]` — **gold null**: the page does not support a value. Any answer
  is wrong; only abstaining is right. The report counts these separately.
- `[value]` — the page states it, or states something that settles it
  (below). Abstaining is wrong.
- `[value, null]` — the page implies the value without saying it. Either
  the value or an abstention is right; any other value is wrong.

## Per field

**name.** The product's name as the page titles it. Folded for comparison:
case, accents, ™ ® © and punctuation ignored. An answer is right when it
equals one of the listed names with, optionally, the brand in front and a
listed colourway after (so `Nike Run Lightweight`, `Run Lightweight` and
`Graves PX Shell Jacket 1.0 Black` all pass where listed). A gender prefix
(`Men's`, `M's`) is right only where it is listed as a name, which is
wherever the page's own title carries it.

**brand.** Folded the same way; must equal a listed brand or alias
(`Ciele` / `Ciele Athletics`, `Arc'teryx` / `Arcteryx`).

**category.** One of `garmentCategories`. Always judged from what the
product is; every live product page has one.

**type.** One of the types in `garmentTypesByCategory`. Judged from what
the product is. Where no type fits — full-length track pants and winter
running pants have no type in the contract — gold is `[null]`. A base-layer
bottom that the page calls a tight accepts `tights` or `null`; a down hoody
accepts `jacket` or `null`.

**layer.** Only tops and bottoms have a layer (`layered` in the contract);
every other category is `[null]`.

- Stated on the page ("base layer", "alpine midlayer") → that value.
- A shell, rain or wind jacket → `outer`, as stated or implied.
- A tee, singlet, long-sleeve tee, shorts or tights, worn next to the skin
  → `[base, null]` (implied, not stated).
- Pants "designed to layer over running gear" or described as a shell →
  `[outer, null]`.

**weight.** `light`, `mid` or `heavy`, only from a weight word the page
applies to this garment or its fabric: "lightweight", "featherweight",
"ultralight" → `light`; "midweight", "mid-weight" → `mid`; "heavyweight"
→ `heavy`. Words in reviews, in other products' tiles, and in navigation
do not count. A garment weight in grams is not a weight class. A fabric
weight in gsm with no word is implied: ≤160 gsm `light`, 161–240 `mid`,

> 240 `heavy`, accepted alongside `null`. Where the page says two things
> (Icebreaker's "lightweight" fibre in a "mid-weight fabric" range) both are
> accepted. No weight word and no gsm → `[null]`.

**fabric.** Judged from the main fabric's stated fibres (the body, the
shell, or the first part listed), never from the product name alone:

- `merino` — merino or other wool is at least 70%.
- `synthetic` — synthetic fibres together are at least 70% (polyester,
  nylon/polyamide/PA, elastane/spandex/EL/EA, polyurethane, polypropylene).
- `cotton` — cotton is at least 70%.
- `down` — the garment is insulated with down.
- `blend` — no class reaches 70% (47% merino / 53% nylon is `blend`; so is
  59% wool sock).
- No fibres stated → `[null]`.

The arms are told the same thresholds (`FIELD_GUIDE` in
`eval/arms/contract.ts`), so a miss is the model's, not the rubric's.

**windResistant / waterResistant.** `true` where the page says the garment
is windproof / wind-resistant, or waterproof / water-resistant /
water-repellent / DWR. `false` only where the page says it is not; no page
in the corpus does. Nothing said → `[null]`. A page that implies wind
protection without saying it (a headband "for when the wind means
business") → `[true, null]`. The report also shows a lenient score that
counts `false` as right where gold is `[null]`.

**composition.** Gold is `null` when the page text states no fibre
percentages; otherwise a `verbatim` line from the page and the main part's
fibres, each as printed with its percentage. Three scores:

- **fibres** — every gold fibre and every gold percentage (`N%`) appears in
  the arm's verbatim (case and whitespace ignored). Pairing is not checked.
- **comp** (strict) — fibres, and the arm's verbatim is copied from the
  page: with case and whitespace ignored, it is a substring of the page
  text. A paraphrase, a translation (`PA` → `polyamide`) or two separate
  lines joined with new punctuation fail.
- **parts** — the arm's parsed parts hold every gold fibre at its
  percentage, with the corpus's abbreviations and synonyms treated as the
  same fibre (`PA` = nylon = polyamide, `EL`/`EA` = elastane = spandex,
  `WV` = wool = merino).

On a gold-null composition, all three are right only when the arm gives no
verbatim and no parts.
