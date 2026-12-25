import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, it, mock } from 'node:test';

import { artifacts, network } from 'hardhat';
import { keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import Cordon, { DEMO_AUDITOR } from '../ignition/modules/ThresholdToken.ts';
import type { Session, Step } from '../../web/src/chain-adapter.ts';
import { TOKEN_ABI } from '../../web/src/live/abi.ts';
import { createLiveAdapter } from '../../web/src/live/adapter.ts';
import { createReader } from '../../web/src/live/reader.ts';

// The page's live adapter against the real contract on a local chain. Only the wallet is a test double:
// it reports chain 97 while the transactions go to the local chain.
const USD = 1_000_000n;
const LIMIT = 10_000n * USD;
const DAY = 86_400;

void describe('the live adapter behind the web page', async function () {
  const { fhevm, viem, provider } = await network.create();
  const [alice, bob, carol, auditor] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const wallets = { alice, bob };
  const session = (w: typeof alice): Session => ({ role: 'wallet', account: w.account.address.toLowerCase() });

  async function setup() {
    const token = await viem.deployContract('ThresholdToken', [auditor.account.address, LIMIT]);
    const state = { active: wallets.alice, chainId: 97, encrypted: 0, permits: 0, beforeSubmit: () => {} };
    const readAs = (w: typeof alice, onPermit: () => void) =>
      createReader({
        client: fhevm.client,
        contractAddress: token.address,
        signerAddress: w.account.address,
        signer: { signTypedData: (data: never) => (onPermit(), w.signTypedData(data)) },
        retryForMs: 0,
      });
    const adapter = createLiveAdapter({
      payee: { name: 'Carol', address: carol.account.address },
      wallet: () => ({
        async request({ method }) {
          if (method === 'eth_chainId') return '0x' + state.chainId.toString(16);
          if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [state.active.account.address];
          throw new Error('unexpected wallet request ' + method);
        },
      }),
      view: (functionName, args = []) =>
        publicClient.readContract({ address: token.address, abi: TOKEN_ABI, functionName, args } as never),
      async encrypt(value, userAddress) {
        state.encrypted += 1;
        const input = await fhevm.helpers.encryptUint64({ value, contractAddress: token.address, userAddress: userAddress as `0x${string}` });
        state.beforeSubmit();
        return { handle: input.externalEuint64, proof: input.inputProof };
      },
      submit: (call, from) => {
        const signer = [alice, bob].find((w) => w.account.address.toLowerCase() === from.toLowerCase())!;
        return signer.writeContract({ address: token.address, abi: TOKEN_ABI, ...call } as never);
      },
      confirm: async (hash) => (await publicClient.waitForTransactionReceipt({ hash })).status === 'success',
      readAsWallet: (account) =>
        readAs([alice, bob].find((w) => w.account.address.toLowerCase() === account)!, () => (state.permits += 1)),
      readAsAuditor: readAs(auditor, () => {}),
    });
    return { adapter, state, token };
  }

  let page: Awaited<ReturnType<typeof setup>>;
  const me = alice.account.address.toLowerCase();
  const payee = carol.account.address.toLowerCase();
  const none = () => {};

  beforeEach(async () => {
    page = await setup();
  });

  void it('knows the same functions as the compiled contract', async () => {
    const { abi } = await artifacts.readArtifact('ThresholdToken');
    const plain = (x: any): any =>
      x.map((p: any) => ({ name: p.name, type: p.type, ...(p.components ? { components: plain(p.components) } : {}) }));
    for (const f of TOKEN_ABI) {
      const real = (abi as any[]).find((x) => x.type === 'function' && x.name === f.name && x.inputs.length === f.inputs.length);
      assert.ok(real, f.name);
      const types = (list: any) => plain(list).map((p: any) => ({ type: p.type, components: p.components }));
      assert.deepEqual(types(f.inputs), types(real.inputs), f.name);
      assert.deepEqual(types(f.outputs), types(real.outputs), f.name);
      assert.equal(f.stateMutability, real.stateMutability, f.name);
    }
  });

  void it('is deployed with the public demo auditor and a limit of 10,000', async () => {
    const connection = await network.create();
    const { token } = await connection.ignition.deploy(Cordon);
    const source = readFileSync(new URL('../../web/src/live/auditor.ts', import.meta.url), 'utf8');
    const phrase = /DEMO_AUDITOR_PHRASE = "([^"]+)"/.exec(source)![1]!;
    assert.equal(privateKeyToAccount(keccak256(toBytes(phrase))).address, DEMO_AUDITOR);
    assert.equal(await token.read.auditor(), DEMO_AUDITOR);
    assert.equal(await token.read.dailyLimit(), LIMIT);
  });

  void it('opens for a visitor without a wallet, before anyone paid', async () => {
    const reading = await page.adapter.read(null);
    assert.equal(reading.ledger.length, 0);
    assert.equal(reading.senders.length, 1);
    assert.equal(reading.payer, null);
    assert.equal(reading.auditorView, 0n);
    assert.equal(reading.firstDay, reading.today);
    assert.equal(reading.dailyLimit, LIMIT);
  });

  void it('discloses the total to the auditor at the third payment of 4,000, and never before', async () => {
    const { adapter, state } = page;
    const mint = await adapter.write({ kind: 'mint', to: me, amount: 20_000n * USD }, none);
    assert.match(mint.txHash!, /^0x[0-9a-f]{64}$/, 'the page can link the transaction');
    const seen: [bigint, bigint | null][] = [];
    for (let i = 0; i < 3; i++) {
      const steps: Step[] = [];
      await adapter.write({ kind: 'pay', from: me, to: payee, amount: 4_000n * USD }, (s) => steps.push(s));
      assert.deepEqual(steps, ['encrypting', 'signing', 'sending', 'confirming']);
      const r = await adapter.read(session(alice));
      seen.push([r.payer!.total, r.auditorView]);
    }
    assert.deepEqual(seen, [[4_000n * USD, 0n], [8_000n * USD, 0n], [12_000n * USD, 12_000n * USD]]);
    assert.equal(state.permits, 1, 'the wallet signs one permit, not one per read');

    const r = await adapter.read(session(alice));
    assert.equal(r.payer!.balance, 8_000n * USD);
    assert.deepEqual(r.ledger.map((a) => a.kind), ['mint', 'payment', 'payment', 'payment']);
    assert.deepEqual(r.ledger.map((a) => a.index), [1, 2, 3, 4]);
    assert.ok(r.ledger.every((a) => !('amount' in a) && !('moved' in a) && !('handle' in a)));
    assert.deepEqual(r.payer!.actions.map((a) => a.moved), [20_000n * USD, 4_000n * USD, 4_000n * USD, 4_000n * USD]);
  });

  void it('shows a visitor the ledger and the auditor view, and no amounts of the payer', async () => {
    const { adapter } = page;
    await adapter.write({ kind: 'mint', to: me, amount: 20_000n * USD }, none);
    await adapter.write({ kind: 'pay', from: me, to: payee, amount: 11_000n * USD }, none);
    for (const visitor of [null, { role: 'demo-auditor' }, session(bob)] as Session[]) {
      const r = await adapter.read(visitor, me);
      assert.equal(r.payer, null);
      assert.equal(r.auditorView, 11_000n * USD);
      assert.equal(r.ledger.length, 2);
    }
    const asBob = await adapter.read(session(bob));
    assert.equal(asBob.senders[0]!.name, 'You');
    assert.equal(asBob.senders[1]!.address, me);
    assert.equal(asBob.payer!.balance, 0n);
  });

  void it('names mints, burns and transfers to oneself, and counts none of them', async () => {
    const { adapter } = page;
    await adapter.write({ kind: 'mint', to: me, amount: 50_000n * USD }, none);
    await adapter.write({ kind: 'burn', from: me, amount: 1_000n * USD }, none);
    await adapter.write({ kind: 'pay', from: me, to: me, amount: 30_000n * USD }, none);
    const r = await adapter.read(session(alice));
    assert.deepEqual(r.ledger.map((a) => [a.kind, a.counted]), [['mint', false], ['burn', false], ['self-transfer', false]]);
    assert.equal(r.payer!.total, 0n);
    assert.equal(r.auditorView, 0n);
    assert.equal(r.payer!.balance, 49_000n * USD);
  });

  void it('moves nothing when the balance is too low, and shows 0', async () => {
    const { adapter } = page;
    await adapter.write({ kind: 'pay', from: me, to: payee, amount: 11_000n * USD }, none);
    const r = await adapter.read(session(alice));
    assert.equal(r.payer!.actions[0]!.moved, 0n);
    assert.equal(r.payer!.total, 0n);
    assert.equal(r.auditorView, 0n);
  });

  void it('reads the newest 100 movements, says how many it leaves out, and never loses a payer', async () => {
    const { adapter, token } = page;
    // Bob pays over the limit, then someone floods the history with free mints.
    const bobs = bob.account.address.toLowerCase();
    page.state.active = bob;
    await adapter.write({ kind: 'mint', to: bobs, amount: 11_000n * USD }, none);
    await adapter.write({ kind: 'pay', from: bobs, to: payee, amount: 11_000n * USD }, none);
    for (let i = 0; i < 101; i++) await token.write.mint([alice.account.address, BigInt(i + 1)]);
    const r = await adapter.read(null);
    assert.ok(r.ledger.every((a) => a.kind === 'mint'));
    assert.deepEqual(r.senders.map((s) => s.address), [bobs], 'the auditor still finds the payer');
    assert.equal(r.auditorView, 11_000n * USD);
    assert.deepEqual(r.notShown, { actions: 3, senderDays: 0 });
    assert.equal(r.ledger.length, 100);
    assert.equal(r.ledger[0]!.index, 4);
    assert.equal(r.ledger.at(-1)!.index, 103);
  });

  void it('never asks for a signature on another chain or for another account', async () => {
    const { adapter, state } = page;
    state.chainId = 56;
    await assert.rejects(adapter.write({ kind: 'mint', to: me, amount: USD }, none), /chain 56, not BSC testnet/);
    await assert.rejects(adapter.write({ kind: 'pay', from: me, to: payee, amount: USD }, none), /chain 56/);
    assert.equal(state.encrypted, 0);
    state.chainId = 97;
    state.active = bob;
    await assert.rejects(adapter.write({ kind: 'pay', from: me, to: payee, amount: USD }, none), /different account/);
    state.active = alice;
    state.beforeSubmit = () => (state.chainId = 56);
    await assert.rejects(adapter.write({ kind: 'pay', from: me, to: payee, amount: USD }, none), /chain 56/);
    assert.equal((await adapter.read(null)).ledger.length, 0);
  });

  // The day test comes last, because the local chain cannot go back.
  void it('keeps an earlier day readable after the day changes', async (t) => {
    const { adapter, state } = page;
    await adapter.write({ kind: 'mint', to: me, amount: 30_000n * USD }, none);
    await adapter.write({ kind: 'pay', from: me, to: payee, amount: 11_000n * USD }, none);
    await provider.request({ method: 'evm_increaseTime', params: [DAY] });
    mock.timers.enable({ apis: ['Date'], now: Date.now() + DAY * 1000 });
    t.after(() => mock.timers.reset());
    await provider.request({ method: 'evm_mine', params: [] });
    const today = await adapter.read(session(alice));
    assert.equal(today.payer!.total, 0n);
    assert.equal(today.auditorView, 0n);
    assert.equal(today.firstDay, today.today - 1);
    const before = await adapter.read(session(alice), undefined, today.today - 1);
    assert.equal(before.payer!.total, 11_000n * USD);
    assert.equal(before.auditorView, 11_000n * USD);
    assert.equal(state.permits, 1, 'the old permit has expired, so the wallet signs a new one');
  });
});

