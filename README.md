# Cordon

Payment amounts stay encrypted until a sender passes a published daily limit. Then an auditor can read
that sender's total for that day, and nothing else.

A company that pays in stablecoins shows every amount to everyone. A company that hides every amount
cannot show an auditor the one day that matters. Cordon does both: the token itself keeps an encrypted
running total for each sender and day, and decides, still encrypted, what the auditor may read.

It is built on the Zama Protocol for BNB Smart Chain testnet, with a test token that has no value.
**Status:** runs on a local mock. The contract is not deployed yet.

## Who can read what

| | Anyone | Sender | Payee | Auditor |
|---|---|---|---|---|
| Who paid whom, and when | yes | yes | yes | yes |
| The amount of one payment | no | yes | yes | no |
| The sender's total for the day | no | yes | no | only after it passes the limit |
| Whether the sender passed the limit | no | yes | no | yes |

Below the limit, the auditor decrypts a 0. The contract computes that 0 or the total with encrypted
numbers, so nobody can tell from outside which of the two it stored.

In this demo the auditor's key is public on purpose, so that you can play the auditor without a wallet.
It holds no funds. In real use only the auditor would have it.

## Try it

It needs Node 22 or newer.

```bash
cd web && npm start     # http://localhost:8770, on a local stand-in for the contract
```

Send the three demo payments of 4,000. The limit is 10,000. The auditor reads 0, then 0, then 12,000.

## How it works

- `contracts/src/ThresholdToken.sol` is an ERC-7984 token. It counts inside `_update`, which every
  transfer goes through, so no transfer between two accounts can skip the count.
- For each payment it adds the encrypted amount to the encrypted total, compares that with the limit,
  and selects either 0 or the total for the auditor.
- Each sender has one total per UTC day, so an earlier day stays readable. A total never wraps to 0.
- One payment costs at most 5.64% of the protocol's compute limit for a transaction, measured on the
  local mock.
- `web/` shows the same payments as anyone, the sender and the auditor see them.

## Tests

```bash
cd contracts && npm install --legacy-peer-deps && npx hardhat test    # 32 tests
cd web && npm test                                                    # 80 tests, needs Chrome
```

The contract tests cover the limit itself, split payments, a change of day, two senders, and who may
decrypt what. Some of them run the page's own chain client against the real contract.

## What it does not do

- Addresses and times stay public.
- It does not connect wallets that belong to the same person: each wallet has its own total.
- A day is a UTC calendar day, not the last 24 hours.
- The contract stores the whole history in lists that grow without end. A real token would leave that to an
  indexer.
- Only payments in this token are counted. Its faucet is open and it has no value.
- It is a demo, not legal advice and not a compliance product.

## Credits

Built by Chinmay Shringi with two AI coding tools, Claude Code and Grok Bot. They wrote the code and the
tests, and each checked the other's work. `docs/AI_LOG.md` lists what each one did.

The project started from Zama's [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template)
(BSD-3-Clause-Clear, see `contracts/LICENSE-zama-template`). The token builds on OpenZeppelin
Confidential Contracts (MIT). The rest is under the MIT licence: see `LICENSE`.
