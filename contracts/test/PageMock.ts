import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { zeroHash } from 'viem';

import { ACCOUNTS, createMockClient } from '../../web/src/mock-client.ts';

const USD = 1_000_000n;
const LIMIT = 10_000n * USD;
const STEPS = 60;
const NAMES = ['alice', 'bob', 'carol'] as const;
type Name = (typeof NAMES)[number];

/** Mulberry32 by Tommy Ettinger, public domain. The same seed always gives the same plan. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

void describe('the mock client behind the web page', async function () {
  const { fhevm, viem, provider } = await network.create();
  const [deployer, alice, bob, carol, auditor] = await viem.getWalletClients();
  const wallets = { alice, bob, carol };

  void it(`matches the contract after each of ${STEPS} random actions`, async function () {
    const random = seededRandom(20261224);
    const pick = <T>(options: readonly T[]): T => options[Math.floor(random() * options.length)] as T;
    const token = await viem.deployContract('ThresholdToken', [auditor.account.address, LIMIT]);
    const page = createMockClient({ dailyLimit: LIMIT });
    const read = async (euint64: `0x${string}`) => (euint64 === zeroHash ? 0n : fhevm.cleartextDb.readUint64({ euint64 }));

    for (const name of NAMES) {
      const starting = page.balanceOf(ACCOUNTS[name].address) || 20_000n * USD;
      await token.write.mint([wallets[name].account.address, starting], { account: deployer.account });
      if (page.balanceOf(ACCOUNTS[name].address) === 0n) page.mint(ACCOUNTS[name].address, starting);
    }

    const firstDay = (await token.read.currentDay()) as bigint;
    const pageFirstDay = page.currentDay();
    let daysPassed = 0;

    const pay = async (from: Name, to: Name, amount: bigint) => {
      const sender = wallets[from].account;
      const encrypted = await fhevm.helpers.encryptUint64({
        value: amount,
        contractAddress: token.address,
        userAddress: sender.address,
      });
      await token.write.confidentialTransfer(
        [wallets[to].account.address, encrypted.externalEuint64, encrypted.inputProof],
        { account: sender },
      );
      page.transfer(ACCOUNTS[from].address, ACCOUNTS[to].address, amount);
    };

    for (let step = 1; step <= STEPS; step += 1) {
      const who = pick(NAMES);
      const amount = pick([0n, 1n, 2_500n * USD, 4_000n * USD, LIMIT, LIMIT + 1n, 30_000n * USD, 2_000_000n * USD]);
      const action = pick(['pay', 'pay', 'pay', 'pay', 'mint', 'burn', 'next day'] as const);
      if (action === 'pay') await pay(who, pick(NAMES), amount);
      if (action === 'mint') {
        await token.write.mint([wallets[who].account.address, amount], { account: deployer.account });
        page.mint(ACCOUNTS[who].address, amount);
      }
      if (action === 'burn') {
        await token.write.burn([amount], { account: wallets[who].account });
        page.burn(ACCOUNTS[who].address, amount);
      }
      if (action === 'next day') {
        await provider.request({ method: 'evm_increaseTime', params: [86_400] });
        await provider.request({ method: 'evm_mine', params: [] });
        page.advanceDay();
        daysPassed += 1;
      }

      for (const name of NAMES) {
        const onChain = wallets[name].account.address;
        const onPage = ACCOUNTS[name].address;
        const where = `step ${step}, ${action} by ${who}, checking ${name}`;
        assert.equal(await read(await token.read.confidentialBalanceOf([onChain])), page.balanceOf(onPage), `balance: ${where}`);
        for (const back of daysPassed > 0 ? [0, 1] : [0]) {
          const day = firstDay + BigInt(daysPassed - back);
          const pageDay = pageFirstDay + daysPassed - back;
          const view = (await token.read.auditorView([onChain, day])) as `0x${string}`;
          const total = (await token.read.confidentialTotal([onChain, day])) as `0x${string}`;
          assert.equal(view !== zeroHash, page.auditorView(onPage, pageDay).hasBucket, `has a bucket: ${where}`);
          assert.equal(await read(view), page.auditorView(onPage, pageDay).view, `auditor view: ${where}`);
          assert.equal(await read(total), page.payerView(onPage, pageDay).total, `daily total: ${where}`);
        }
      }
    }
  });
});
