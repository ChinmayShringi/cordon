# Task: bnb-ui

## Done

- Built step 3 of `BRIEF.md` in `web/`: a static TypeScript page with the public explorer, payer and
  auditor views. On desktop the three views sit side by side. On phone they stack.
- Visual idea: a sealed ledger on ruled paper. Public payment amounts are black redaction bars marked
  "encrypted". The auditor panel is a dark sealed block that reads 0 until the sender passes the
  limit.
- Demo: Alice pays Carol 4,000 three times under the 10,000 limit. The auditor sees 0, 0, then
  12,000. On the third payment the auditor panel opens with a red "Disclosed" stamp, and the third
  step gets a "LIMIT PASSED" stamp.
- Mock contract client in `web/src/mock-client.ts`, with its interface documented in
  `web/README.md`. It copies the rules of `contracts/src/ThresholdToken.sol` on `main`:
  - mints, burns and self-transfers are not counted, and the page labels them "Not counted"
  - the running daily total saturates at uint64 max and never wraps to 0
  - totals are kept per sender and per UTC day, so an earlier day stays readable
- Visible labels at the top of the page: "TESTNET ONLY" and "MOCK TOKEN tmUSD", plus "Local mock
  client, nothing deployed, no real funds".
- Compute unit figures on the page come from `contracts/scripts/hcu-results.json`: 1,127,160 HCU
  maximum per payment, 5.64% of the 20,000,000 transaction limit, maximum depth 748,000 of
  5,000,000. A unit test checks the page against that file.
- The limits from `BRIEF.md` are stated on the page: addresses and timing stay public, unlinked
  wallets are not caught, a daily bucket is not a rolling window.
- Tests: `cd web && npm test` runs 10 unit tests and 12 headless Chrome checks, 22 passing. The
  browser checks cover 390px and 1280px, keyboard-only use with Tab and Enter, and
  `prefers-reduced-motion: reduce`.
- First test from `BRIEF.md`, run before building: `cd contracts && npx hardhat test` gave 18
  passing, 0 failing.
- Screenshots in `web/screenshots/`: default, third payment, keyboard focus and reduced motion, each
  at phone and desktop width.

## Next

- Review of the draft pull request.
- A later task could connect the page to a deployed contract through a wallet. That needs a testnet
  deployment first.

## Blocked

- Nothing.

## What failed

- During development, two browser checks failed and were fixed. The public explorer check counted
  the screen-reader text "Amount encrypted" as well as the visible "encrypted" label. The keyboard
  check lost focus after the third payment because the demo button became `disabled`; the button now
  uses `aria-disabled` and stays focusable.
- Not checked: real phones, screen readers, and browsers other than headless Chrome.

## What only the user can do

- Review and merge the draft pull request.
- Deploy the contract to BSC testnet, which needs the user's wallet, and host the live web demo.
- Record the three-minute video in the user's own voice, post on X, and submit.
- Confirm US eligibility.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot (executor worker, poteto-mode) | Built the three views, the mock contract client, tests and screenshots in `web/`. Key prompt: "Build the public explorer, payer and auditor views side by side against a mock contract client with a small documented interface. Make the third payment reveal the clear high point. Show a visible testnet and mock token label." |
