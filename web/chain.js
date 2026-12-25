import { createStandInAdapter } from "./stand-in.js";
const STAGES = ["encrypting", "signing", "sending", "confirming", "decrypting"];
/** ?pace=ms sets the simulated stage time, ?fail=stage makes that stage fail once. Stand-in only. */
export function createChainAdapter(search) {
    const params = new URLSearchParams(search);
    const pace = Number(params.get("pace") ?? 250);
    const failAt = STAGES.find((s) => s === params.get("fail"));
    return createStandInAdapter({ pace, failAt, wallet: () => window.ethereum });
}
