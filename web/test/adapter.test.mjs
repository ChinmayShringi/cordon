// Unit tests for the UI state machine, the wallet helper and the stand-in adapter. Run from web/.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { INITIAL, canWrite, describe as notice, transition } from "../ui-state.js";
import { connectWallet, switchToBscTestnet, watchWallet } from "../wallet.js";
import { createStandInAdapter } from "../stand-in.js";
import { createChainAdapter } from "../chain.js";
import { DEPLOYMENT } from "../deployment.js";
import { ACCOUNTS, USD } from "../mock-client.js";

const WALLET = { role: "wallet", account: "0x1234000000000000000000000000000000005678" };
const AUDITOR = { role: "demo-auditor" };
const PAY = { op: "write", write: { kind: "pay", from: ACCOUNTS.alice.address, to: ACCOUNTS.carol.address, amount: 4_000n * USD } };
const connect = { op: "connect", role: "wallet" };

const play = (...events) => events.reduce(transition, INITIAL);
const start = (intent) => ({ type: "start", intent });
const step = (s) => ({ type: "step", step: s });
const connected = (connection) => ({ type: "connected", connection });
const failed = { type: "failed", reason: "boom." };

test("a payment walks encrypting, signing, sending, confirming, decrypting, then idle", () => {
  let state = INITIAL;
  const seen = [];
  for (const event of [start(PAY), step("signing"), step("sending"), step("confirming"), { type: "read" }, { type: "done" }]) {
    state = transition(state, event);
    seen.push(state.kind);
  }
  assert.deepEqual(seen, ["encrypting", "signing", "sending", "confirming", "decrypting", "no-wallet"]);
});

test("mint and burn start at signing, because their amounts are public", () => {
  assert.equal(play(start({ op: "write", write: { kind: "mint", to: "a", amount: 1n } })).kind, "signing");
  assert.equal(play(start({ op: "write", write: { kind: "burn", from: "a", amount: 1n } })).kind, "signing");
});

test("connecting ends in no wallet, wrong network or ready", () => {
  assert.deepEqual(play(start(connect), connected({ kind: "no-wallet" })), { kind: "no-wallet", missing: true });
  assert.deepEqual(play(start(connect), connected({ kind: "wrong-network", chainId: 56 })), { kind: "wrong-network", chainId: 56 });
  assert.deepEqual(play(start(connect), connected({ kind: "ready", session: WALLET })), { kind: "ready", session: WALLET });
  assert.deepEqual(play(start(connect), connected({ kind: "ready", session: WALLET }), { type: "leave" }), INITIAL);
});

test("while busy, a second start and a leave are ignored", () => {
  const busy = play(start(PAY));
  assert.equal(transition(busy, start(PAY)), busy);
  assert.equal(transition(busy, { type: "leave" }), busy);
  assert.equal(transition(INITIAL, step("sending")), INITIAL);
});

test("a failure before sending retries the same intent; after that it only reads", () => {
  for (const [events, during, retry] of [
    [[start(connect)], "connecting", connect],
    [[start(PAY)], "encrypting", PAY],
    [[start(PAY), step("signing")], "signing", PAY],
    [[start(PAY), step("sending")], "sending", { op: "read" }],
    [[start(PAY), step("confirming")], "confirming", { op: "read" }],
    [[start(PAY), { type: "read" }], "decrypting", { op: "read" }],
  ]) {
    const state = play(...events, failed);
    assert.equal(state.kind, "failed");
    assert.equal(state.during, during);
    assert.deepEqual(state.retry, retry, during);
  }
});

test("only a wallet, or a visitor on the stand-in, may write", () => {
  const ready = (session) => ({ kind: "ready", session });
  assert.equal(canWrite(INITIAL, "stand-in"), true);
  assert.equal(canWrite(INITIAL, "live"), false);
  assert.equal(canWrite(ready(WALLET), "live"), true);
  assert.equal(canWrite(ready(AUDITOR), "live"), false);
  assert.equal(canWrite(ready(AUDITOR), "stand-in"), false);
  assert.equal(canWrite(play(start(PAY)), "stand-in"), false);
});

