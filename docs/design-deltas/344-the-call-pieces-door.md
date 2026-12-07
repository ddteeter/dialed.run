## Built for the hover and press tints (wave 28, design 344)

**Round 19's state tints are worn** (#450, R-99, T1). `--action-hover`
fills a pink button and `--ink-hover` an ink one while the pointer is
over it and while it is pressed, on every surface. They are never at
rest, and never on a button that is off (`aria-disabled`, which a
pending submit carries too), since the tint would invite a press the
form holds. The hover tint shows only on a device that hovers. On a
phone, the press tint is the only one.

- Pink: the product flow's primary, the pink pill (the bars' launcher,
  Request access, Log a run, Use this on the shade sheet) and the
  profile's "Add your kit".
- Ink: the account and confirm primary, the Desk's chalk pill, a
  failure band's button, Follow beside a name, and the city finder's
  Use this.
- A chosen chip, a checked option chip or segment, and a blurred cell
  in the photo blur grid take `--ink-hover` over their ink fill (Round
  20, A3 rule 1: "Chosen = ink fill, ink-hover on press"). An unchosen
  chip has no fill, so it takes no tint.
- The rest of the hand-drawn fills, in the second PR. Pink: the verdict
  backlog card's Log it. Ink: the pieces card's That's it, the copied
  Copy link pill, and the verdict prompt's Did it work?, a pill inside
  the prompt's link that tints when the link is hovered or pressed.
  Chosen: a pressed verdict flag chip (not on a logged receipt, which is
  off), a category chip holding picks, a tapped chip on the tap list,
  and the closet filters' open chip and chosen choice.
- Text keeps its colour on the tint: ink on pink, ground on ink. Both
  clear 4.5:1 on both columns.

Not drawn on any board: the hairline pills (secondary, list, quiet)
take no hover state, since T1 names a tint only for the two fills.
