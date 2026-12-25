# Task: bnb-chain-ui

UI states and a chain adapter boundary in `web/`, ready for a BSC testnet (chain 97) client.

## Done

- `web/src/chain-adapter.ts`: the only way the page reaches a chain. `web/src/chain.ts` picks it.
- `web/src/ui-state.ts`: one discriminated union for wallet and transaction state.
- `web/src/stand-in.ts`: the local stand-in over the unchanged mock client.
- "Local stand-in" badge, "Connect wallet", and the demo auditor button.
- First test from `BRIEF.md`, run before building: `cd contracts && npx hardhat test`, 19 passing.
- `cd web && npm test`: 67 passing (36 earlier, 31 new), with no browser console errors.
- The earlier browser checks now load the page with `?pace=0`. Their assertions are unchanged.
- Refreshed `web/screenshots/`.

## Next

- Deploy script and live `ChainAdapter`. See "Plugging in the live client" in `web/README.md`.
- Edit the page title and share tags in `web/index.html` when the page goes live.

## Blocked

- Nothing.

## Not checked

- A real wallet extension, a real chain, macOS, real phones, and browsers other than headless Chrome.
  Wallet paths ran against a test double that holds no key.

## What only the user can do

- Review and merge the draft pull request.
- Create the demo auditor key, deploy to BSC testnet, host the page.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-25 | Grok Build cloud agent (poteto-mode) | Adapter boundary, state machine, tests and screenshots in `web/`. Key prompt: "Build the live BSC testnet (chain 97) UI state machine and a clean chain-adapter boundary in web/." |
