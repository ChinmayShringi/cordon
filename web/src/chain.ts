// The one place that picks the adapter: live once the token is deployed, else the local stand-in.
import type { ChainAdapter } from "./chain-adapter.js";
import { DEPLOYMENT } from "./deployment.js";
import { createStandInAdapter, type StandInOptions } from "./stand-in.js";
import type { Provider } from "./wallet.js";

const STAGES = ["encrypting", "signing", "sending", "confirming", "decrypting"] as const;

// Built separately by `npm run build:live`, because it is the only part that needs packages.
const LIVE_BUNDLE = "./live/index.js";

/** ?stand-in opens the rehearsal page even after the deployment. ?pace=ms sets the simulated stage time, ?fail=stage makes that stage fail once. Stand-in only. */
export async function createChainAdapter(search: string): Promise<ChainAdapter> {
  const params = new URLSearchParams(search);
  if (DEPLOYMENT.token && !params.has("stand-in")) {
    return (await import(LIVE_BUNDLE)).createBscTestnetAdapter(DEPLOYMENT);
  }
  const pace = Number(params.get("pace") ?? 250);
  const failAt: StandInOptions["failAt"] = STAGES.find((s) => s === params.get("fail"));
  return createStandInAdapter({ pace, failAt, wallet: () => (window as { ethereum?: Provider }).ethereum });
}
