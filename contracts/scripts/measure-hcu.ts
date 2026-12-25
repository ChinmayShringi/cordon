// Measures HCU (homomorphic complexity units) per payment on the local FHEVM mock.
// Run: npx hardhat run scripts/measure-hcu.ts
// Writes scripts/hcu-results.json. Local mock only; nothing is deployed to a public network.
import { writeFileSync } from 'node:fs';

import { network } from 'hardhat';

const USD = 1_000_000n;
const LIMIT = 10_000n * USD;
const TX_HCU_LIMIT = 20_000_000;
const DEPTH_HCU_LIMIT = 5_000_000;

const { fhevm, viem } = await network.create();
const [deployer, alice, bob, carol, auditor] = await viem.getWalletClients();
const publicClient = await viem.getPublicClient();

const token = await viem.deployContract('ThresholdToken', [auditor.account.address, LIMIT]);
for (const w of [alice, bob]) await token.write.mint([w.account.address, 1_000_000n * USD], { account: deployer.account });

async function pay(sender: typeof alice, units: bigint) {
  const enc = await fhevm.helpers.encryptUint64({ value: units, contractAddress: token.address, userAddress: sender.account.address });
  const hash = await token.write.confidentialTransfer([carol.account.address, enc.externalEuint64, enc.inputProof], {
    account: sender.account,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('payment failed');
  const hcu = await fhevm.computeTransactionHCU(hash);
  return { transactionHCU: hcu.globalHCU, depthHCU: hcu.maxHCUDepth, gasUsed: receipt.gasUsed.toString() };
}

async function auditorSees(sender: typeof alice) {
  const day = await token.read.currentDay();
  const view = await token.read.auditorView([sender.account.address, day]);
  return (await fhevm.helpers.decryptUint64({ euint64: view, contractAddress: token.address, userAddress: auditor.account.address })).toString();
}

const plan: Array<[string, typeof alice, bigint]> = [
  ['alice payment 1: 4,000 USD (first counted transfer of the day for alice)', alice, 4_000n * USD],
  ['alice payment 2: 4,000 USD (running total 8,000)', alice, 4_000n * USD],
  ['alice payment 3: 4,000 USD (running total 12,000, over limit)', alice, 4_000n * USD],
  ['alice payment 4: 4,000 USD (still over limit)', alice, 4_000n * USD],
  ['bob payment 1: 9,000 USD (new sender, under limit)', bob, 9_000n * USD],
  ['bob payment 2: 1,500 USD (running total 10,500, over limit)', bob, 1_500n * USD],
];

const rows = [];
for (const [label, sender, units] of plan) {
  const m = await pay(sender, units);
  const seen = await auditorSees(sender);
  rows.push({ label, ...m, auditorView: seen, pctOfTxLimit: Number(((m.transactionHCU / TX_HCU_LIMIT) * 100).toFixed(2)) });
}

const max = Math.max(...rows.map((r) => r.transactionHCU));
const maxDepth = Math.max(...rows.map((r) => r.depthHCU));
const result = {
  network: 'local FHEVM mock (Hardhat in-process, chain id 31337)',
  paymentPath: 'ThresholdToken.confidentialTransfer straight from sender to payee; counting happens inside the token',
  limits: { transactionHCU: TX_HCU_LIMIT, depthHCU: DEPTH_HCU_LIMIT },
  dailyLimitUnits: LIMIT.toString(),
  payments: rows,
  maxTransactionHCU: max,
  maxDepthHCU: maxDepth,
  allUnderLimits: max <= TX_HCU_LIMIT && maxDepth <= DEPTH_HCU_LIMIT,
};

console.log('HCU per payment, local mock. Each payment = one ERC-7984 confidentialTransfer, counted inside the token.');
for (const r of rows) {
  console.log(
    `  ${r.label}: transaction HCU ${r.transactionHCU} (${r.pctOfTxLimit}% of ${TX_HCU_LIMIT}), depth HCU ${r.depthHCU}, gas used ${r.gasUsed}, auditor view ${r.auditorView}`,
  );
}
console.log(`  max transaction HCU ${max}, max depth HCU ${maxDepth}, all under limits: ${result.allUnderLimits}`);
writeFileSync(new URL('./hcu-results.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
