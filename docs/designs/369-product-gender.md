# Design: 369 A product's gender joins its identity

Status: owner's calls taken 2026-12-13; build is wave 30's PR 3 (lane 30a),
after design 364's PR 2. Issue #1757.

## Problem

Products are unique on brand plus cleaned name (D-30). A brand often sells a
men's and a women's cut under one name: Tracksmith's "Van Cortlandt Singlet"
carries no gender in its name, only in its URL and data. So production can
hold one product for both cuts. A women's page then matches it, by rule 2
when the read name has no gender and by the model at high confidence. In
design 364's eval, five women's pages matched a gender-less product at 0.94
to 1.000. Those were wrong matches, and alone they keep both model arms from
passing (`eval/results-364.md`).

The owner ruled (2026-12-10) that a cut the brand names without a gender is
a **different product** from the other cut.

## Approach

### 1. The column

`products.gender`: `men`, `women`, `unisex`, `kids`, or null (none known).
It joins the identity: unique on brand, cleaned name and gender, with null
as its own value (`coalesce(gender, '')`), so a null product and a women's
product of one name are two rows.

**The name no longer carries the gender.** A gender word is taken out of
the name into the column before the name is normalized: "Women's Clifton 11"
is (`clifton 11`, `women`), and the brand's women's page titled "Clifton 11"
under `/womens/` is the same identity. The display `name` keeps what the
brand or the runner wrote.

