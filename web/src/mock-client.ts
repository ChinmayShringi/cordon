// Mock contract client for the threshold disclosure demo.
//
// This is a local fake of contracts/src/ThresholdToken.sol on main. It is not a chain, it uses no
// wallet, and every value in it is mock data. It copies the contract rules that the three views
// depend on:
//   - every transfer between two different accounts is counted for the sender, on the current UTC day
//   - mints (from the zero address), burns (to the zero address) and transfers to oneself are not counted
//   - the amount counted is the amount actually moved, which is 0 when the sender lacks the balance
//   - each sender has a total per UTC day, so an earlier day stays readable after later payments
//   - the running total saturates at uint64 max and never wraps to 0
//   - the auditor view is 0 while the sender's daily total is at or below the limit, else the total
//
// Interface (all amounts are bigint token units, 6 decimals, so 1 USD = 1_000_000 units):
//   createMockClient({ dailyLimit?, day?, auditor? })  new client with mock balances for Alice and Bob
//   client.dailyLimit, client.auditor, client.accounts  read-only config
//   client.currentDay()                  current UTC day index
//   client.advanceDay()                  move to the next UTC day, returns the new day
//   client.mint(to, amount)              open faucet, not counted
//   client.burn(from, amount)            burn, not counted
//   client.transfer(from, to, amount)    transfer, counted unless from === to
//   client.balanceOf(account)            mock balance
//   client.publicLedger()                every action, newest last, with no amounts
//   client.payerView(sender, day?)       the sender's own amounts, balance and daily total
//   client.auditorView(sender, day?)     what the auditor may decrypt for that sender and day
//   client.subscribe(listener)           called after every change, returns an unsubscribe function
// Each write returns { index, kind, counted, moved }.

export const USD = 1_000_000n;
export const U64_MAX = 2n ** 64n - 1n;
export const ZERO = "0x0000000000000000000000000000000000000000";
export const DEFAULT_LIMIT = 10_000n * USD;

export const ACCOUNTS = {
  alice: { name: "Alice", address: "0xa11ce0000000000000000000000000000000a11c" },
  bob: { name: "Bob", address: "0xb0b0000000000000000000000000000000000b0b" },
  carol: { name: "Carol", address: "0xca201000000000000000000000000000000ca201" },
  auditor: { name: "Auditor", address: "0xa0d170000000000000000000000000000000a0d1" },
};

export type ActionKind = "payment" | "mint" | "burn" | "self-transfer";

export interface Action {
  index: number;
  kind: ActionKind;
  counted: boolean;
  from: string;
  to: string;
  day: number;
  amount: bigint;
  moved: bigint;
}

export interface Receipt {
  index: number;
  kind: ActionKind;
  counted: boolean;
  moved: bigint;
}

const START_DAY = 20811; // 2026-12-24, a fixed mock day so screenshots do not change with the clock

export function createMockClient(options: { dailyLimit?: bigint; day?: number; auditor?: string } = {}) {
  const dailyLimit = options.dailyLimit ?? DEFAULT_LIMIT;
  const auditor = options.auditor ?? ACCOUNTS.auditor.address;
  let day = options.day ?? START_DAY;
  const balances = new Map<string, bigint>();
  // totals[sender][day] = encrypted running total, kept here in plain mock units
  const totals = new Map<string, Map<number, bigint>>();
  const actions: Action[] = [];
  const listeners = new Set<() => void>();

  const balanceOf = (a: string) => balances.get(a) ?? 0n;
  const totalOf = (sender: string, d: number) => totals.get(sender)?.get(d);

  function setTotal(sender: string, d: number, value: bigint) {
    if (!totals.has(sender)) totals.set(sender, new Map());
    totals.get(sender)!.set(d, value);
  }

  function record(kind: ActionKind, from: string, to: string, amount: bigint, moved: bigint): Receipt {
    const counted = kind === "payment";
    if (counted) {
      const previous = totalOf(from, day) ?? 0n;
      const sum = previous + moved;
      setTotal(from, day, sum > U64_MAX ? U64_MAX : sum);
    }
    const action: Action = { index: actions.length + 1, kind, counted, from, to, day, amount, moved };
    actions.push(action);
    for (const l of listeners) l();
    return { index: action.index, kind, counted, moved };
  }

  function move(from: string, to: string, amount: bigint): bigint {
    if (amount < 0n || amount > U64_MAX) throw new RangeError("amount must fit in uint64");
    const moved = balanceOf(from) >= amount ? amount : 0n;
    if (from !== to) {
      balances.set(from, balanceOf(from) - moved);
      balances.set(to, balanceOf(to) + moved);
    }
    return moved;
  }

  // Starting mock balances. Mints are not counted, so no bucket exists yet.
  balances.set(ACCOUNTS.alice.address, 1_000_000n * USD);
  balances.set(ACCOUNTS.bob.address, 1_000_000n * USD);

  return {
    dailyLimit,
    auditor,
    accounts: ACCOUNTS,
    currentDay: () => day,
    advanceDay() {
      day += 1;
      for (const l of listeners) l();
      return day;
    },
    mint(to: string, amount: bigint): Receipt {
      if (amount < 0n || amount > U64_MAX) throw new RangeError("amount must fit in uint64");
      balances.set(to, balanceOf(to) + amount);
      return record("mint", ZERO, to, amount, amount);
    },
    burn(from: string, amount: bigint): Receipt {
      const moved = balanceOf(from) >= amount ? amount : 0n;
      balances.set(from, balanceOf(from) - moved);
      return record("burn", from, ZERO, amount, moved);
    },
    transfer(from: string, to: string, amount: bigint): Receipt {
      const moved = move(from, to, amount);
      return record(from === to ? "self-transfer" : "payment", from, to, amount, moved);
    },
    balanceOf,
    publicLedger() {
      return actions.map(({ amount: _amount, moved: _moved, ...pub }) => pub);
    },
    payerView(sender: string, d: number = day) {
      const total = totalOf(sender, d);
      return {
        sender,
        day: d,
        balance: balanceOf(sender),
        total: total ?? 0n,
        hasBucket: total !== undefined,
        saturated: total === U64_MAX,
        actions: actions
          .filter((a) => a.day === d && (a.from === sender || a.to === sender))
          .map((a) => ({ ...a })),
      };
    },
    auditorView(sender: string, d: number = day) {
      const total = totalOf(sender, d);
      const disclosed = total !== undefined && total > dailyLimit;
      return {
        sender,
        day: d,
        hasBucket: total !== undefined,
        disclosed,
        view: disclosed ? total! : 0n,
        countedPayments: actions.filter((a) => a.counted && a.from === sender && a.day === d).length,
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type MockClient = ReturnType<typeof createMockClient>;
