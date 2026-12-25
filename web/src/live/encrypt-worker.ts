// Encrypts one amount at a time. It runs in a worker because the proof takes about 3 seconds of computing,
// and the page must not freeze meanwhile.
import { createPublicClient, fallback, http } from "viem";
import { bscTestnet, sepolia } from "@fhevm/sdk/chains";
import { createFhevmEncryptClient, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { BSC_RPC, SEPOLIA_RPC } from "./endpoints.js";

export type EncryptRequest = { id: number; amount: bigint; contractAddress: string; userAddress: string };
export type EncryptResponse = { id: number } & ({ handle: string; proof: string } | { error: string });

setFhevmRuntimeConfig({});
const client = createFhevmEncryptClient({
  chain: bscTestnet,
  publicClient: createPublicClient({ transport: fallback(BSC_RPC.map((url) => http(url))) }),
  // Zama publishes the encryption key on Ethereum Sepolia, and the client checks it there.
  options: { keyVerification: { chain: sepolia, client: createPublicClient({ transport: fallback(SEPOLIA_RPC.map((url) => http(url))) }) } },
});

self.addEventListener("message", async (event: MessageEvent<EncryptRequest>) => {
  const { id, amount, contractAddress, userAddress } = event.data;
  let response: EncryptResponse;
  try {
    const { encryptedValue, inputProof } = await client.encryptValue({ value: { type: "uint64", value: amount }, contractAddress, userAddress });
    response = { id, handle: encryptedValue as unknown as string, proof: inputProof };
  } catch (error) {
    response = { id, error: (error as { shortMessage?: string }).shortMessage ?? (error as Error).message };
  }
  self.postMessage(response);
});
