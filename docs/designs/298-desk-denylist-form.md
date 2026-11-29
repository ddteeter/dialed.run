# Design: 298 the Desk's denied domains

> Wave 21, lane 21d, PR 2. Closes #1166. Placement is Design 379 (#1310),
> built on a marked guess.

## Problem

`denyDomainAction` is the app's only way to add a domain to the
product-link denylist, and no Desk screen calls it. The UK OSA risk
assessment names the denylist as a mitigation, so an operator needs a way
to use it (#1166, owner 2026-11-27). On 2026-11-29 the owner added an
undeny path, kept the confirm on Deny, made the reason required and gave
the words (comment on #1166).

## Approach

A new Desk page, **Denied domains** at `/desk/domains`, on the rail as
"Domains" after Runners. That placement is the marked guess for Design 379.
It is a column page modeled on Codes: the form at the top, the list under
it.

- **The form** (`DeskForm`): "Domain" (hint "A link or a host. Every host
  under it is denied too.") and "Why · for you only", both required.
  "Deny domain" validates, then turns the bar into the confirm: "Deny
  spam.example? New links to it are refused, and saved ones stop
  showing." with "Deny spam.example" and Cancel, where focus lands. The
  domain it names is the one the schema will store, so the operator
  confirms the row, not what they typed. Editing a field drops the
  confirm. Done: "spam.example denied."
- **The list**: each row shows the domain, its reason, who added it (their
  handle, "seed" for the 31 seeded shorteners) and its day, newest first,
  with **Undeny** (no confirm). Done: "spam.example undenied." The list
  reads the whole table with no index: a few dozen rows, an operator's
  page, and an index would be a schema change.
- **One normalizer, applied once.** `lib/domain.ts` gains `typedSite`
  (today's `domainOf(x) ?? siteOf(x.trim())`, moved from `denylist.ts`)
  and `isSiteName` (two or more labels of letters, digits, hyphens and
  underscores). `denyDomainInput` refuses what `typedSite` leaves unshaped
  (an `http:` link, a path, a TLD, which were stored as typed) and caps a
  pasted link at the product link's 2048. It does not replace the value:
  `typedSite` is not idempotent (`www.www.`), and client and server both
  parse. `denyDomain` takes the site once, and the confirm names the same
  `typedSite` of the same value.
- **Server** (`safety/functions.ts`, edited after #1301 merges):
  `deskDomainsQuery` (GET) and `undenyDomainAction` (POST, by the row's
  domain and `created_at`, so a retried Undeny cannot delete a newer
  denial), both
  `requireAdmin(await verifiedUserId())`, plus `denyDomainAction` as it is.
  Each gets a row in `verification-class.test.ts`. `denylist.ts` joins
  `user_profiles` for the handle, so it gets an `operator` row in
  `system-account.test.ts`. The route's Stryker negation goes in
  `stryker.conf.json`. `denylist.ts` gains
  `deniedDomains()` and `undenyDomain()`, both on the primary (the list is
  re-read straight after the operator's own write).
- `knip-doors.json` drops its last pin, since the route now calls
  `denyDomainAction`. This is a protected path, so the PR needs the label.

- **`DeskForm` posts (#1313).** Before hydration a press is the
  browser's own submit, and with no `method` that was a GET: every field
  of every Desk form (a ban's reason, a pasted link) went into the URL and
  the operator's history. It now says `method="post"`. What a POST to a
  Desk page does, read and measured on 2026-11-29: Start sends a page
  route with no `server.handlers` through the same router render as a GET
  (`createStartHandler`), and no Desk page with a form has a handler
  (`review-photo` answers GET alone). Signed out, GET and POST
  `/desk/domains` both answer the same 404 not-found page. As the
  operator with JavaScript off, Deny is `POST /desk/domains` → 200: the
  page renders again, the URL carries no query, and no row is written.
  No route work.

## Contract touches

- Schema changes: **none** (`domain_denylist` already holds everything; an
  undeny deletes the row, and the row is referenced by nothing)
- New route: `src/routes/desk/domains.tsx`
- New bindings/queues/crons: **none**
- Screens: a new Desk page with no board (Design 379, #1310); the
  design-deltas entry is `docs/design-deltas/298-desk-denylist-form.md`

## Test plan

- `test/lib/domain.test.ts` (worker): `typedSite`'s cases.
- `test/safety/inputs.test.ts` (worker): the reason is required; a link
  becomes its host; `http:`, a path and a TLD are refused.
- `test/safety/denylist.test.ts` (worker): `deniedDomains` order, handle,
  seed; `undenyDomain` lifts the denial for a link and its subdomains.
- `test/safety/desk-domains.dom.test.tsx` (ui): the confirm names the
  stored domain, editing drops it, Cancel takes focus, Deny calls once,
  Undeny calls with its row, and each status line.
- `test/ops/desk-shell.dom.test.tsx` (ui): the rail's new entry.
- Journey: the Desk journey that covers Codes gains a deny, its list row
  and an undeny (a new route wired to server functions).

## Issues

- Closes: #1166
- Closes: #1313 too (`DeskForm` submits by GET before hydration), taken
  into this PR by the coordinator
- Opens: #1312 (a public suffix passes), from the second-model review

## Open questions

- Placement (Design 379). The component lives in `safety/components/`,
  not `safety/rules/`: a sub-module may not import its parent's
  `inputs.ts` (the module direction). The error messages for a refused domain and a
  missing reason are mine ("That isn't a domain or an https link.", "Say
  why."), marked in the PR.
