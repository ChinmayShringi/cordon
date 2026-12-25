# web: threshold disclosure explorer

Build step 3 of `../BRIEF.md`. A static TypeScript page with three views side by side: the public
explorer, the payer, and the auditor. It reaches the chain only through a chain adapter. Today that is
the **local stand-in** over a mock contract client: no contract is deployed and nothing is sent to any
chain. Every value on the page is mock data, and the page says so with the "Local stand-in",
"TESTNET ONLY" and "MOCK TOKEN tmUSD" labels. A live adapter shows "Live on BSC testnet (chain 97)".

## Visual idea

A sealed ledger. The page looks like a ruled paper record. In the public explorer every payment
amount is a black redaction bar marked "encrypted". The auditor panel is a dark sealed block that
reads 0. On the third demo payment of 4,000, Alice's daily total reaches 12,000 and passes the
10,000 limit. The auditor panel opens into a red-stamped "Disclosed" block showing 12,000, and the
third step gets a "LIMIT PASSED" stamp.

## Run

```bash
cd web
npm start          # serves this folder at http://localhost:8770
```

The compiled JavaScript (`*.js` in this folder) is committed, so no build is needed to open the
page. To rebuild it from `src/` after `npm install --legacy-peer-deps` in `../contracts`:

```bash
npm run build
```

## Test

```bash
cd web
npm test                                   # unit tests and headless Chrome checks
npm run screenshots                        # the same, and writes screenshots/
```

The browser checks look for Chrome in `CHROME`, then the macOS app path, then `google-chrome`. They drive it through the DevTools protocol
with Node's built-in WebSocket, so there are no npm dependencies in this folder.

## Wallet, demo auditor and states

**Demo auditor.** The button "Demo auditor · read-only public key, no funds" opens the auditor view
without a wallet. On BSC testnet it uses a public, read-only, zero-fund demo key: it can decrypt auditor
views and cannot send anything. It never reads amounts, balances or raw totals. In the local stand-in no
key exists or is used.

**Connect wallet.** A separate path through the browser wallet. It accepts chain 97 only and offers to
switch from any other chain. It never asks for a signature in the stand-in.

**States.** `src/ui-state.ts` holds one value: no wallet, wrong network, connecting, ready, encrypting,
signing, sending, confirming, decrypting or failed. A second click while busy does nothing. A failure
while sending or confirming offers "Check status", which only reads, so nothing is paid twice.

To rehearse in the stand-in: `?fail=signing` (or `encrypting`, `sending`, `confirming`, `decrypting`)
fails that stage once, and `?pace=1500` sets how many milliseconds each simulated stage takes.

## Plugging in the live client

1. Implement `ChainAdapter` from `src/chain-adapter.ts` with `mode: "live"`. `src/wallet.ts` already
   does connect, chain 97 check and network switch.
2. Return it from `createChainAdapter` in `src/chain.ts`.
3. Run `npm run build`.

The adapter owns the contract address, the FHE relayer and the demo auditor's public key material.
`write` must check chain 97 again before it asks for a signature. `payer` and `auditorView` are `null`
when the session may not decrypt them. Leave out `advanceDay` and `reset`; the page hides what is
missing. The page title and share tags in `index.html` still say "testnet mock" and need an edit then.

## Mock contract client interface

`src/mock-client.ts` is a local fake of `contracts/src/ThresholdToken.sol` on `main`. Amounts are
`bigint` token units with 6 decimals, so 1 USD = 1,000,000 units. The daily limit is 10,000 USD.

| Member | What it does |
|---|---|
| `createMockClient({ dailyLimit?, day?, auditor? })` | New client with mock balances for Alice and Bob. |
| `client.dailyLimit`, `client.auditor`, `client.accounts` | Read-only config. |
| `client.currentDay()` | Current UTC day index. |
| `client.advanceDay()` | Moves to the next UTC day and returns it. |
| `client.mint(to, amount)` | Open faucet. Not counted. |
| `client.burn(from, amount)` | Burn. Not counted. |
| `client.transfer(from, to, amount)` | Transfer. Counted for `from` unless `from === to`. |
| `client.balanceOf(account)` | Mock balance. |
| `client.publicLedger()` | Every action, oldest first, with no amounts. |
| `client.payerView(sender, day?)` | The sender's own amounts, balance and daily total. |
| `client.auditorView(sender, day?)` | What the auditor may decrypt for that sender and day. |
| `client.subscribe(listener)` | Called after every change. Returns an unsubscribe function. |

Each write returns `{ index, kind, counted, moved }`.

Rules copied from the contract:

- Every transfer between two different accounts is counted for the sender on the current UTC day.
- Mints, burns and transfers to oneself are not counted.
- The amount counted is the amount actually moved, which is 0 when the sender lacks the balance.
- Each sender has a total per UTC day, so an earlier day stays readable after later payments.
- The running total saturates at uint64 max and never wraps to 0.
- The auditor view is 0 while the sender's daily total is at or below the limit, and the total once
  the sender passes it.

## Numbers on the page

The compute unit figures (1,127,160 HCU maximum per payment, 5.64% of the 20,000,000 transaction
limit, maximum depth 748,000 of 5,000,000) come from `../contracts/scripts/hcu-results.json`. A unit
test checks that the page matches that file. The mock client does not measure compute units.

## Files

- `index.html`, `styles.css`: page and styles.
- `src/mock-client.ts`: mock contract client.
- `src/app.ts`: renders the three views from the adapter.
- `src/chain-adapter.ts`: the boundary between the page and a chain.
- `src/chain.ts`: picks the adapter.
- `src/stand-in.ts`: the local stand-in adapter over the mock client.
- `src/ui-state.ts`: the state machine and its copy.
- `src/wallet.ts`: browser wallet access, chain 97 only.
- `test/adapter.test.mjs`: unit tests for the state machine, wallet and stand-in adapter.
- `test/client.test.mjs`: unit tests for the client rules.
- `test/browser.test.mjs`: headless Chrome checks at 390px and 1280px, keyboard only, reduced motion.
- `screenshots/`: phone and desktop captures of the default, third payment, keyboard focus and
  reduced motion states.
