export const BSC_TESTNET = 97;
const BSC_TESTNET_HEX = "0x" + BSC_TESTNET.toString(16);
export async function connectWallet(provider) {
    if (!provider)
        return { kind: "no-wallet" };
    const [account] = (await provider.request({ method: "eth_requestAccounts" }));
    if (!account)
        throw new Error("The wallet returned no account");
    const chainId = Number(await provider.request({ method: "eth_chainId" }));
    if (chainId !== BSC_TESTNET)
        return { kind: "wrong-network", chainId };
    return { kind: "ready", session: { role: "wallet", account } };
}
/** What the wallet says right now, without opening it. Asked again before every transaction. */
export async function walletNow(provider) {
    const [account] = (await provider.request({ method: "eth_accounts" }));
    return { account, chainId: Number(await provider.request({ method: "eth_chainId" })) };
}
export async function switchToBscTestnet(provider) {
    if (!provider)
        throw new Error("No browser wallet was found");
    try {
        await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BSC_TESTNET_HEX }] });
    }
    catch (error) {
        // 4902: the wallet does not know the chain yet.
        if (error.code !== 4902)
            throw error;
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
export function watchWallet(provider, listener) {
    provider?.on?.("accountsChanged", listener);
    provider?.on?.("chainChanged", listener);
}