test("every state has copy, and stand-in copy never claims a real chain action", () => {
  const states = [
    INITIAL,
    { kind: "no-wallet", missing: true },
    { kind: "wrong-network", chainId: 56 },
    { kind: "ready", session: WALLET },
    { kind: "ready", session: AUDITOR },
    ...["connecting", "encrypting", "signing", "sending", "confirming", "decrypting"].map((kind) => ({ kind, session: null, intent: PAY })),
    play(start(PAY), failed),
  ];
  for (const state of states) {
    for (const mode of ["live", "stand-in"]) {
      const n = notice(state, mode);
      assert.ok(n.title && n.detail, `${state.kind} ${mode}`);
      assert.equal(n.detail.includes("\u2014"), false);
    }
  }
  for (const kind of ["encrypting", "signing", "sending", "confirming", "decrypting"]) {
    assert.match(notice({ kind, session: null, intent: PAY }, "stand-in").detail, /^Simulated:/);
    assert.doesNotMatch(notice({ kind, session: null, intent: PAY }, "live").detail, /Simulated/);
  }
  assert.match(notice(play(start(PAY), failed), "stand-in").detail, /while encrypting: boom\. Nothing was sent/);
  assert.match(notice(play(start(PAY), step("confirming"), failed), "live").detail, /Check status before sending again/);
  assert.match(notice(INITIAL, "live").detail, /public, read-only, zero-fund BSC testnet demo key/);
});

function fakeProvider({ chainId = "0x61", accounts = [WALLET.account], unknownChain = false } = {}) {
  const calls = [];
  const listeners = {};
  return {
    calls,
    listeners,
    async request({ method, params }) {
      calls.push({ method, params });
      if (method === "eth_requestAccounts") return accounts;
      if (method === "eth_chainId") return chainId;
      if (method === "wallet_switchEthereumChain" && unknownChain) throw Object.assign(new Error("unknown chain"), { code: 4902 });
      return null;
    },
    on: (event, listener) => (listeners[event] = listener),
  };
}

test("connectWallet: no provider, wrong network, chain 97, and no account", async () => {
  assert.deepEqual(await connectWallet(undefined), { kind: "no-wallet" });
  assert.deepEqual(await connectWallet(fakeProvider({ chainId: "0x38" })), { kind: "wrong-network", chainId: 56 });
  assert.deepEqual(await connectWallet(fakeProvider()), { kind: "ready", session: WALLET });
  await assert.rejects(connectWallet(fakeProvider({ accounts: [] })), /no account/);
});

test("switchToBscTestnet asks for chain 97, adds it only when unknown, and never signs or sends", async () => {
  const known = fakeProvider();
  await switchToBscTestnet(known);
  assert.deepEqual(known.calls, [{ method: "wallet_switchEthereumChain", params: [{ chainId: "0x61" }] }]);
  const unknown = fakeProvider({ unknownChain: true });
  await switchToBscTestnet(unknown);
  assert.equal(unknown.calls[1].method, "wallet_addEthereumChain");
  assert.equal(unknown.calls[1].params[0].chainId, "0x61");
  await assert.rejects(switchToBscTestnet(undefined), /No browser wallet/);
  const listening = fakeProvider();
  watchWallet(listening, () => {});
  assert.deepEqual(Object.keys(listening.listeners), ["accountsChanged", "chainChanged"]);
});

test("stand-in adapter: says it is a stand-in, reports each step, and only then applies the write", async () => {
  const adapter = createStandInAdapter();
  assert.equal(adapter.mode, "stand-in");
  const steps = [];
  const ledgerSizes = [];
  const { moved } = await adapter.write(PAY.write, (s) => {
    steps.push(s);
    void adapter.read(null).then((r) => ledgerSizes.push(r.ledger.length));
  });
  assert.equal(moved, 4_000n * USD);
  assert.deepEqual(steps, ["encrypting", "signing", "sending", "confirming"]);
  assert.equal(ledgerSizes[0], 0);
  assert.equal((await adapter.read(null)).ledger.length, 1);
});