The words: Men's, Mens, Men, Male, M's; Women's, Womens, Women, Female,
Ladies, W's; Unisex; Kids', Kids, Youth, Boys', Girls', Junior. A word
counts as a whole leading or trailing segment, or a leading word ("Men's
Rover Tee", "Rover Tee | Men's", "Rover Tee - Women's"), never inside a
name ("Women's Day Tee" stays a leading word; "Mensa Tee" is no gender).

### 2. Where a read's gender comes from (owner, call 1)

In order, the first that says one:

1. **The name's words** (§1), after `cleanName`.
2. **The page's data:** JSON-LD `audience.suggestedGender`
   (`male`/`female`/`unisex`) and `audience.suggestedMinAge`/`audienceType`
   naming kids; Shopify's `product.tags` or `product_type` with a gender word.
3. **A gendered URL path segment:** `/mens/`, `/men/`, `/womens/`,
   `/women/`, `/unisex/`, `/kids/`, `/youth/` (whole segments, any case).

If two sources name different genders, the read has none. A read never
changes a product's gender once it has one; a page whose gender differs
from the product's does not agree with it (design 364 call 9), so it
changes nothing.

### 3. Matching

- A product with a gender matches only a read of that gender.
- **None never matches a stated gender** (owner, 2026-12-10): a women's read
  does not match a null product, and a null read does not match a women's
  product. A null read matches a null product as today.
- `unisex` is a stated gender and matches only `unisex`.
- Rule 1 (codes): a code mapped to a product of another gender does not
  answer; the names and gender decide, and the log names the coded product.
- The candidates read for rules 2–4 are the brand's products of the read's
  gender (null with null). The model is never asked across genders.
- `product_match_decisions.facts` gains `gender`.

### 4. A typed save (owner, call 2)

The closet form gains a **gender** choice: men's, women's, unisex, kids', or
none. It is the product's gender when the save makes or finds one. A typed
name's gender word fills the choice when the runner leaves it at none. This
is an undesigned surface: a Design ask (§Issues), built to the placeholder
protocol until Design answers (a `select` with the existing form
primitives, after the model name).

`garmentSchema` gains `gender` as an optional field on every category; the
garment keeps the runner's choice, so an edit shows it and a later product
link read cannot overwrite it.

### 5. Existing rows (owner, call 3)

A backfill, once, re-runnable (law 1):

- A product whose name has a gender word gets that gender and its
  normalized name without the word.
- **Every other product gets `men`** (owner, 2026-12-13: the owner is the
  only user, and every product in the database is a men's cut).
- No garment moves; garments keep their product.
- A backfill that would make two rows one identity (a "Men's Rover Tee" and
  a "Rover Tee", both now `men`) leaves the second as it is and logs it; the
  merge is #392's.

Garments' own `gender` is filled from their product's.

### 6. Migrations: expand, then contract (owner, call 4)

Production is deployed, so the index change is two deploys:

- **Expand (PR 3):** `products.gender` (nullable), `wardrobe_items.gender`
  (nullable), and a unique index `products_brand_name_gender` on
  (`brand_id`, `normalized_name`, `coalesce(gender, '')`). The old
  `products_brand_name` stays. Code writes and matches on gender, and
  creates with the new index as its conflict target; while the old index
  stands, a second cut of one name is refused by it, and the save falls
  back to today's product (logged `gender_held`), so nothing fails.
- **The backfill** runs after the expand deploys, from the daily upkeep,
  until it finds nothing left.
- **Contract (the next deploy's PR):** drop `products_brand_name`. A
  Worker rolled back to PR 3's code still works, because PR 3 never
  targets the old index. Approved with the plan (owner, call 4).

Numbers come at the build's GO (law 11).

## Contract touches

- **Contract-shaped:** `docs/contracts.md` §products identity (D-30 becomes
  brand + name + gender) and `garmentSchema`. The coordinator writes the
  D-row.
- **Schema:** the expand and contract migrations above. Destructive only in
  the contract step (dropping an index), approved.
- **Routes:** none new.
- **Bindings:** none.
- **Diagrams:** `flows/link-read.c4`'s match sub-story gains the gender
  step.
- **Eval:** `eval/match/cases.json`'s gender cases gain the right gender on
  each candidate; the eval is re-run before any switch-on.

## Test plan

- Gender parsing (worker): every word and its non-words, each data source,
  each path, the order, and a disagreement giving none.
- Matching (worker): each rule refuses across genders, none never matches a
  stated gender, unisex matches only unisex, the log carries the gender.
- Create-if-missing (worker): two cuts of one name with only the new index;
  with the old index too, the second falls back and logs `gender_held`.
- Backfill (worker): words moved, the rest `men`, a collision left and
  logged, a second run changes nothing.
- The form (ui): the choice, its default from a typed gender word, and the
  edit showing the stored choice. The closet journey saves one.

## Issues

- Closes #1757. Opens a Design ask for the form's gender choice. Related:
  #392 (merging), #1678.

## Owner's calls (2026-12-13)

1. **A read's gender:** the name's words, then the page's data, then a
   gendered URL path. Two sources that disagree give none.
2. **A typed save:** a new gender choice on the closet form.
3. **Existing rows:** gender from the name's words; everything else `men`,
   since the owner is the only user.
4. **Migrations:** expand in PR 3, then the contract step that drops the
   old index in the next deploy's PR. Both approved.

## Open questions

- None for the owner. Design: the form's gender choice (the Design ask).

## Built: PR 3, where it diverged from the plan

**A read's gender (§2).**

- **The word parser is in `src/lib/contracts/product-genders.ts`**, not in
  `products/matching`. The closet form needs it too, and a component may
  not reach a module's server code. `genderOfName` takes a gender word
  that leads a name ("Women's Day Tee") or ends it after a separator
  ("Rover Tee | Men's"). A name that is only a gender word keeps it as its
  name.
- **The model is never asked a page's gender.** `askedSchema` and the
  eval's `evalProductSchema` leave the field out. A page's data gives its
  gender through the JSON-LD and Shopify rungs only.
- **JSON-LD:** an `audience` is kids when its `audienceType` is a kids word
  or its `suggestedMinAge` is under 13, and kids wins over
  `suggestedGender`. `audienceType` counts only for kids.
- **Shopify:** a tag counts when it is a gender word, and `product_type`
  when a gender word leads or ends it. Tags and type that name different
  genders give none.

**Matching (§3).**

- **The lookup by the name as given is of the read's gender too**
  (`productNamed`). So before the backfill, a gendered read does not find
  a gender-less product.
- **`pageAgreement` takes the page's gender.** A page that states no gender
  agrees. A page that states a gender other than the product's disagrees,
  including against a product with none.
- **Renames and Desk name corrections** normalize the name without its
  gender word (`identityName`), and the Desk's taken-name check reads the
  same identity. `nameTakenBy` and `isNameTaken` still look across genders
  while the old index stands, since that index refuses a name of another
  cut. The contract PR should scope them to the gender.

**A typed save (§4).**

- **The save's gender** is the runner's choice, else the cleaned name's
  word (`saveGender`). `newRowsFor` and `claimSharedRows` take it, so a
  second cut of a known name counts as a new shared row.
- **`gender_held`**, while the old index stands: the insert that index
  refuses falls back to the product already of the name. Only that
  index's refusal does: any other failure of the insert is thrown, so
  after the contract step a failed insert never takes another cut. Its decision id
  is `gender_held:<the save's decision id>`, so a repeated save logs once.
  A save with no decision id gets a fresh one. The path is `save`, and the
  facts hold the name and the gender. The garment keeps the runner's
  choice, even when the product it gets is of another cut.
- **F's choice.** It is a select after the model name: "None", "Men's",
  "Women's", "Unisex", "Kids'" (placeholder, Design ask #1868). Left at
  none, it shows the typed name's word, which is also what the save
  stores (`chosenGender`). So "None" cannot be kept against a name that
  carries a word. A pasted link's read does not fill the choice; on a
  match, the product carries the read's gender. A filled draft's garment
  takes its name's word the same way, so "Add N filled pieces" stores
  what F's save of that draft would.

**Existing rows (§5).**

- **A cutoff.** The expand migration writes a `cron_checkpoints` row,
  `product-gender-backfill`, holding the time it ran. Only products and
  garments made at or before it are filled, so a row saved since with none
  keeps none. With the row missing, nothing is filled.
- **A product with no gender word** gets `men` and keeps its normalized
  name.
- **A product left** because another of the brand holds its new
  normalized name is logged once. The decision id is
  `gender-backfill:<product id>`, with rule `gender_held` and the new path
  `backfill` (`MATCH_PATHS`). Each later firing tries it again: a true
  duplicate stays left until #392 merges the two, and a second cut the
  old index refused fills once the contract step drops that index.
- **A garment takes its product's gender once**, in the batch that fills
  the product. A garment the runner saved since, None included, is never
  read again, so its choice stands.
- **It runs as a step of the daily firing's upkeep**, not as an `Upkeep`
  field, and fills at most two pages of 50 a firing (`FIRING_BOUND`),
  each read past the last; what is left over is the next day's.
- **Two sub-modules**, `products/genders` and `closet/genders`, hold the
  two halves. Adding names to either parent door would pass its pin in
  `module-shape.json`.

**Migrations (§6).**

- **drizzle-kit wrote the expression index wrongly**, splitting
  `coalesce("gender", '')` across two backticked columns. The SQL is
  corrected by hand, and `product-gender-contract.test.ts` runs the new
  index alone, with the old one dropped. The contract migration is not
  written here.

**Eval and docs.**

- **The eval's loader changed with `cases.json`:** `entrySchema` accepts
  `gender`, and the collapse keys on name and gender. The two cuts of one
  name stay apart, and colourways and editions still collapse. The rules
  and model arms do not yet take the read's gender. The re-run before any
  switch-on needs that.
- **`flows/enrichment.c4`'s save step** changed as well as `link-read.c4`.

**Not built here.** The closet journey's gender save (§ Test plan) is
not written: this build ran no e2e. `safety/review/duplicates.ts` is
unchanged.
