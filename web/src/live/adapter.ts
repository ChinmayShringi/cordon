// The live chain adapter: the page's interface over the deployed ThresholdToken. Everything that needs a
// package comes in through `LiveParts`, so the tests run this same code against the real contract on a local chain.
import type { Account, Address, ChainAdapter, PublicAction, Reading, Session } from "../chain-adapter.js";
import { BSC_TESTNET, connectWallet, switchToBscTestnet, walletNow, watchWallet, type Provider } from "../wallet.js";
import type { Hex, Reader } from "./reader.js";

export type Entry = { from: Address; to: Address; day: bigint; amount: Hex };
export type Call =
  | { functionName: "mint"; args: readonly [Address, bigint] }
  | { functionName: "burn"; args: readonly [bigint] }
  | { functionName: "confidentialTransfer"; args: readonly [Address, Hex, Hex] };

export type LiveParts = {
  payee: Account;
  wallet: () => Provider | undefined;
  /** Calls a view function of the token. */
  view(functionName: string, args?: readonly unknown[]): Promise<any>;
  encrypt(amount: bigint, sender: Address): Promise<{ handle: Hex; proof: Hex }>;
  /** Asks the wallet to sign and send. Resolves with the transaction hash. */
  submit(call: Call, from: Address): Promise<Hex>;
  /** Resolves once the transaction is in a block, and says whether it succeeded. */
  confirm(hash: Hex): Promise<boolean>;
  readAsWallet(account: Address): Reader;
  /** The published demo auditor key. In a real deployment only the auditor holds this key. */
  readAsAuditor: Reader;
};

const ZERO = "0x0000000000000000000000000000000000000000";
const HISTORY = 100n;
const SENDER_DAYS = 500n;
const NOBODY: Account = { name: "No sender yet", address: ZERO };

const same = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();
const short = (a: Address) => a.slice(0, 6) + "..." + a.slice(-4);

function toAction(entry: Entry, index: number): PublicAction & { handle: Hex } {
  const from = entry.from.toLowerCase();
  const to = entry.to.toLowerCase();
  const kind = from === ZERO ? "mint" : to === ZERO ? "burn" : from === to ? "self-transfer" : "payment";
  return { index, kind, counted: kind === "payment", from, to, day: Number(entry.day), handle: entry.amount };
}

type SenderDay = { sender: Address; day: bigint };

/** The connected account first, then everyone who paid, newest first. */
function sendersOf(pairs: readonly SenderDay[], own: Address | undefined): Account[] {
  const payers = [...pairs].reverse().map((p) => p.sender.toLowerCase()).filter((a) => a !== own);
  const others = [...new Set(payers)].map((address) => ({ name: short(address), address }));
  const all = own ? [{ name: "You", address: own }, ...others] : others;
  return all.length > 0 ? all : [NOBODY];
}

export function createLiveAdapter(parts: LiveParts): ChainAdapter {
  const payee = { ...parts.payee, address: parts.payee.address.toLowerCase() };
  const readers = new Map<Address, Reader>();

  function walletReader(account: Address): Reader {
    const reader = readers.get(account) ?? parts.readAsWallet(account);
    readers.set(account, reader);
    return reader;
  }

  async function readPayer(account: Address, day: number, actions: (PublicAction & { handle: Hex })[]) {
    const mine = actions.filter((a) => a.day === day && (a.from === account || a.to === account));
    const [balance, total] = await Promise.all([
      parts.view("confidentialBalanceOf", [account]),
      parts.view("confidentialTotal", [account, BigInt(day)]),
    ]);
    const [balanceValue, totalValue, ...moved] = await walletReader(account)([balance, total, ...mine.map((a) => a.handle)]);
    return {
      balance: balanceValue!,
      total: totalValue!,
      // The chain stores what moved, not what was asked for.
      actions: mine.map(({ handle: _handle, ...action }, i) => ({ ...action, amount: moved[i]!, moved: moved[i]! })),
    };
  }

  async function read(session: Session, wanted?: Address, wantedDay?: number): Promise<Reading> {
    const own = session?.role === "wallet" ? session.account.toLowerCase() : undefined;
    const [[count, entries], [pairCount, pairs], today, dailyLimit] = await Promise.all([
      parts.view("recentEntries", [HISTORY]) as Promise<[bigint, Entry[]]>,
      parts.view("recentSenderDays", [SENDER_DAYS]) as Promise<[bigint, SenderDay[]]>,
      parts.view("currentDay").then(Number),
      parts.view("dailyLimit") as Promise<bigint>,
    ]);
    const firstIndex = Number(count) - entries.length + 1;
    const actions = entries.map((entry, i) => toAction(entry, firstIndex + i));
    const senders = sendersOf(pairs, own);
    const sender = wanted?.toLowerCase() ?? senders[0]!.address;
    const day = wantedDay ?? today;
    const [auditorView] = await parts.readAsAuditor([await parts.view("auditorView", [sender, BigInt(day)])]);
    return {
      sender,
      day,
      firstDay: Math.min(today, actions[0]?.day ?? today, Number(pairs[0]?.day ?? today)),
      today,
      dailyLimit,
      senders,
      payee,
      ledger: actions.map(({ handle: _handle, ...action }) => action),
      payer: own === sender ? await readPayer(sender, day, actions) : null,
      auditorView: auditorView!,
      notShown: { actions: Number(count) - entries.length, senderDays: Number(pairCount) - pairs.length },
    };
  }

  /** The wallet may have changed since the page last looked, so this runs right before it is asked to sign. */
  async function requireWallet(from: Address) {
    const provider = parts.wallet();
    if (!provider) throw new Error("No browser wallet was found");
    const now = await walletNow(provider);
    if (now.chainId !== BSC_TESTNET) throw new Error(`Your wallet is on chain ${now.chainId}, not BSC testnet (chain 97)`);
    if (!now.account || !same(now.account, from)) throw new Error("Your wallet now shows a different account");
  }

  return {
    mode: "live",
    async connect(role) {
      if (role === "demo-auditor") return { kind: "ready", session: { role } };
      const connection = await connectWallet(parts.wallet());
      if (connection.kind !== "ready" || connection.session.role !== "wallet") return connection;
      return { kind: "ready", session: { role: "wallet", account: connection.session.account.toLowerCase() } };
    },
    switchNetwork: () => switchToBscTestnet(parts.wallet()),
    onWalletChange: (listener) => watchWallet(parts.wallet(), listener),
    read,
    async write(write, onStep) {
      const provider = parts.wallet();
      if (!provider) throw new Error("No browser wallet was found");
      // Anyone may mint for anyone, so a mint names no payer.
      const signer = write.kind === "mint" ? (await walletNow(provider)).account : write.from;
      if (!signer) throw new Error("No wallet is connected");
      await requireWallet(signer);
      let call: Call;
      if (write.kind === "pay") {
        onStep("encrypting");
        const { handle, proof } = await parts.encrypt(write.amount, signer);
        call = { functionName: "confidentialTransfer", args: [write.to, handle, proof] };
        await requireWallet(signer);
      } else {
        call = write.kind === "mint" ? { functionName: "mint", args: [write.to, write.amount] } : { functionName: "burn", args: [write.amount] };
      }
      onStep("signing");
      const hash = await parts.submit(call, signer);
      // The wallet signs and sends in one step, so the transaction is already out here.
      onStep("sending");
      onStep("confirming");
      if (!(await parts.confirm(hash))) throw new Error("The transaction was included but it failed, so nothing moved");
      // Only the sender can decrypt what moved, and the next read shows it.
      return { moved: null, txHash: hash };
    },
  };
}
