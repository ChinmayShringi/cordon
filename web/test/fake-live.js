// Test double: a chain adapter with mode "live" over the mock client. No chain, all values are mock data.
// It mirrors the shapes of src/live/adapter.ts: "No sender yet", the connected account listed as "You",
// payer only for your own account. Query: pace, history, tx, notShown=actions,senderDays, balance, senders=empty.
import { ACCOUNTS, USD, ZERO, createMockClient } from "../mock-client.js";
import { connectWallet, switchToBscTestnet, watchWallet } from "../wallet.js";

export const HISTORY_PAYER = ACCOUNTS.bob.address;
const txHash = (index) => "0x" + index.toString(16).padStart(64, "f");

export function createChainAdapter(search) {
  const params = new URLSearchParams(search);
  const pace = Number(params.get("pace") ?? 0);
  const [actions, senderDays] = (params.get("notShown") ?? "0,0").split(",").map(Number);
  const client = createMockClient();
  const payee = { name: "Demo payee", address: ACCOUNTS.carol.address };
  const funded = new Set();
  const wallet = () => window.ethereum;
  if (params.has("history")) {
    client.mint(HISTORY_PAYER, 1_000n * USD);
    client.transfer(HISTORY_PAYER, payee.address, 12_000n * USD);
  }
  window.liveReads = [];
  window.liveWrites = [];

  const linked = (row) => (params.has("tx") ? { ...row, txHash: txHash(row.index) } : row);

  const withHashes = (view) => ({ ...view, actions: view.actions.map(linked) });

  return {
    mode: "live",
    async connect(role) {
      if (role === "demo-auditor") return { kind: "ready", session: { role } };
      const connection = await connectWallet(wallet());
      const account = connection.session?.account;
      if (account && params.has("balance") && !funded.has(account)) {
        funded.add(account);
        client.mint(account, BigInt(params.get("balance")) * USD);
      }
      return connection;
    },
    switchNetwork: () => switchToBscTestnet(wallet()),
    onWalletChange: (listener) => watchWallet(wallet(), listener),
    async read(session, wanted, wantedDay) {
      const own = session?.role === "wallet" ? session.account : undefined;
      const payers = client.publicLedger().filter((a) => a.counted && a.from !== own).map((a) => a.from);
      const others = [...new Set(payers)].map((address) => ({ name: address.slice(0, 6) + "..." + address.slice(-4), address }));
      let senders = own ? [{ name: "You", address: own }, ...others] : others;
      if (senders.length === 0 && params.get("senders") !== "empty") senders = [{ name: "No sender yet", address: ZERO }];
      const sender = wanted ?? senders[0]?.address ?? ZERO;
      const day = wantedDay ?? client.currentDay();
      window.liveReads.push({ role: session?.role ?? null, sender, day });
      return {
        sender,
        day,
        firstDay: client.currentDay(),
        today: client.currentDay(),
        dailyLimit: client.dailyLimit,
        senders,
        payee,
        ledger: client.publicLedger().map(linked),
        payer: own === sender ? withHashes(client.payerView(sender, day)) : null,
        auditorView: client.auditorView(sender, day).view,
        notShown: { actions, senderDays },
      };
    },
    async write(write, onStep) {
      window.liveWrites.push({ ...write, amount: String(write.amount) });
      for (const step of write.kind === "pay" ? ["encrypting", "signing", "sending", "confirming"] : ["signing", "sending", "confirming"]) {
        onStep(step);
        await new Promise((r) => setTimeout(r, pace));
      }
      const receipt =
        write.kind === "mint" ? client.mint(write.to, write.amount)
        : write.kind === "burn" ? client.burn(write.from, write.amount)
        : client.transfer(write.from, write.to, write.amount);
      return params.has("tx") ? { moved: null, txHash: txHash(receipt.index) } : { moved: null };
    },
  };
}
