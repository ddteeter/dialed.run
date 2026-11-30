## Built for the Desk's denied domains (wave 21, design 298)

No board draws it. Placement is **Design 379** (#1310), built on the
lane's marked guess. The words are the owner's (2026-11-29, on #1166)
unless marked below.

**Desk › Domains** (`/desk/domains`)

- **Placement (guess).** A rail entry "Domains" after Runners, opening
  "Denied domains", a column page: the form at the top, the list under it,
  as Codes puts its form above its table. The alternative put to Design is
  a section at the foot of Corrections.
- **The form.** `DeskForm` with no title. "Domain" (hint "A link or a
  host. Every host under it is denied too.") and "Why · for you only",
  both TextFields, then "Deny domain" on the chalk pill.
- **The confirm.** It is inline, in the form, as round 64's deletion-link
  ask replaces its pills in place (372). A body line "Deny spam.example?
  New links to it are refused, and saved ones stop showing." sits above
  the bar. The chalk pill becomes "Deny spam.example", and Cancel, a
  SECONDARY_PILL, takes focus. Editing either field drops the confirm.
- **The list.** One row per domain, newest first: the domain at MONO.sm
  with Undeny (a quiet underlined text button) at the row's end, the
  reason in body text, and a MONO.xs `--muted` foot with who added it
  (`@handle`, or "seed" for the seeded shorteners) and the day. Rows are
  divided by a hairline. Undeny has no confirm. A failed Undeny shows the
  control band on its row.
- **Status.** A MONO.xs line under the form shows "spam.example denied."
  or "spam.example undenied.". After an Undeny, whose row leaves, focus
  goes to the page heading.
- **Try again** after a failed Deny goes through the confirm again when
  it was cancelled or a field changed since, so it never resends a site
  the operator no longer sees.
- **Marked as the lane's words**, not the owner's: the errors "That isn't
  a domain or an https link." and "Say why." (a link over 2048 says the
  product link's own sentence), the pending labels
  "Denying" and "Undenying", and the band's kicker "Still denied".