test("stand-in adapter: the demo auditor reads the auditor view and nothing else", async () => {
  const adapter = createStandInAdapter();
  for (let i = 0; i < 3; i++) await adapter.write(PAY.write, () => {});
  const { session } = await adapter.connect("demo-auditor");
  const seen = await adapter.read(session);
  assert.equal(seen.auditorView, 12_000n * USD);
  assert.equal(seen.payer, null);
  assert.equal(seen.ledger.some((row) => "amount" in row || "moved" in row), false);
});

test("stand-in adapter: a chosen stage fails once, writes nothing, then works", async () => {
  const adapter = createStandInAdapter({ failAt: "sending" });
  await assert.rejects(adapter.write(PAY.write, () => {}), /Simulated failure/);
  assert.equal((await adapter.read(null)).ledger.length, 0);
  await adapter.write(PAY.write, () => {});
  assert.equal((await adapter.read(null)).ledger.length, 1);
  adapter.reset();
  assert.equal((await adapter.read(null)).ledger.length, 0);
});

test("the page runs on the stand-in until a token address is set, and always with ?stand-in", async () => {
  assert.equal((await createChainAdapter("?stand-in")).mode, "stand-in");
  if (DEPLOYMENT.token === null) assert.equal((await createChainAdapter("")).mode, "stand-in");
});

test("after go-live on a temp copy, the quick page suite still passes and ?stand-in stays the rehearsal route", async (t) => {
  if (process.env.CORDON_SKIP_GOLIVE_COPY === "1") {
    t.skip("nested run on the temp copy");
    return;
  }
  const repo = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const dir = mkdtempSync(join(tmpdir(), "cordon-page-"));
  cpSync(join(repo, "README.md"), join(dir, "README.md"));
  if (existsSync(join(repo, "STATUS.md"))) cpSync(join(repo, "STATUS.md"), join(dir, "STATUS.md"));
  cpSync(join(repo, "web"), join(dir, "web"), {
    recursive: true,
    filter: (src) => !src.includes(`${join(repo, "web", "screenshots")}`) && !src.endsWith(`${join("web", "live")}`),
  });
  mkdirSync(join(dir, "contracts/scripts"), { recursive: true });
  cpSync(join(repo, "contracts/README.md"), join(dir, "contracts/README.md"));
  cpSync(join(repo, "contracts/scripts/hcu-results.json"), join(dir, "contracts/scripts/hcu-results.json"));
  const modules = join(repo, "contracts/node_modules");
  if (existsSync(modules)) symlinkSync(modules, join(dir, "contracts/node_modules"));

  const token = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
  const wired = spawnSync(
    process.execPath,
    [join(repo, "scripts/go-live.mjs"), "--skip-check", token, "https://cordon.example/app/"],
    { cwd: dir, encoding: "utf8" },
  );
  assert.equal(wired.status, 0, wired.stderr);
  assert.match(readFileSync(join(dir, "web/src/deployment.ts"), "utf8"), new RegExp(token));

  const suite = spawnSync(process.execPath, ["--test", "test/client.test.mjs", "test/adapter.test.mjs"], {
    cwd: join(dir, "web"),
    encoding: "utf8",
    env: { ...process.env, CORDON_SKIP_GOLIVE_COPY: "1" },
  });
  assert.equal(suite.status, 0, suite.stdout + suite.stderr);

  const { createChainAdapter: createTempAdapter } = await import(pathToFileURL(join(dir, "web/chain.js")).href);
  globalThis.window = { ethereum: undefined };
  assert.equal((await createTempAdapter("?stand-in")).mode, "stand-in");
});