void describe('the reader behind the live adapter', () => {
  const H = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as const;
  function fake(fail: (call: number) => Error | undefined) {
    const calls: string[][] = [];
    let permits = 0;
    const client = {
      generateTransportKeyPair: async () => ({}),
      signDecryptionPermit: async () => ((permits += 1), {}),
      async decryptValues({ encryptedValues }: { encryptedValues: string[] }) {
        calls.push(encryptedValues);
        const error = fail(calls.length);
        if (error) throw error;
        return encryptedValues.map((h) => ({ value: BigInt(h) }));
      },
    };
    const read = createReader({ client, contractAddress: '0x', signerAddress: '0x', signer: {}, retryForMs: 100, retryEveryMs: 5 });
    return { read, calls, permits: () => permits };
  }

  void it('waits for a value that is not ready yet', async () => {
    const f = fake((n) => (n < 4 ? new Error('ciphertext not ready') : undefined));
    assert.deepEqual(await f.read([H(7)]), [7n]);
    assert.equal(f.calls.length, 4);
    assert.equal(f.permits(), 1);
  });

  void it('gives up at once when it may not read the value, and in the end when it never comes', async () => {
    const refused = fake(() => new Error('user is not authorized to decrypt'));
    await assert.rejects(refused.read([H(7)]), /not authorized/);
    assert.equal(refused.calls.length, 1);
    const never = fake(() => new Error('not ready'));
    await assert.rejects(never.read([H(7)]), /not ready/);
    assert.ok(never.calls.length > 1);
  });

  void it('asks for every value once, in groups of 32, and needs no permit for an empty value', async () => {
    const f = fake(() => undefined);
    assert.deepEqual(await f.read([H(0)]), [0n]);
    assert.equal(f.permits(), 0);
    const many = Array.from({ length: 70 }, (_, i) => H(i + 1));
    await f.read([...many, ...many]);
    assert.deepEqual(f.calls.map((c) => c.length), [32, 32, 6]);
    await f.read(many);
    assert.equal(f.calls.length, 3);
  });
});
