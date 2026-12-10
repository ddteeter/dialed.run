## Built for the read API's host (wave 29, design 346)

**Round 70's API error titles are built word for word** (#1655, Design
411), in `src/lib/contracts/api-v1/problems.ts`, with one change:

- **The 400 (`INVALID_REQUEST`).** Round 70 #10 words it "{name} isn’t a
  value we can read." An RFC 9457 title is the same for every
  occurrence of its type, so the title is fixed, "That isn’t a value we
  can read.", and the name goes in the problem's `detail`, only for a
  parameter the operation declares. An unknown parameter gets the title
  alone, so the API never echoes a name the caller made up (owner,
  2026-12-07, on #1655).
