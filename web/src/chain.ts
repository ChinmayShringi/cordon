// The one place that picks the adapter. The live BSC testnet client replaces the body of this function.
import type { ChainAdapter } from "./chain-adapter.js";
import { createStandInAdapter, type StandInOptions } from "./stand-in.js";
import type { Provider } from "./wallet.js";

const STAGES = ["encrypting", "signing", "sending", "confirming", "decrypting"] as const;

/** ?pace=ms sets the simulated stage time, ?fail=stage makes that stage fail once. Stand-in only. */
export function createChainAdapter(search: string): ChainAdapter {
  const params = new URLSearchParams(search);
  const pace = Number(params.get("pace") ?? 250);
  const failAt: StandInOptions["failAt"] = STAGES.find((s) => s === params.get("fail"));
  return createStandInAdapter({ pace, failAt, wallet: () => (window as { ethereum?: Provider }).ethereum });
}
