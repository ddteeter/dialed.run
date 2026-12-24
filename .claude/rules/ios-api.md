---
paths:
  - "openapi/**"
  - "ios/**/Generated/**"
  - "ios/scripts/regenerate-client"
---

# The API contract and the Swift client

Loaded when you touch the contract or the generated client.

- **Both are generated. Never edit either by hand.** `openapi/v1.json` comes
  from the zod contracts (`src/modules/api/openapi.ts`): change the
  contract, then run `npm run openapi`. The Swift client comes from that
  file, through `ios/scripts/regenerate-client` (both arrive with REPO-09).
- A PR that changes `openapi/` regenerates the client in the same PR, once
  the client is committed (REPO-09).
- If the generator rejects something in the contract, fix the contract on
  the web side, not the generated Swift.
- **An installed app lags every deploy** (D-255). Within `/v1`, never
  remove or rename an operation or a response member, never narrow a
  response, and never make a request need more than it did. Add instead. A
  break is a stop.
- Response enums are open: the app must read a value it does not know.
- **The parity gate** (D-253): every server function has a place in
  `test/architecture/api-parity-lists.ts`. The pending rows only shrink.
  Placing a function where the rule does not settle it is a product call:
  ask.
