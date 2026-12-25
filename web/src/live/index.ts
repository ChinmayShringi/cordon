// Connects the live adapter to BSC testnet, the browser wallet and Zama's public testnet service.
import { createPublicClient, createWalletClient, custom, fallback, http, type Hex } from "viem";
import { bscTestnet as bscChain } from "viem/chains";
import { bscTestnet } from "@fhevm/sdk/chains";
import { createFhevmDecryptClient, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import type { ChainAdapter } from "../chain-adapter.js";
import type { Deployment } from "../deployment.js";
import type { Provider } from "../wallet.js";
import { TOKEN_ABI } from "./abi.js";
import { createLiveAdapter } from "./adapter.js";
import { demoAuditor } from "./auditor.js";
import type { EncryptRequest, EncryptResponse } from "./encrypt-worker.js";
import { BSC_RPC } from "./endpoints.js";
import { createReader, type DecryptClient } from "./reader.js";

/** Starts the worker on the first payment, so visitors who only look download nothing extra. */
function createEncryptor(contractAddress: string) {
  let worker: Worker | undefined;
  let nextId = 0;
  return (amount: bigint, userAddress: string) =>
    new Promise<{ handle: Hex; proof: Hex }>((resolve, reject) => {
      const active = (worker ??= new Worker(new URL("./encrypt-worker.js", import.meta.url), { type: "module" }));
      const id = nextId++;
      const stop = () => {
        active.removeEventListener("message", onMessage);
        active.removeEventListener("error", onError);
      };
      const onMessage = ({ data }: MessageEvent<EncryptResponse>) => {
        if (data.id !== id) return;
        stop();
        if ("error" in data) reject(new Error(data.error));
        else resolve({ handle: data.handle as Hex, proof: data.proof as Hex });
      };
      const onError = () => {
        stop();
        worker = undefined;
        reject(new Error("The encryption could not start in this browser"));
      };
      active.addEventListener("message", onMessage);
      active.addEventListener("error", onError);
      active.postMessage({ id, amount, contractAddress, userAddress } satisfies EncryptRequest);
    });
}

export function createBscTestnetAdapter(deployment: Deployment & { token: string }): ChainAdapter {
  const address = deployment.token as Hex;
  const wallet = () => (window as { ethereum?: Provider }).ethereum;
  const publicClient = createPublicClient({ chain: bscChain, transport: fallback(BSC_RPC.map((url) => http(url))) });
  setFhevmRuntimeConfig({});
  const client = createFhevmDecryptClient({ chain: bscTestnet, publicClient }) as unknown as DecryptClient;
  const walletClient = (account: string) =>
    createWalletClient({ account: account as Hex, chain: bscChain, transport: custom(wallet() as never) });

  return createLiveAdapter({
    payee: deployment.payee,
    wallet,
    view: (functionName, args = []) => publicClient.readContract({ address, abi: TOKEN_ABI, functionName, args } as never),
    encrypt: createEncryptor(address),
    submit: (call, from) => walletClient(from).writeContract({ address, abi: TOKEN_ABI, ...call } as never),
    confirm: async (hash) => (await publicClient.waitForTransactionReceipt({ hash })).status === "success",
    readAsWallet: (account) => createReader({ client, contractAddress: address, signerAddress: account, signer: walletClient(account) }),
    readAsAuditor: createReader({ client, contractAddress: address, signerAddress: demoAuditor.address, signer: demoAuditor }),
  });
}
