import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { network } from 'hardhat';
import { zeroHash } from 'viem';

// Mock token units: the ERC-7984 mock has 6 decimals, so 1 USD = 1_000_000 units.
const USD = 1_000_000n;
const LIMIT = 10_000n * USD;
const TX_HCU_LIMIT = 20_000_000; // documented default HCULimit.getMaxHCUPerTx()
const DEPTH_HCU_LIMIT = 5_000_000; // documented default HCULimit.getMaxHCUDepthPerTx()
const DAY = 86_400;
const U64_MAX = 2n ** 64n - 1n;
const NOT_AUTHORIZED = /not authorized to decrypt/;

void describe('ThresholdToken', async function () {
  const connection = await network.create();
  const { fhevm, viem, provider } = connection;
  const [deployer, alice, bob, carol, auditor, stranger] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  let token: Awaited<ReturnType<typeof viem.deployContract<'ThresholdToken'>>>;

  type Wallet = typeof alice;

  async function send(hash: Promise<`0x${string}`>) {
    const h = await hash;
    const receipt = await publicClient.waitForTransactionReceipt({ hash: h });
    assert.equal(receipt.status, 'success');
    return h;
  }

  /** Plain ERC-7984 transfer straight to the payee, with no disclosure contract in between. */
  async function pay(sender: Wallet, payee: string, units: bigint) {
    const enc = await fhevm.helpers.encryptUint64({
      value: units,
      contractAddress: token.address,
      userAddress: sender.account.address,
    });
    return send(
      token.write.confidentialTransfer([payee as `0x${string}`, enc.externalEuint64, enc.inputProof], {
        account: sender.account,
      }),
    );
  }

  async function day(): Promise<bigint> {
    return (await token.read.currentDay()) as bigint;
  }

  async function nextDay() {
    await provider.request({ method: 'evm_increaseTime', params: [DAY] });
    await provider.request({ method: 'evm_mine', params: [] });
  }

  async function auditorViewAt(sender: string, d: bigint): Promise<bigint> {
    const handle = await token.read.auditorView([sender as `0x${string}`, d]);
    return fhevm.helpers.decryptUint64({
      euint64: handle,
      contractAddress: token.address,
      userAddress: auditor.account.address,
    });
  }

  async function auditorDecrypt(sender: string): Promise<bigint> {
    return auditorViewAt(sender, await day());
  }

  async function senderDecryptTotal(who: Wallet, sender: string, d?: bigint): Promise<bigint> {
    const handle = await token.read.confidentialTotal([sender as `0x${string}`, d ?? (await day())]);
    return fhevm.helpers.decryptUint64({
      euint64: handle,
      contractAddress: token.address,
      userAddress: who.account.address,
    });
  }

  async function balance(holder: string): Promise<bigint> {
    const handle = await token.read.confidentialBalanceOf([holder as `0x${string}`]);
    if (handle === zeroHash) return 0n;
    return fhevm.cleartextDb.readUint64({ euint64: handle });
  }

  beforeEach(async function () {
    token = await viem.deployContract('ThresholdToken', [auditor.account.address, LIMIT]);
    for (const w of [alice, bob, carol]) {
      await token.write.mint([w.account.address, 1_000_000n * USD], { account: deployer.account });
    }
  });

  void it('starts with no bucket for a sender', async function () {
    assert.equal(await token.read.auditorView([alice.account.address, await day()]), zeroHash);
    assert.equal(await token.read.confidentialTotal([alice.account.address, await day()]), zeroHash);
  });

  void it('mints are not counted as payments', async function () {
    assert.equal(await token.read.auditorView([alice.account.address, await day()]), zeroHash);
    assert.equal(await balance(alice.account.address), 1_000_000n * USD);
  });

  void it('under limit: auditor view decrypts to 0', async function () {
    await pay(alice, carol.account.address, 4_000n * USD);
    assert.equal(await auditorDecrypt(alice.account.address), 0n);
    assert.equal(await senderDecryptTotal(alice, alice.account.address), 4_000n * USD);
  });

  void it('exactly at limit: auditor view decrypts to 0', async function () {
    await pay(alice, carol.account.address, LIMIT);
    assert.equal(await auditorDecrypt(alice.account.address), 0n);
    assert.equal(await senderDecryptTotal(alice, alice.account.address), LIMIT);
  });

  void it('over limit: auditor view decrypts to the real total', async function () {
    await pay(alice, carol.account.address, LIMIT + 1n);
    assert.equal(await auditorDecrypt(alice.account.address), LIMIT + 1n);
  });

  void it('split payments: 3 x 4,000 USD under a 10,000 USD limit shows 0, 0, then 12,000', async function () {
    const carolBefore = await balance(carol.account.address);
    const seen: bigint[] = [];
    for (let i = 0; i < 3; i++) {
      await pay(alice, carol.account.address, 4_000n * USD);
      seen.push(await auditorDecrypt(alice.account.address));
    }
    assert.deepEqual(seen, [0n, 0n, 12_000n * USD]);
    assert.equal((await balance(carol.account.address)) - carolBefore, 12_000n * USD);
  });

  void it('day change: a new UTC day starts a fresh bucket', async function () {
    for (let i = 0; i < 3; i++) await pay(alice, carol.account.address, 4_000n * USD);
    assert.equal(await auditorDecrypt(alice.account.address), 12_000n * USD);

    await nextDay();
    const newDay = await day();
    assert.equal(await token.read.auditorView([alice.account.address, newDay]), zeroHash);

    await pay(alice, carol.account.address, 4_000n * USD);
    assert.equal(await auditorDecrypt(alice.account.address), 0n);
    assert.equal(await senderDecryptTotal(alice, alice.account.address), 4_000n * USD);
  });

  void it('two senders: buckets are independent', async function () {
    for (let i = 0; i < 3; i++) await pay(alice, carol.account.address, 4_000n * USD);
    await pay(bob, carol.account.address, 9_000n * USD);
    assert.equal(await auditorDecrypt(alice.account.address), 12_000n * USD);
    assert.equal(await auditorDecrypt(bob.account.address), 0n);
    assert.equal(await senderDecryptTotal(bob, bob.account.address), 9_000n * USD);

    await pay(bob, carol.account.address, 1_500n * USD);
    assert.equal(await auditorDecrypt(bob.account.address), 10_500n * USD);
    assert.equal(await auditorDecrypt(alice.account.address), 12_000n * USD);
  });

  void it('auditor decrypt isolation: auditor reads the view, never the raw total', async function () {
    await pay(alice, carol.account.address, 4_000n * USD);
    const d = await day();
    const view = await token.read.auditorView([alice.account.address, d]);
    const total = await token.read.confidentialTotal([alice.account.address, d]);
    assert.notEqual(view, total);

    assert.equal(
      await fhevm.helpers.decryptUint64({ euint64: view, contractAddress: token.address, userAddress: auditor.account.address }),
      0n,
    );
    await assert.rejects(
      fhevm.helpers.decryptUint64({ euint64: total, contractAddress: token.address, userAddress: auditor.account.address }),
      NOT_AUTHORIZED,
    );
    assert.equal(await senderDecryptTotal(alice, alice.account.address), 4_000n * USD);
    await assert.rejects(
      fhevm.helpers.decryptUint64({ euint64: view, contractAddress: token.address, userAddress: alice.account.address }),
      NOT_AUTHORIZED,
    );
    for (const who of [stranger, bob]) {
      await assert.rejects(
        fhevm.helpers.decryptUint64({ euint64: view, contractAddress: token.address, userAddress: who.account.address }),
        NOT_AUTHORIZED,
      );
      await assert.rejects(
        fhevm.helpers.decryptUint64({ euint64: total, contractAddress: token.address, userAddress: who.account.address }),
        NOT_AUTHORIZED,
      );
    }
    // Test-only cleartext read (bypasses the ACL): the stored view really is 0 while the total is 4,000.
    assert.equal(await fhevm.cleartextDb.readUint64({ euint64: view }), 0n);
    assert.equal(await fhevm.cleartextDb.readUint64({ euint64: total }), 4_000n * USD);
  });

  void it('fix 1: a direct transfer straight to the payee is counted', async function () {
    const carolBefore = await balance(carol.account.address);
    await pay(alice, carol.account.address, 50_000n * USD);
    assert.equal((await balance(carol.account.address)) - carolBefore, 50_000n * USD);
    assert.equal(await auditorDecrypt(alice.account.address), 50_000n * USD);
  });

  void it('fix 1: confidentialTransferFrom by an operator is counted for the holder', async function () {
    await token.write.setOperator([bob.account.address, 2n ** 48n - 1n], { account: alice.account });
    const enc = await fhevm.helpers.encryptUint64({
      value: 11_000n * USD,
      contractAddress: token.address,
      userAddress: bob.account.address,
    });
    await send(
      token.write.confidentialTransferFrom(
        [alice.account.address, carol.account.address, enc.externalEuint64, enc.inputProof],
        { account: bob.account },
      ),
    );
    assert.equal(await auditorDecrypt(alice.account.address), 11_000n * USD);
    assert.equal(await token.read.auditorView([bob.account.address, await day()]), zeroHash);
  });

  void it('fix 1: confidentialTransferAndCall is counted', async function () {
    const enc = await fhevm.helpers.encryptUint64({
      value: 12_000n * USD,
      contractAddress: token.address,
      userAddress: alice.account.address,
    });
    await send(
      token.write.confidentialTransferAndCall([carol.account.address, enc.externalEuint64, enc.inputProof, '0x'], {
        account: alice.account,
      }),
    );
    assert.equal(await auditorDecrypt(alice.account.address), 12_000n * USD);
  });

  void it('fix 1: burns are not counted as payments', async function () {
    await pay(alice, carol.account.address, 4_000n * USD);
    await token.write.burn([20_000n * USD], { account: alice.account });
    assert.equal(await senderDecryptTotal(alice, alice.account.address), 4_000n * USD);
    assert.equal(await auditorDecrypt(alice.account.address), 0n);
  });

  void it('no payee can read the sender total, not even after the first payment of the day', async function () {
    for (const payee of [carol, bob]) {
      await pay(alice, payee.account.address, 4_000n * USD);
      const total = await token.read.confidentialTotal([alice.account.address, await day()]);
      await assert.rejects(
        fhevm.helpers.decryptUint64({ euint64: total, contractAddress: token.address, userAddress: payee.account.address }),
        NOT_AUTHORIZED,
      );
    }
    assert.equal(await senderDecryptTotal(alice, alice.account.address), 8_000n * USD);
  });

  void it('a transfer to oneself is not a payment', async function () {
    await pay(alice, alice.account.address, 11_000n * USD);
    assert.equal(await token.read.auditorView([alice.account.address, await day()]), zeroHash);
    assert.equal(await balance(alice.account.address), 1_000_000n * USD);
  });

  void it('fix 2: the previous day stays readable after a payment on a later day', async function () {
    for (let i = 0; i < 3; i++) await pay(alice, carol.account.address, 4_000n * USD);
    const yesterday = await day();
    assert.equal(await auditorViewAt(alice.account.address, yesterday), 12_000n * USD);

    await nextDay();
    await pay(alice, carol.account.address, 1n);

    assert.equal(await auditorViewAt(alice.account.address, yesterday), 12_000n * USD);
    assert.equal(await senderDecryptTotal(alice, alice.account.address, yesterday), 12_000n * USD);
    assert.equal(await auditorDecrypt(alice.account.address), 0n);
    assert.equal(await senderDecryptTotal(alice, alice.account.address), 1n);

    // Isolation still holds for the old day's handles.
    const oldTotal = await token.read.confidentialTotal([alice.account.address, yesterday]);
    await assert.rejects(
      fhevm.helpers.decryptUint64({ euint64: oldTotal, contractAddress: token.address, userAddress: auditor.account.address }),
      NOT_AUTHORIZED,
    );
  });

  void it('fix 3: the running total saturates at uint64 max instead of wrapping to 0', async function () {
    await token.write.mint([alice.account.address, 2n ** 63n], { account: deployer.account });
    await pay(alice, carol.account.address, 2n ** 63n);
    assert.equal(await auditorDecrypt(alice.account.address), 2n ** 63n);

    // Carol returns the funds, then alice pays 2^63 again: the plain sum would be 2^64, which wraps to 0.
    await pay(carol, alice.account.address, 2n ** 63n);
    await pay(alice, carol.account.address, 2n ** 63n);

    assert.equal(await senderDecryptTotal(alice, alice.account.address), U64_MAX);
    assert.equal(await auditorDecrypt(alice.account.address), U64_MAX);
  });

  void it('first test: compute units per payment stay under the 20 million HCU limit', async function () {
    const labels = ['payment 1 (4,000)', 'payment 2 (8,000)', 'payment 3 (12,000, over limit)', 'payment 4 (still over)'];
    console.log('HCU per direct payment on the local mock:');
    for (let i = 0; i < labels.length; i++) {
      const hash = await pay(alice, carol.account.address, 4_000n * USD);
      const hcu = await fhevm.computeTransactionHCU(hash);
      console.log(
        `  ${labels[i]}: transaction HCU ${hcu.globalHCU}, depth HCU ${hcu.maxHCUDepth}, ${((hcu.globalHCU / TX_HCU_LIMIT) * 100).toFixed(2)}% of ${TX_HCU_LIMIT}`,
      );
      assert.ok(hcu.globalHCU > 0, 'HCU was measured');
      assert.ok(hcu.globalHCU <= TX_HCU_LIMIT, 'under the transaction HCU limit');
      assert.ok(hcu.maxHCUDepth <= DEPTH_HCU_LIMIT, 'under the depth HCU limit');
    }
  });
});
