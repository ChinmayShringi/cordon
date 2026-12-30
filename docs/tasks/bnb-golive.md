# Task: bnb-golive

Go-live script in `scripts/`. It checks a deployed token, then writes that address into a temp or real tree and builds. `--check` only reads BSC testnet.

## Done

- `scripts/go-live.mjs` validates an EIP-55 token address and an `https://` page URL before any write.
- A normal run calls `--check` first and writes nothing if that check fails. `--skip-check` is for tests.
- A successful run updates `web/src/deployment.ts`, `web/index.html`, `README.md`, `STATUS.md`, `web/README.md` and `contracts/README.md`, then runs `build`, `build:live` and `check:live`. A failed step restores the previous bytes.
- A second run with the same inputs leaves those files unchanged.
- `--check` reads chain id 97, bytecode, `dailyLimit` 10,000 with 6 decimals, and the public demo auditor from `web/src/live/auditor.ts`. It sends no transaction and asks for no key.
- Stand-in page tests open `?stand-in` by name. One adapter test wires a temp copy with go-live and reruns the quick page suite.
- After 22:55 UTC, `contracts/hardhat.config.ts` starts the local chain one hour ahead.
- `node --test scripts/go-live.test.mjs`: 10 passing. Tests use a temp copy and a fake JSON-RPC server. The real deployment files stay unchanged.
- `cd web && npm test`: 81 passing. `cd contracts && npx hardhat test`: 32 passing.
- First test from `BRIEF.md`: `npx hardhat test` in `contracts/` reported 32 passing. Compute units stayed under 20 million. The auditor view decrypted to 0 at or under the limit.

## Next

- After the user deploys, run `node scripts/go-live.mjs <token> <page>`. That command checks the token first.
- Host the page. This task does not deploy, host or publish.

## Blocked

- Nothing in the script. A real check against BSC testnet needs a deployed token.

## What only the user can do

- Deploy the token with their wallet.
- Host the page and give the public `https://` address.
- Review and merge the draft pull request.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-26 | Grok Build cloud agent (poteto-mode) | `scripts/go-live.mjs`, its tests, and this task file. Key prompt: "Deliverable: node scripts/go-live.mjs <token address> <page address> (plus --check mode)". |
| 2026-12-30 | Grok Build cloud agent (poteto-mode) | Review fixes: stand-in query, midnight chain clock, check-before-write, README updates. Key prompt: "New review round on hack-bnb PR #15". |
