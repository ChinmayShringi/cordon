# Task: bnb-first-visit

Live-mode first visit in `web/`. `web/src/live/`, `chain.ts`, `deployment.ts` and `contracts/` are unchanged.

## Done

- Step 0 faucet strip: mints 20,000 test dollars when the wallet cannot cover the remaining demo payments.
- One line of waiting copy while encrypting and while waiting for confirmation.
- No wallet and no sender: the auditor panel still shows a value and says "No sender yet".
- Any sender address can be inspected from the auditor panel.
- BscScan testnet links for the token and, optionally, each transaction.
- Notes for `notShown.actions` and `notShown.senderDays`.
- Live-mode title, description and share tags.
- `web/test/fake-live.js`, a `mode: "live"` test double. All its values are mock data.
- `cd web && npm test`: 80 passing (67 before, 13 new). `npm run build`, `build:live` and `check:live` pass.

## Next

- Transaction hashes. Add `txHash?: string` to `PublicAction` and to the `write` result in
  `web/src/chain-adapter.ts`. In `web/src/live/adapter.ts`, `write` can return `{ moved: null, txHash: hash }`.
  Ledger rows come from contract storage, which has no hash, so filling them needs an event log query.
- Before hosting, copy the live title and share tags into `web/index.html`: crawlers do not run scripts.

## Blocked

- Nothing.

## Not checked

- A real chain, a real wallet extension, Zama's service, macOS and real phones. Live mode ran against the
  test double only.

## What only the user can do

- Review and merge the draft pull request.
- Deploy the token and host the page.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-25 | Grok Build cloud agent (poteto-mode) | First-visit UI, tests and screenshots in `web/`. Key prompt: "Implement Cordon live-mode first-time visitor UI in web/", plus the Taste Studio UI/UX and SEO spec. |
