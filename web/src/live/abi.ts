// The part of contracts/src/ThresholdToken.sol that the page uses. A test compares it with the compiled contract.
const address = { type: "address" } as const;
const uint64 = { type: "uint64" } as const;
const handle = { type: "bytes32" } as const;
const view = { type: "function", stateMutability: "view" } as const;
const write = { type: "function", stateMutability: "nonpayable" } as const;

export const TOKEN_ABI = [
  { ...view, name: "dailyLimit", inputs: [], outputs: [{ ...uint64, name: "" }] },
  { ...view, name: "currentDay", inputs: [], outputs: [{ ...uint64, name: "" }] },
  { ...view, name: "auditor", inputs: [], outputs: [{ ...address, name: "" }] },
  { ...view, name: "auditorView", inputs: [{ ...address, name: "sender" }, { ...uint64, name: "day" }], outputs: [{ ...handle, name: "" }] },
  { ...view, name: "confidentialTotal", inputs: [{ ...address, name: "sender" }, { ...uint64, name: "day" }], outputs: [{ ...handle, name: "" }] },
  { ...view, name: "confidentialBalanceOf", inputs: [{ ...address, name: "account" }], outputs: [{ ...handle, name: "" }] },
  {
    ...view,
    name: "recentEntries",
    inputs: [{ name: "count", type: "uint256" }],
    outputs: [
      { name: "total", type: "uint256" },
      {
        name: "entries",
        type: "tuple[]",
        components: [{ ...address, name: "from" }, { ...uint64, name: "day" }, { ...address, name: "to" }, { ...handle, name: "amount" }],
      },
    ],
  },
  {
    ...view,
    name: "recentSenderDays",
    inputs: [{ name: "count", type: "uint256" }],
    outputs: [
      { name: "total", type: "uint256" },
      { name: "pairs", type: "tuple[]", components: [{ ...address, name: "sender" }, { ...uint64, name: "day" }] },
    ],
  },
  { ...write, name: "mint", inputs: [{ ...address, name: "to" }, { ...uint64, name: "amount" }], outputs: [] },
  { ...write, name: "burn", inputs: [{ ...uint64, name: "amount" }], outputs: [] },
  {
    ...write,
    name: "confidentialTransfer",
    inputs: [{ ...address, name: "to" }, { ...handle, name: "encryptedAmount" }, { name: "inputProof", type: "bytes" }],
    outputs: [{ ...handle, name: "" }],
  },
] as const;
