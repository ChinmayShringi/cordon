// Browser wallet (EIP-1193) access for BSC testnet only. Never asks for a signature.
import type { Connection } from "./chain-adapter.js";

export type Provider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: "accountsChanged" | "chainChanged", listener: () => void): void;
};

export const BSC_TESTNET = 97;
const BSC_TESTNET_HEX = "0x" + BSC_TESTNET.toString(16);

export async function connectWallet(provider: Provider | undefined): Promise<Connection> {
  if (!provider) return { kind: "no-wallet" };
  const [account] = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  if (!account) throw new Error("The wallet returned no account");
  const chainId = Number(await provider.request({ method: "eth_chainId" }));
  if (chainId !== BSC_TESTNET) return { kind: "wrong-network", chainId };
  return { kind: "ready", session: { role: "wallet", account } };
}

/** What the wallet says right now, without opening it. Asked again before every transaction. */
export async function walletNow(provider: Provider): Promise<{ account: string | undefined; chainId: number }> {
  const [account] = (await provider.request({ method: "eth_accounts" })) as string[];
  return { account, chainId: Number(await provider.request({ method: "eth_chainId" })) };
}

export async function switchToBscTestnet(provider: Provider | undefined): Promise<void> {
  if (!provider) throw new Error("No browser wallet was found");
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BSC_TESTNET_HEX }] });
  } catch (error) {
    // 4902: the wallet does not know the chain yet.
    if ((error as { code?: number }).code !== 4902) throw error;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: BSC_TESTNET_HEX,
          chainName: "BNB Smart Chain Testnet",
          nativeCurrency: { name: "BNB", symbol: "tBNB", decimals: 18 },
          rpcUrls: ["https://data-seed-prebsc-1-s1.bnbchain.org:8545"],
          blockExplorerUrls: ["https://testnet.bscscan.com"],
        },
      ],
    });
  }
}

export function watchWallet(provider: Provider | undefined, listener: () => void): void {
  provider?.on?.("accountsChanged", listener);
  provider?.on?.("chainChanged", listener);
}
