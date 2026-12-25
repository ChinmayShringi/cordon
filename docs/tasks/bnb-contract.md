# Task: bnb-contract

## Done

- Build steps 1 and 2 in `contracts/`. `ThresholdToken` is an ERC-7984 mock token that counts every
  transfer inside `_update`. Totals are stored per sender and per UTC day. The running total saturates
  at `type(uint64).max`.
- Review fixes for draft PR #1:
  1. Direct transfers straight to the payee are counted, because counting moved into the token.
     Mints and burns are not counted.
  2. An earlier day's total and auditor view stay readable after a payment on a later day.
  3. Two payments of 2^63 units leave the auditor view at `type(uint64).max`, not 0.
- Reverted this branch's earlier edits to `STATUS.md` and `docs/AI_LOG.md`, as `AGENTS.md` now asks
  agents to write `docs/tasks/<task>.md` instead.
- Credited the Zama Hardhat template (BSD-3-Clause-Clear) and OpenZeppelin Confidential Contracts (MIT)
  in `contracts/README.md`.
- Local mock results: `npx hardhat test` gives 16 passing, 0 failing. Measured HCU per payment is
  758,064 to 758,096 for a sender's first counted transfer of the day and 1,127,096 after that, with
  maximum depth 748,000, against the 20,000,000 transaction limit. See `contracts/scripts/hcu-results.json`.

## Next

- Build step 3, the TypeScript web app with public explorer, payer, and auditor views.
- Claude's re-review of PR #1.

## Blocked

- Nothing.

## Needs the user

- A BSC testnet deployment needs the user's wallet. US eligibility is unconfirmed. Nothing was deployed.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot (executor worker, poteto-mode) | Built steps 1 and 2 in `contracts/`. Key prompt: "Build steps 1 and 2 and run the first test on the local mock network only. Report measured compute units per payment. Do not deploy." |
| 2026-12-24 | Grok Bot (executor worker, poteto-mode) | Addressed Claude's review of PR #1: moved counting into the token, stored totals per sender and day, saturating add, added tests, re-measured HCU. Key prompt: "Address every single issue raised in Claude's review" on draft PR #1. |
