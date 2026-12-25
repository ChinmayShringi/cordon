// The boundary between the page and a chain. The page imports these types and nothing chain specific.
// Amounts are bigint token units with 6 decimals. Days are UTC day indexes.
import type { Action } from "./mock-client.js";

export type ExecutionMode = "live" | "stand-in";
export type Address = string;
export type Account = { name: string; address: Address };
/** A ledger entry as anyone sees it: no amounts. */
export type PublicAction = Omit<Action, "amount" | "moved">;
export type Role = "wallet" | "demo-auditor";

/** Who is looking. null means nobody has connected. A demo auditor can read, never write. */
export type Session = { role: "wallet"; account: Address } | { role: "demo-auditor" } | null;

export type Connection =
  | { kind: "no-wallet" }
  | { kind: "wrong-network"; chainId: number }
  | { kind: "ready"; session: NonNullable<Session> };

export type Write =
  | { kind: "pay"; from: Address; to: Address; amount: bigint }
  | { kind: "mint"; to: Address; amount: bigint }
  | { kind: "burn"; from: Address; amount: bigint };

export type Step = "encrypting" | "signing" | "sending" | "confirming";

export type Reading = {
  sender: Address;
  day: number;
  firstDay: number;
  today: number;
  dailyLimit: bigint;
  senders: readonly Account[];
  payee: Account;
  ledger: readonly PublicAction[];
  /** null when this session may not decrypt the sender's amounts. */
  payer: { balance: bigint; total: bigint; actions: readonly Action[] } | null;
  /** The auditor view: 0 at or under the limit, the total above it. null when not decryptable. */
  auditorView: bigint | null;
  /** How much older history exists that this reading leaves out. The page must say so when it is not 0. */
  notShown: { actions: number; senderDays: number };
};

export interface ChainAdapter {
  readonly mode: ExecutionMode;
  connect(role: Role): Promise<Connection>;
  /** Asks the wallet to move to BSC testnet (chain 97). */
  switchNetwork(): Promise<void>;
  /** Omitted sender and day mean the first sender and today. */
  read(session: Session, sender?: Address, day?: number): Promise<Reading>;
  /**
   * Calls onStep as each stage starts and resolves once the write is confirmed. moved is null when it
   * is not known, txHash is missing where nothing is sent. A live adapter must check chain 97 again before it asks for a signature.
   */
  write(write: Write, onStep: (step: Step) => void): Promise<{ moved: bigint | null; txHash?: string }>;
  onWalletChange(listener: () => void): void;
  /** Only a stand-in can move the clock or forget its history. The page hides what is missing. */
  advanceDay?(): void;
  reset?(): void;
}
