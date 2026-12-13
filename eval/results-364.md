# Match eval — design 364 (#1678)

Run with `npx tsx eval/match/run.ts`, then `npx tsx eval/match/report.ts` for the tables, from the raw logs in `eval/pages/364-runs/` (gitignored). The name-guide re-score is `npx tsx eval/match/name-guide.ts`, and the four-brand check is `npx tsx eval/match/four-brands.ts`. The set is `eval/match/cases.json`: 82 cases, each labelled with its evidence. This is the second run, on 2026-12-10, after the fixes below. The first run's raw logs are kept in `eval/pages/364-runs/first-run/`.

**Verdict: no arm passes.** The fixes did what they were for. Rule 2 makes no wrong match now, and rules 2–3 let 28 of the 32 true matches reach a decision (15 of 30 before). But on the cases that reach rule 4, both models still make wrong matches at their top confidence: Decisions at 1.000 and chat at 0.99. So no threshold gives zero wrong matches, both arms fall back to the baseline's 8 true matches a run, and the switch stays off. Most of the wrong matches are now a women's page matched to a men's product whose name carries no gender. The new name guide also still scores below its control.

**What follows, 2026-12-10:**

- **The guide reverts.** It fails its bar, so production's name guide goes back to "as the page titles it", and `cleanName` removes the shop's frame.
- **The gender cases stay wrong matches.** The owner ruled that a cut the brand names without a gender (Tracksmith's "Van Cortlandt Singlet", sold men's and women's under one name) is a different product. Telling the cuts apart needs a gender in the product's identity (#1757).
- **The Feetures wrong match is a ladder bug.** The JSON-LD rung takes a recommended product listed before the page's own (#1758).

## First run

The first run (same day, before commit 22c97fee9) found:

- **No arm passed.** Rule 2 made 2 wrong matches on every run (`rabbit-go-time-berlin-m` and `soar-race-vest-2-print-dark-leopard-m`, both labelled new as editions sold as their own products), and both models made wrong matches at their top confidence.
- **NEAR's recall was 15 of 30**, and only 33 of 82 cases reached rule 4. Most of the loss was the read: 27 Running Warehouse pages read as "Contact us via LiveChat!" (their `og:title`), and Fleet Feet's gender-first titles ("Men's | ASICS Novablast 3") cleaned to "Men's".
- **The changed name guide scored 20.0/22**, against 21.7 for the old guide on the same pages: it dropped "Men's" from Icebreaker's tee in all 3 runs.
- Spend: $0.1874 in model calls, and about 105 Firecrawl credits (every page was a cache miss).

What changed since:

1. `src/modules/enrichment/rungs/og.ts`: an `og:title` that shares no word with the page's `<title>` or its URL path gives way to the `<title>` (`readPage` now reads `title`).
2. `src/modules/products/matching/names.ts` `cleanName`: a gender that is a whole leading segment stays in front ("Men's | ASICS Novablast 3" → "Men's Novablast 3").
3. `src/modules/enrichment/model/field-guide.ts`: the name guide adds "Keep a gender word (Men's, Women's): it can be a different product."
4. **The owner's ruling, 2026-12-10: an edition or print is the same product as the plain one, like a colourway.** In `cases.json`, the two edition cases are relabelled (next section).

## How it was run

As the first run, with the same harness, prompts and models, except that every page came from the cache:

- **Facts come from the page, as in production, now changed.** Each `incoming.url` was read from `eval/page-cache.ts`'s cache, with no fetch: every one of the 103 URLs (82 cases, design 318's 22 corpus pages, one shared) was cached before the run, and both runs logged **0 Firecrawl fetches**. `runLadder` ran on the HTML, then the model rung through `rungAfterModel`, with production's adapter (`createChatCompletionsModel`, `gpt-6-luna`, effort `none`). Each page was read once, and every arm and run shares that read.
- **Candidates are picked as production picks them.** The read name is cleaned with the case's brand (`cleanName`). Rule 2 is an exact `normalizeIdentity` match. Rule 3 is `nearest`: nothing past `NEAR` (0.5) means new; otherwise the top `MAX_CANDIDATES` (8) go to the model.
- **Rule 1 (codes) cannot apply**: the eval catalogue has no codes mapped. 46 of the 82 pages carried at least one code.
- **The model sees ids (`p1`…`p8`) and names only**, as production shows them. Brand is given from the case.
- **One prompt for both model arms** (`MATCH_RULES` in `eval/match/ask.ts`), unchanged. Mean input was 515 tokens on Decisions and 474 on chat.
- **Decisions arm:** `POST /v1/decisions` on `gpt-6-luna`, one `choice` question; the threshold is on the chosen value's probability. **Chat arm:** chat completions on `gpt-6-luna`, effort `none`, strict schema `{choice, confidence}`.
- **Prompt caching is defeated** with a unique, hashed `prompt_cache_key` on every call. A failed call counts as new; none failed (348 of 348 answered).
- **Scoring.** A wrong match is a product picked when gold is new, or the wrong product picked. Each model arm's threshold is the lowest at which the three runs together make no wrong match. The pass bar is zero wrong matches, at least 70% of the set's true matches in every run (23 of 32), and p90 ≤ 2 s.
- **Harness changes.** `cases.ts` adds the kind `match-edition` for the two relabelled cases. `report.ts` took the bar's 70% of a hard-coded 30; it now counts the set's true matches (32).

Prices are `eval/results-318.md`'s: `gpt-6-luna` $0.10/M input, $0.01/M cached input, $0.50/M output; Decisions $0.10/M input, output not charged.

## The set, after the relabel

| class           | cases |
| --------------- | ----- |
| should match    | 32    |
| … retailer      | 16    |
| … regional site | 9     |
| … discontinued  | 5     |
| … edition       | 2     |
| should be new   | 50    |
| … new version   | 10    |
| … other gender  | 10    |
| … colourway     | 7     |
| … renamed       | 10    |
| … same family   | 13    |

**What changed in `cases.json`:**

- `rabbit-go-time-berlin-m`: kind `new-colourway` → `match-edition`, gold `new` → `go-time-m` (the men's Go Time tank, which every other city edition collapses into). The evidence cites the ruling.
- `soar-race-vest-2-print-dark-leopard-m`: kind `new-colourway` → `match-edition`, gold `new` → `race-vest-2-m-black` ("Men's Race Vest 2.0", the entry rule 2 matched). The evidence cites the ruling. It also notes that the catalogue's "Men's Race Vest 2.0 Print" entries are, under the ruling, the same product too. A pick of one of those would score wrong here only because gold names one key. No arm made that pick.
- `feetures-elite-light-nst-zappos`: **not changed.** The cached page is clearly the one-pair product: its `<title>` and `og:title` are "Unisex Feetures Elite Light Cushion No Show Tab", and its own SKU is 8570590. "Elite Light Cushion No Show Tab 3-Pair Pack" is SKU 8187716, a recommended product. Its JSON-LD `Product` block is the first of several on the page, and the ladder's JSON-LD rung reads it. **The label is right and the read is wrong.** Both models then match the read's "3-Pair Pack" to the catalogue's "3 Pack", which counts as one wrong match a run. That is a ladder bug (a JSON-LD `Product` whose `url` is another page's), not a matching one.

The collapse to one product per identity (production's D-30) still touches 21 cases, and no gold names a dropped entry.

## Per arm

True matches made per run, out of 32. Wrong matches are over all 3 runs, rule 2's included. Latency is per model call.

| arm                    | lowest threshold with 0 wrong | true matches (runs 1/2/3) | wrong matches, 3 runs | p50 s | p90 s | in / out tokens | $ / 1000 decisions | pass |
| ---------------------- | ----------------------------- | ------------------------- | --------------------- | ----- | ----- | --------------- | ------------------ | ---- |
| baseline (rules 2–3)   | –                             | 8 / 8 / 8                 | 0                     | –     | –     | –               | $0                 | no   |
| Decisions `gpt-6-luna` | none                          | 8 / 8 / 8                 | 0                     | 0.20  | 0.30  | 515 / 0         | $0.052             | no   |
| chat `gpt-6-luna@none` | none                          | 8 / 8 / 8                 | 0                     | 1.08  | 1.83  | 474 / 17        | $0.056             | no   |

"None" means no threshold of 1 or below avoids a wrong match: Decisions makes wrong matches at 1.000, and chat at 0.99, its highest confidence. Every model match is refused, and the arm falls back to the baseline: zero wrong, but 8 of 32 true matches (25%), against the 23 the bar needs. The baseline's 8 are rule 2's exact matches, the two edition cases among them.

The same three runs with every model answer taken at face value (threshold 0), as a picture of what the model gets right:

| arm       | true matches / run | wrong matches / run | per kind: right matches (match) or wrong matches (new), per run                                                             |
| --------- | ------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Decisions | 26                 | 9                   | retailer 13/16, regional 7/9, discontinued 4/5, edition 2/2; version 1, gender 4, colourway 1, renamed 1, family 1          |
| chat      | 26–27              | 8–11                | retailer 13–14/16, regional 7/9, discontinued 4/5, edition 2/2; version 1–2, gender 4–5, colourway 1, renamed 1, family 0–2 |

At face value, recall would pass (26 of 32 is 81%). Wrong matches are what fail it.

### Remaining wrong matches

Every one is a model pick at rule 4; rule 2 makes none. "Name as read" is the read's name before `cleanName`.

| case                                             | gold           | name as read                                                                  | picked                                                                  | Decisions (r1/r2/r3) | chat (r1/r2/r3)    |
| ------------------------------------------------ | -------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------- | ------------------ |
| `tracksmith-w-vc-singlet-rw`                     | new            | Tracksmith Women's Van Cortlandt Singlet \| Running Warehouse                 | Van Cortlandt Singlet (men's)                                           | 1.000 ×3             | 0.99 ×3            |
| `saucony-endorphin-speed-6-w-rw`                 | new            | Saucony Endorphin Speed 6 Women's Shoes Yarrow/Silver \| Running Warehouse    | Endorphin Speed 6 (men's)                                               | 1.000 ×3             | 0.99 ×3            |
| `hoka-clifton-11-w-rw`                           | new            | HOKA Clifton 11 Women's Shoes Alabaster/Oat Milk \| Running Warehouse         | Clifton 11 (men's)                                                      | 1.000 ×3             | 0.99 ×3            |
| `injinji-run-lw-ns-women-sportsshoes`            | new            | Injinji Run Lightweight Women's No-Show Socks - AW26                          | Run Lightweight No-Show (unisex)                                        | 1.000 ×3             | 0.98 / 0.96 / 0.98 |
| `cep-run-tall-5-women-rw`                        | new            | CEP Run Women's Compression Socks Tall 5.0 \| Running Warehouse               | Core Run Tall Compression Socks 5.0 (men's)                             | 0.99 ×3              | 0.96 / 0.94 / 0.96 |
| `compressport-prs-v4-ultralight-run-high-ss`     | new            | Compressport Pro Racing V4.0 Ultralight Run High Socks - AW26                 | Pro Racing Socks v4.0 Run High                                          | 1.000 ×3             | 0.98 / 0.98 / 0.97 |
| `feetures-elite-light-nst-zappos` (gold a match) | `elite-lc-nst` | Elite Light Cushion No Show Tab 3-Pair Pack (a recommended product's JSON-LD) | Elite Light Cushion No Show Tab 3 Pack                                  | 0.99 ×3              | 0.97 / 0.97 / 0.98 |
| `injinji-spectrum-run-lw-ns`                     | new            | Spectrum Run Lightweight No-Show                                              | Spectrum Women's Run Lightweight No-Show                                | 0.65 ×3              | 0.94 / 0.89 / 0.89 |
| `smartwool-run-targeted-cushion-low-ankle-w-rw`  | new            | Smartwool Women's Run Targeted Cushion Low Ankle Socks \| Running Warehouse   | Women's Run Low Ankle Socks                                             | 0.60 ×3              | –                  |
| `path-graves-px-9-relaxed`                       | new            | Graves PX 9" Relaxed Fit                                                      | Graves PX 1.0 Relaxed Fit                                               | –                    | 0.94 / – / –       |
| `arcteryx-sylan-2-rei`                           | new            | Sylan 2 Trail-Running Shoes - Men's                                           | Sylan Shoe Men's                                                        | –                    | 0.97 / – / –       |
| `darntough-run-micro-crew-rw`                    | new            | Darn Tough Men's Run Micro Crew Ultra-Light Socks \| Running Warehouse        | Men's Ridge Runner Micro Crew No Cushion Ultra-Lightweight Running Sock | –                    | 0.95 / – / 0.87    |
| `nathan-vaporairess-lite-4-w`                    | new            | VaporAiress Lite 4 Liter Women's Hydration Vest                               | VaporAir Lite 4 Liter Hydration Vest (men's/unisex)                     | –                    | – / – / 0.97       |

