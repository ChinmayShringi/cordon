# contracts

Threshold disclosure on Zama FHEVM, local mock only. Steps 1 and 2 of `../BRIEF.md`.

## What is here

- `src/ThresholdToken.sol`: an ERC-7984 mock token that counts every transfer inside the token, in an
  override of `_update`. Every transfer path goes through `_update` (`confidentialTransfer`,
  `confidentialTransferFrom`, and the `AndCall` variants), so a plain transfer straight to the payee is
  counted. Mints (`from == 0`), burns (`to == 0`) and transfers to oneself are not counted. The amount counted is the amount
  actually moved.
  Each sender has an encrypted running total per UTC day, stored per sender and per day, so an earlier
  day stays readable after later payments. The total saturates at `type(uint64).max` instead of
  wrapping to 0. The auditor may decrypt only the auditor view, which is 0 while the sender's daily
  total is at or below the published limit and the real daily total once the sender passes it. The raw
  total is allowed to the contract and the sender only.
- `test/ThresholdToken.ts`: under limit, exactly at limit, over limit, split payments, day change, two
  senders, auditor decrypt isolation, the three review fixes (direct transfer counted, earlier day
  preserved, no wrap on overflow), mints and burns not counted, and the HCU check.
- `scripts/measure-hcu.ts`: measures HCU per payment and writes `scripts/hcu-results.json`.

## Run (local mock, no network, no funds)

```bash
cd contracts
npm install --legacy-peer-deps
npx hardhat test
npx hardhat run scripts/measure-hcu.ts
```

`--legacy-peer-deps` is needed because `@openzeppelin/confidential-contracts@0.5.3` declares a peer of
`@fhevm/solidity@0.11.1`, while this project uses `@fhevm/solidity@0.14.9`. The contracts compile and
the tests pass with 0.14.9.

## Deploy to BSC testnet

Use a new wallet that holds nothing but free test BNB. Deploying takes about 2.4 million gas, and a payment about 1.6 million.

```bash
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY   # asks for the key, keeps it encrypted outside this folder
npm run deploy:testnet
npx hardhat --build-profile production ignition verify chain-97
```

The auditor is the public demo auditor of `../web/src/live/auditor.ts`, and the limit is 10,000. Then follow
"The live client" in `../web/README.md`. To rehearse without a network or a key, leave out `--network`:
`npx hardhat --build-profile production ignition deploy ignition/modules/ThresholdToken.ts`.

## Measured HCU per payment (local mock)

From `npx hardhat run scripts/measure-hcu.ts`, see `scripts/hcu-results.json`:

| Payment | Transaction HCU | Depth HCU |
|---|---|---|
| alice 1: 4,000 USD (first counted transfer of the day) | 1,127,160 | 748,000 |
| alice 2: 8,000 USD | 1,127,096 | 748,000 |
| alice 3: 12,000 USD (over limit) | 1,127,096 | 748,000 |
| alice 4: 16,000 USD (still over) | 1,127,096 | 748,000 |
| bob 1: 9,000 USD (first counted transfer of the day) | 1,127,128 | 748,000 |
| bob 2: 10,500 USD (over limit) | 1,127,096 | 748,000 |

The maximum is 1,127,160 HCU, 5.64% of the 20,000,000 transaction limit. The maximum
depth is 748,000, against the 5,000,000 depth limit.

The first transfer of a day starts from an encrypted 0. Starting from an empty handle would cost
less, but the sender's total would then be the payment's own handle, which the payee may decrypt.

## Credits

- Project layout, `package.json`, and `hardhat.config.ts` started from the Zama
  [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template) (BSD-3-Clause-Clear).
- `ThresholdToken` builds on OpenZeppelin Confidential Contracts 0.5.3 `ERC7984` and `FHESafeMath` (MIT).
- Uses `@fhevm/solidity` and `@fhevm/hardhat-plugin-v3` from Zama.

## Known limits

- Sender and payee addresses and payment timing stay public.
- A sender paying from unlinked wallets gets one bucket per wallet; unlinked wallets are not caught.
- The day is a UTC calendar day bucket, not a rolling 24 hour window.
- A refund from a payee back to a sender is itself a transfer, so it counts toward the payee's daily total.
- Only transfers of this token are counted. Payments in any other token, including Zama's cUSDCMock, are not.
- The open faucet and burn are for tests. Together they could move value without being counted.
- Nothing is deployed. A BSC testnet deployment needs the user's wallet.
- `recentSenderDays` is the auditor's work list: every sender and day with a counted payment, once. Free mints
  cannot push a payer out of it. Someone with many wallets can still make it long, at the price of a payment each.
- The contract stores every movement in a list, because public servers refuse searches through old events.
  The list grows without end, which is fine for a demo and too costly for a real token.
