import { ACCOUNTS, createMockClient } from "./mock-client.js";
import { connectWallet, switchToBscTestnet, watchWallet } from "./wallet.js";
export function createStandInAdapter({ pace = 0, failAt, wallet = () => undefined } = {}) {
    let client = createMockClient();
    let firstDay = client.currentDay();
    let pendingFailure = failAt;
    async function stage(name) {
        if (pace > 0)
            await new Promise((r) => setTimeout(r, pace));
        if (pendingFailure !== name)
            return;
        pendingFailure = undefined;
        throw new Error("Simulated failure in the local stand-in");
    }
    return {
        mode: "stand-in",
        async connect(role) {
            return role === "demo-auditor" ? { kind: "ready", session: { role } } : connectWallet(wallet());
        },
        switchNetwork: () => switchToBscTestnet(wallet()),
        onWalletChange: (listener) => watchWallet(wallet(), listener),
        async read(session, sender = ACCOUNTS.alice.address, day = client.currentDay()) {
            await stage("decrypting");
            const payer = session?.role === "demo-auditor" ? null : client.payerView(sender, day);
            return {
                sender,
                day,
                firstDay,
                today: client.currentDay(),
                dailyLimit: client.dailyLimit,
                senders: [ACCOUNTS.alice, ACCOUNTS.bob],
                payee: ACCOUNTS.carol,
                ledger: client.publicLedger(),
                payer,
                auditorView: client.auditorView(sender, day).view,
                notShown: { actions: 0, senderDays: 0 },
            };
        },
        async write(write, onStep) {
            const steps = write.kind === "pay" ? ["encrypting", "signing", "sending", "confirming"] : ["signing", "sending", "confirming"];
            for (const step of steps) {
                onStep(step);
                await stage(step);
            }
            if (write.kind === "mint")
                return client.mint(write.to, write.amount);
            if (write.kind === "burn")
                return client.burn(write.from, write.amount);
            return client.transfer(write.from, write.to, write.amount);
        },
        advanceDay: () => void client.advanceDay(),
        reset() {
            client = createMockClient();
            firstDay = client.currentDay();
        },
    };
}