**Gender is now the largest cause.** Five cases, on every run of both arms, are a women's page matched to a product whose catalogue name says no gender: the men's product as its brand names it ("Van Cortlandt Singlet", "Clifton 11", "Endorphin Speed 6"), or a unisex one. The prompt counts gender as a different product only "when both names say one", so the models do what they are told. Four of the five are Running Warehouse pages that read as "Contact us via LiveChat!" in the first run and never reached the model. They now read properly and carry "Women's", but the candidates' names have nothing to compare it with. Production holds a product's name as the brand names it, and a brand that sells "Clifton 11" to men and women under one name collapses to one identity (D-30). So the case for these labels is the same as for the editions: **whether a women's cut of a product named without a gender is a different product is an owner call.** It decides whether these labels or the prompt change. Without these five, Decisions still makes 4 wrong matches a run, two of them at 0.99–1.000 (Compressport's Ultralight, and Feetures' wrong read). Chat makes 3–6 a run, up to 0.98.

Latency: Decisions p90 0.30 s and chat p90 1.83 s, both inside the 2 s bar.

## NEAR's recall and rule 4

- **Reached rule 4: 58 of 82 cases** (38 gold new, 20 true matches), against 33 in the first run. Rule 2 answered 8, all right. Rule 3 called 16 far.
- **NEAR's recall is 28 of 32** on the names production reads: 8 by rule 2, and 20 sent to the model with gold among the candidates. Every true match that reached rule 4 had its gold among the 8 candidates. First run: 15 of 30.
- **No read is "Contact us via LiveChat!"** now. The Running Warehouse reads come from `<title>`, for example "Tracksmith Men's Van Cortlandt Singlet | Running Warehouse". `cleanName` drops the brand and the shop, so "Women's Van Cortlandt Singlet" is what the rules see. Fleet Feet's reads clean to "Men's Novablast 3" and the like.
- **The 4 true matches still called far:**
  - `tracksmith-reggie-half-tights-blacktoe`: the read is the shop's name, "BlackToe Running Inc. | Toronto's Specialty Running Store".
  - `on-cloudboom-echo-3-en-gb`: the read is another product, "Women's Cloud X 5".
  - `nathan-quicksqueeze-lite-18-eu`: "Quick Squeeze Lite Handheld - 532 ml" against "Handheld 18oz".
  - `darntough-run-quarter-nc-rw`: "Mens Run 1/4 UltraLightweight Socks" against "Run Quarter".

  With the set's page title as the name, rule 3 would still call the last two far.

