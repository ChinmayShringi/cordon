# Task: bnb-public-copy

Make go-live and the page tests work when `STATUS.md` is absent, and let two page-test runs share one machine.

## Done

- `scripts/go-live.mjs` updates `STATUS.md` when that file is present and skips it when it is not. The other files it writes stay required. A missing required file still stops the run. Writes stay atomic, and a second run with the same inputs leaves the files unchanged.
- `scripts/go-live.test.mjs` copies and hashes `STATUS.md` only when it exists. One new test runs go-live on a temp tree without `STATUS.md` and checks that the other files change.
- `web/test/adapter.test.mjs` copies `STATUS.md` into the temp tree only when the file is present.
- `web/test/browser.test.mjs` starts Chrome with `--remote-debugging-port=0` and reads the port from `DevToolsActivePort` in the profile folder. The local page server also binds a free port, so two runs do not share 8781.
- First test from `BRIEF.md`: `cd contracts && npx hardhat test`, 32 passing. Highest payment cost was 5.64% of the 20 million compute limit. The auditor view decrypted to 0 at or under the limit.
- `cd web && npm test`: 81 passing. `cd contracts && npx hardhat test`: 32 passing. `node --test scripts/go-live.test.mjs`: 11 passing.
- A throwaway copy without `STATUS.md`, `BRIEF.md` and `AGENTS.md`: `node --test scripts/go-live.test.mjs` 11 passing, `cd web && npm test` 81 passing.
- Two `cd web && npm test` runs at the same time in two copies: 81 passing and 81 passing.

## Next

- After this lands, a public tree without `STATUS.md` can run the script tests and the page tests.

## Blocked

- Nothing.

## What only the user can do

- Review and merge the draft pull request.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-30 | Grok Build cloud agent (poteto-mode) | Optional `STATUS.md` in go-live, the matching tests, free Chrome and page ports, and this task file. Key prompt: "Make STATUS.md optional in exactly those three places" and "Launch Chrome with --remote-debugging-port=0". |