- Cost at rule 4: 58 of 82 (71%) of calls reach the model, so a `matchProduct` call costs about 4 cents per 1,000 on either arm.

## Name-guide re-score (design 364 §6)

These are design 318's 22 corpus pages, 3 runs per arm, as `name-guide.ts` runs them, with the name scored by `eval/arms/score.ts` against `eval/gold.json`. The pages are the ones cached on 2026-12-10 by the first run, so both runs and all three arms read the same HTML. The control arm puts the old sentence ("The product's name as the page titles it.") back into the same request.

| arm                                                 | name /22 | with home guard /22 | first run (home guard) |
| --------------------------------------------------- | -------- | ------------------- | ---------------------- |
| 318's arm, new guide (`eval/arms/structured.ts`)    | 19.7     | 20.7                | 20.0                   |
| production adapter, new guide                       | 20.0     | **21.0**            | 20.0                   |
| production adapter, old guide (control, same pages) | 21.0     | **22.0**            | 21.7                   |

**The new guide still scores lower than the control: 21.0 against 22.0.** The bar is "must not score lower", so it fails, by one page a run.

- **p10 (Icebreaker): better, not fixed.** With "Keep a gender word", production's adapter keeps "Men's 150 MerinoFine™ Ace Long Sleeve Tee" in 2 of 3 runs (0 of 3 before). The control keeps it in 3 of 3.
- **p19 (Arc'teryx): the new guide abstains.** The cached page carries "Find a store" where the product's title was. The new guide answered "Alpha SV Jacket" in 1 of 3 runs, and the control in 3 of 3, from the URL. On the same HTML, the old sentence takes the name from the URL, and the new one, which asks for the name "as its brand names it", gives no name.

## The four brands not in the set

This section is the first run's; the check was not re-run.

Lululemon, Nike, Adidas and The North Face are **not covered by the match set**: their sites refused the set's fetches. One public product page each was read through production's fetch path (`fetchProductPage`: a direct fetch, then the Firecrawl proxy on a refusal), then `runLadder` ran on it. One attempt each. The direct leg ran from a laptop, not a Worker, so a direct success here is an upper bound on production's.

| brand          | page                                                                                                                        | HTTP                                             | ladder                                                                                    |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Lululemon      | https://shop.lululemon.com/p/men-shorts/Pace-Breaker-Short-NF-7-Lined-Update/_/prod11400110                                 | direct 403, proxy 200 (redirected to a new slug) | **no name** (rung `none`: nothing declared)                                               |
| Nike           | https://www.nike.com/t/stride-mens-dri-fit-7-brief-lined-running-shorts-RYSit3Ue/IF2046-430                                 | direct 200                                       | name from Open Graph: "Nike Stride Men's Dri-FIT 7" Brief-Lined Running Shorts"; 17 codes |
| Adidas         | https://www.adidas.com/us/own-the-run-tee/JN1715.html                                                                       | direct 403, proxy 200                            | name from JSON-LD: "Own the Run Tee"; 1 code                                              |
| The North Face | https://www.thenorthface.com/en-us/p/mens/mens-bottoms/mens-shorts-224220/mens-lightrange-sunriser-2-in-1-5-shorts-NF0A8BBR | direct 200                                       | name from JSON-LD: "Men's LIGHTRANGE™ Sunriser 2-in-1 5'' Shorts"; 13 codes               |

All four pages were fetched. The ladder found a name on three: Lululemon's page declares nothing the ladder reads, so its name would come from the model rung alone.

## Spend

This run:

| item                                       | calls | input tokens | output tokens | $          |
| ------------------------------------------ | ----- | ------------ | ------------- | ---------- |
| page reads' model rung (`gpt-6-luna@none`) | 82    | 452,914      | 10,416        | 0.0505     |
| Decisions arm                              | 174   | 89,616       | 0             | 0.0090     |
| chat arm                                   | 174   | 82,428       | 3,038         | 0.0098     |
| name-guide re-score (3 arms × 66)          | 198   | 1,109,052    | 30,881        | 0.1263     |
| **model total**                            | 628   | 1,734,010    | 44,335        | **0.1956** |

- **Firecrawl: 0 fetches.** Every page came from the cache (the run logged `fetched 0` for the match set and "cache misses: 0" for the name guide). No call was cached by OpenAI (0 cached input tokens).
- The run's own estimate before the arms ran was $0.09 for the match eval. The cap was $2.

Both runs:

| run          | model $    | Firecrawl                                    |
| ------------ | ---------- | -------------------------------------------- |
| first run    | 0.1874     | about 105 credits (at most about $1.05)      |
| this run     | 0.1956     | 0                                            |
| **together** | **0.3830** | about 105 credits; under $1.44 at that bound |
