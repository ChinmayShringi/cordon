// Page logic for the three views. Reaches the chain only through the chain adapter.
import { USD, U64_MAX } from "./mock-client.js";
import { createChainAdapter } from "./chain.js";
import { DEPLOYMENT } from "./deployment.js";
import { INITIAL, canWrite, describe, isBusy, sessionOf, transition } from "./ui-state.js";
const $ = (id) => document.getElementById(id);
const DEMO = [4000n * USD, 4000n * USD, 4000n * USD];
const WRITE_CONTROLS = ["demo-next", "pay-send", "mint", "burn", "self-transfer", "faucet-mint"];
const FAUCET_AMOUNT = 20000n * USD;
const ZERO = "0x0000000000000000000000000000000000000000";
const LIVE_TITLE = "Cordon | Confidential Payments on BSC Testnet";
const LIVE_DESCRIPTION = "Send encrypted test-dollar payments on BNB Smart Chain testnet with Zama FHE and verify auditor-only totals without exposing individual amounts.";
const WAIT_ENCRYPTING = "Encrypting on Zama testnet (about 10 seconds)...";
const WAIT_CONFIRMING = "Waiting for BSC testnet confirmation (usually 12 to 24 seconds)...";
let adapter;
let state = INITIAL;
let reading;
/** What the payer and the auditor could read right after each demo payment. */
let demoResults = [];
const demoWrites = new WeakSet();
/** Undefined means the adapter's default: the first sender, today. */
let sender;
let viewedDay;
let walletChanged = false;
/** The connected wallet's own balance as last read. It stays known while another sender is on screen. */
let funds = null;
const short = (a) => (a === ZERO ? "none" : a.slice(0, 6) + "..." + a.slice(-4));
// The zero address is where mints come from, even when the adapter also lists it as "no sender yet".
const nameOf = (a) => (a === ZERO ? undefined : [...(reading?.senders ?? []), reading?.payee].find((x) => x?.address === a)?.name) ?? short(a);
const hasSender = (a) => a !== "" && a !== ZERO;
const senderName = (a) => (hasSender(a) ? nameOf(a) : "No sender yet");
function ownAccount() {
    const session = sessionOf(state);
    return session?.role === "wallet" ? session.account.toLowerCase() : undefined;
}
/** Who a write from this page comes from. Live, that is only ever the connected wallet. */
const actor = () => (adapter.mode === "live" ? (ownAccount() ?? reading.sender) : reading.sender);
function needsFunds() {
    if (adapter.mode !== "live" || !funds || funds.account !== ownAccount())
        return false;
    return funds.balance < DEMO.slice(demoResults.length).reduce((sum, amount) => sum + amount, 0n);
}
function scanLink(kind, value) {
    const a = document.createElement("a");
    a.className = "scan";
    a.href = "https://testnet.bscscan.com/" + kind + "/" + value;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = short(value);
    return a;
}
function capNote(id, hidden, noun) {
    $(id).hidden = hidden === 0;
    $(id).textContent = hidden.toLocaleString("en-US") + " older " + noun + (hidden === 1 ? " is" : "s are") + " not shown";
}
export function formatUsd(units) {
    const whole = units / USD;
    const frac = units % USD;
    const w = whole.toLocaleString("en-US");
    return frac === 0n ? w : w + "." + frac.toString().padStart(6, "0").replace(/0+$/, "");
}
function dayLabel(d) {
    return new Date(d * 86_400_000).toISOString().slice(0, 10);
}
const KIND_LABEL = {
    payment: "Payment",
    mint: "Mint",
    burn: "Burn",
    "self-transfer": "Self-transfer",
};
function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls)
        e.className = cls;
    if (text !== undefined)
        e.textContent = text;
    return e;
}
function renderExplorer({ ledger, notShown }) {
    const list = $("explorer-list");
    list.replaceChildren();
    $("explorer-empty").hidden = ledger.length > 0;
    for (const r of [...ledger].reverse()) {
        const li = el("li", "row" + (r.counted ? "" : " uncounted"));
        li.dataset.kind = r.kind;
        const head = el("div", "row-head");
        head.append(el("span", "row-kind", KIND_LABEL[r.kind]), el("span", "row-day", dayLabel(r.day)));
        const path = el("div", "row-path");
        path.append(el("span", "addr", nameOf(r.from)), el("span", "arrow", "to"), el("span", "addr", nameOf(r.to)));
        const amount = el("div", "row-amount");
        if (r.kind === "payment" || r.kind === "self-transfer") {
            const bar = el("span", "cipher");
            bar.setAttribute("aria-hidden", "true");
            amount.append(bar, el("span", "sr-only", "Amount encrypted"));
            amount.append(el("span", "amount-note", "encrypted"));
        }
        else {
            amount.append(el("span", "amount-note", "public faucet amount"));
        }
        const tag = el("span", "tag " + (r.counted ? "tag-counted" : "tag-uncounted"), r.counted ? "Counted" : "Not counted");
        li.append(head, path, amount, tag);
        const { txHash } = r;
        if (txHash)
            head.append(scanLink("tx", txHash));
        list.append(li);
    }
    const counted = ledger.filter((r) => r.counted).length;
    $("explorer-count").textContent = counted + (counted === 1 ? " counted payment" : " counted payments");
    capNote("explorer-cap", notShown.actions, "movement");
}
function renderPayer({ sender, payer, dailyLimit, notShown }) {
    $("payer-name").textContent = senderName(sender);
    $("payer-balance").textContent = payer ? formatUsd(payer.balance) : "sealed";
    $("payer-total").textContent = payer ? formatUsd(payer.total) : "sealed";
    $("payer-total-note").textContent = !payer
        ? "Only the sender can decrypt these amounts."
        : payer.total === U64_MAX
            ? "Saturated at uint64 max. The total never wraps to 0."
            : payer.total > dailyLimit
                ? "Over the daily limit."
                : "At or under the daily limit.";
    const list = $("payer-list");
    list.replaceChildren();
    $("payer-empty").hidden = !payer || payer.actions.length > 0;
    for (const a of [...(payer?.actions ?? [])].reverse()) {
        const outgoing = a.from === sender;
        const li = el("li", "row" + (a.counted && outgoing ? "" : " uncounted"));
        const head = el("div", "row-head");
        head.append(el("span", "row-kind", KIND_LABEL[a.kind]), el("span", "row-day", outgoing ? "to " + nameOf(a.to) : "from " + nameOf(a.from)));
        const amount = el("div", "row-amount");
        amount.append(el("span", "amount-plain", formatUsd(a.moved)));
        let note = "";
        if (a.kind === "payment")
            note = outgoing ? "counted for you" : "counted for " + nameOf(a.from);
        else
            note = "not counted";
        if (a.moved !== a.amount)
            note += ", nothing moved (not enough balance)";
        amount.append(el("span", "amount-note", note));
        const { txHash } = a;
        if (txHash)
            head.append(scanLink("tx", txHash));
        li.append(head, amount);
        list.append(li);
    }
    drawGauge("payer-gauge", payer?.total ?? 0n, payer !== null);
    capNote("payer-cap", payer ? notShown.actions : 0, "movement");
}
function renderAuditor({ sender, day, ledger, auditorView: view, notShown }) {
    const disclosed = view !== null && view > 0n;
    const counted = ledger.filter((a) => a.counted && a.from === sender && a.day === day).length;
    $("auditor-panel").dataset.state = disclosed ? "disclosed" : "sealed";
    $("auditor-whose").textContent = !hasSender(sender) ? "a sender's" : nameOf(sender) === "You" ? "your" : nameOf(sender) + "'s";
    $("auditor-value").textContent = view === null ? "?" : formatUsd(view);
    $("auditor-stamp").textContent = disclosed ? "Disclosed" : "Sealed";
    $("auditor-note").textContent = !hasSender(sender)
        ? "No sender yet"
        : view === null
            ? "Only the auditor can decrypt this view."
            : disclosed
                ? "The daily total passed the limit, so the auditor can read it."
                : counted === 0
                    ? "No counted payment from this sender on this day. The view reads 0."
                    : "The daily total is at or under the limit, so the view reads 0.";
    $("auditor-count").textContent = String(counted);
    capNote("auditor-cap", notShown.senderDays, "sender-day");
    // A cut list must not hide a payer: any address can still be checked by hand.
    if (notShown.senderDays > 0)
        $("auditor-cap").textContent += ". To check a sender who is missing here, type the address above.";
    drawGauge("auditor-gauge", view ?? 0n, disclosed);
}
// A vertical scale from 0 to 16,000 USD. The limit line sits at 10,000.
const SCALE_MAX = 16000n * USD;
function drawGauge(id, value, visible) {
    const g = $(id);
    const clamped = value > SCALE_MAX ? SCALE_MAX : value;
    const pct = Number((clamped * 1000n) / SCALE_MAX) / 10;
    g.style.setProperty("--fill", visible ? pct + "%" : "0%");
    g.dataset.visible = visible ? "yes" : "no";
}
function renderSteps() {
    const steps = document.querySelectorAll("#steps li");
    steps.forEach((s, i) => {
        const result = demoResults[i];
        const planned = DEMO.slice(0, i + 1).reduce((sum, amount) => sum + amount, 0n);
        const view = result?.view ?? null;
        s.dataset.done = result ? "yes" : "no";
        s.classList.toggle("step-reveal", view !== null && view > 0n);
        s.querySelector(".step-total").textContent = "total " + formatUsd(result?.total ?? planned);
        s.querySelector(".step-view").textContent = "auditor sees " + (view === null ? "?" : formatUsd(view));
    });
    $("demo-next").textContent =
        demoResults.length < DEMO.length ? "Send demo payment " + (demoResults.length + 1) + " of 3 (4,000)" : "All three demo payments sent";
}
function renderDay({ day, today, firstDay }) {
    $("day-label").textContent = dayLabel(day) + (day === today ? " (today)" : " (earlier day)");
    $("day-prev").disabled = day <= firstDay;
    $("day-next").disabled = day >= today;
}
function renderSenders({ senders, sender, payee }) {
    const select = $("sender-select");
    const options = senders.map((a) => ({ address: a.address, name: adapter.mode === "stand-in" ? a.name + " (mock)" : a.name }));
    if (hasSender(sender) && !senders.some((a) => a.address === sender))
        options.push({ address: sender, name: short(sender) });
    if ([...select.options].map((o) => o.value).join() !== options.map((o) => o.address).join()) {
        select.replaceChildren(...options.map((o) => new Option(o.name, o.address)));
    }
    $("demo-who").textContent =
        adapter.mode === "stand-in"
            ? (senders[0]?.name ?? "A sender") + " pays " + payee.name + " three times. Watch the auditor column."
            : ownAccount()
                ? "You pay " + payee.name + " three times. Watch the auditor column."
                : "Connect a wallet to pay " + payee.name + " three times. Watching needs no wallet: the auditor panel reads with a public demo key.";
}
function render() {
    if (reading) {
        renderSenders(reading);
        $("sender-select").value = reading.sender;
        renderExplorer(reading);
        renderPayer(reading);
        renderAuditor(reading);
        renderDay(reading);
    }
    renderSteps();
    renderState();
}
function renderState() {
    const notice = describe(state, adapter.mode);
    $("chain-state").dataset.state = state.kind;
    $("state-title").textContent = notice.title;
    $("state-detail").textContent = notice.detail;
    const action = $("state-action");
    action.hidden = !notice.action;
    action.dataset.action = notice.action ?? "";
    action.textContent = notice.actionLabel ?? "";
    const writable = canWrite(state, adapter.mode);
    $("faucet").hidden = !needsFunds();
    renderWait();
    for (const id of WRITE_CONTROLS) {
        const off = !writable || (id === "demo-next" && (demoResults.length >= DEMO.length || needsFunds()));
        if (off)
            $(id).setAttribute("aria-disabled", "true");
        else
            $(id).removeAttribute("aria-disabled");
    }
    for (const id of ["connect-wallet", "demo-auditor"]) {
        if (isBusy(state))
            $(id).setAttribute("aria-disabled", "true");
        else
            $(id).removeAttribute("aria-disabled");
    }
}
function renderWait() {
    const note = $("wait-note");
    let text = "";
    if (adapter.mode === "live" && isBusy(state) && state.intent.op === "write") {
        if (state.kind === "encrypting")
            text = WAIT_ENCRYPTING;
        else if (state.kind === "sending" || state.kind === "confirming" || state.kind === "decrypting")
            text = WAIT_CONFIRMING;
        const row = $(state.intent.write.kind === "mint" && !$("faucet").hidden ? "faucet" : "controls");
        if (note.parentElement !== row)
            row.append(note);
    }
    note.hidden = text === "";
    note.textContent = text;
}
function announce(text) {
    $("live-status").textContent = text;
}
function dispatch(event) {
    const before = state;
    state = transition(state, event);
    renderState();
    if (state === before)
        return;
    const needsAttention = state.kind === "failed" || state.kind === "wrong-network" || (state.kind === "no-wallet" && state.missing);
    // The panel carries the full text, so the status line only points to it.
    if (isBusy(state))
        announce(describe(state, adapter.mode).title + "...");
    else if (needsAttention)
        announce(describe(state, adapter.mode).title + ". Details next to Connect wallet.");
    if (needsAttention)
        $("chain-state").scrollIntoView({ block: "nearest" });
}
async function load() {
    reading = await adapter.read(sessionOf(state), sender, viewedDay);
    const own = ownAccount();
    if (adapter.mode === "live" && own && reading.payer && reading.sender === own) {
        // The demo steps belong to the account that paid them.
        if (funds && funds.account !== own)
            demoResults = [];
        funds = { account: own, balance: reading.payer.balance };
    }
    const last = demoResults.at(-1);
    if (last?.pending && reading.sender === reading.senders[0]?.address && reading.day === reading.today) {
        demoResults[demoResults.length - 1] = { total: reading.payer?.total ?? null, view: reading.auditorView, pending: false };
    }
}
function writtenMessage(write, moved) {
    const view = reading.auditorView;
    const auditor = view === null ? "" : view > 0n ? " The auditor now sees " + formatUsd(view) + "." : " The auditor still sees 0.";
    const amount = moved === null ? "an encrypted amount" : formatUsd(moved);
    if (write.kind === "mint")
        return "Minted " + formatUsd(write.amount) + " to " + nameOf(write.to) + ". Not counted." + auditor;
    if (write.kind === "burn")
        return nameOf(write.from) + " burned " + formatUsd(write.amount) + ". Not counted." + auditor;
    if (write.from === write.to)
        return nameOf(write.from) + " transferred " + formatUsd(write.amount) + " to itself. Not counted." + auditor;
    const paid = nameOf(write.from) + " paid " + nameOf(write.to) + " " + amount + "." + auditor;
    return demoWrites.has(write) ? "Demo payment " + demoResults.length + ": " + paid : paid;
}
/** Runs one intent from start to finish. Ignored while another one is running. */
async function run(intent, message) {
    if (isBusy(state))
        return;
    dispatch({ type: "start", intent });
    try {
        if (intent.op === "connect") {
            if (intent.switchFirst)
                await adapter.switchNetwork();
            const connection = await adapter.connect(intent.role);
            // Live, a new session starts on its own default sender, so a wallet sees its own balance.
            if (adapter.mode === "live" && intent.role === "wallet")
                sender = undefined;
            dispatch({ type: "connected", connection });
            // The session changed, so what may be read changed with it.
            if (state.kind === "ready")
                await run({ op: "read" }, () => describe(state, adapter.mode).title + ".");
            else
                await load();
        }
        else if (intent.op === "write") {
            const { moved, txHash } = await adapter.write(intent.write, (step) => dispatch({ type: "step", step }));
            if (demoWrites.has(intent.write))
                demoResults.push({ total: null, view: null, pending: true });
            viewedDay = undefined;
            dispatch({ type: "read" });
            await load();
            dispatch({ type: "done" });
            announce(writtenMessage(intent.write, moved));
            if (txHash)
                $("live-status").append(" Transaction ", scanLink("tx", txHash));
        }
        else {
            await load();
            dispatch({ type: "done" });
            if (message)
                announce(message());
        }
    }
    catch (error) {
        const rejected = error.code === 4001;
        const reason = rejected ? "you rejected the request in your wallet" : error.message || String(error);
        dispatch({ type: "failed", reason });
    }
    render();
    if (walletChanged && !isBusy(state))
        recheckWallet();
}
/** The account or chain moved under us, so ask the wallet again rather than trust the old session. */
function recheckWallet() {
    if (state.kind === "connecting")
        return;
    if (isBusy(state)) {
        walletChanged = true;
        return;
    }
    walletChanged = false;
    if (sessionOf(state)?.role !== "wallet" && state.kind !== "wrong-network")
        return;
    sender = undefined;
    void run({ op: "connect", role: "wallet" });
}
function send(write, demo = false) {
    if (!canWrite(state, adapter.mode)) {
        if (isBusy(state))
            return;
        announce(sessionOf(state)?.role === "demo-auditor"
            ? "The demo auditor is read only. Leave demo auditor to send payments."
            : "Connect a wallet on BSC testnet (chain 97) to send.");
        return;
    }
    if (demo)
        demoWrites.add(write);
    sender = write.kind === "mint" ? write.to : write.from;
    void run({ op: "write", write });
}
/** Reads the digits themselves, because large amounts lose their last decimals as a number. */
function parseAmount(input) {
    const match = /^(\d*)(?:\.(\d{1,6})0*)?$/.exec(input.value.trim());
    if (!match)
        return null;
    const units = BigInt(match[1] || "0") * USD + BigInt((match[2] ?? "").padEnd(6, "0"));
    return units > 0n && units <= U64_MAX ? units : null;
}
function renderMode() {
    const live = adapter.mode === "live";
    document.body.dataset.mode = adapter.mode;
    $("mode-badge").textContent = live ? "Live on BSC testnet (chain 97)" : "Local stand-in";
    $("mode-note").textContent = live
        ? "Payments are real testnet transactions, test token, no real funds"
        : "Local mock client, nothing deployed, no real funds";
    $("limit-chain").textContent = live ? "Mock token only, testnet only." : "Mock token only, testnet only. Nothing is deployed.";
    $("next-day-field").hidden = !adapter.advanceDay;
    $("reset").hidden = !adapter.reset;
    if (!live)
        return;
    document.title = LIVE_TITLE;
    for (const [selector, content] of [
        ['meta[property="og:title"]', LIVE_TITLE],
        ['meta[name="twitter:title"]', LIVE_TITLE],
        ['meta[name="description"]', LIVE_DESCRIPTION],
        ['meta[property="og:description"]', LIVE_DESCRIPTION],
        ['meta[name="twitter:description"]', LIVE_DESCRIPTION],
    ]) {
        document.querySelector(selector).setAttribute("content", content);
    }
    if (DEPLOYMENT.token) {
        $("token-link").hidden = false;
        $("token-link").append("Token ", scanLink("address", DEPLOYMENT.token));
    }
}
window.addEventListener("DOMContentLoaded", async () => {
    adapter = await createChainAdapter(location.search);
    const select = $("sender-select");
    renderMode();
    adapter.onWalletChange(recheckWallet);
    $("connect-wallet").addEventListener("click", () => void run({ op: "connect", role: "wallet" }));
    $("demo-auditor").addEventListener("click", () => void run({ op: "connect", role: "demo-auditor" }));
    $("state-action").addEventListener("click", () => {
        const action = $("state-action").dataset.action;
        if (action === "switch")
            void run({ op: "connect", role: "wallet", switchFirst: true });
        else if (action === "retry" && state.kind === "failed") {
            const { retry } = state;
            void run(retry, () => "Status checked.");
        }
        else if (action === "leave") {
            dispatch({ type: "leave" });
            sender = undefined;
            void run({ op: "read" }, () => "No wallet connected.");
        }
    });
    $("demo-next").addEventListener("click", () => {
        const amount = DEMO[demoResults.length];
        if (amount === undefined || !reading)
            return;
        if (needsFunds())
            return announce("Get test dollars first: the balance is below the remaining demo payments.");
        const from = adapter.mode === "live" ? actor() : reading.senders[0].address;
        send({ kind: "pay", from, to: reading.payee.address, amount }, true);
    });
    $("faucet-mint").addEventListener("click", () => {
        const own = ownAccount();
        if (own)
            send({ kind: "mint", to: own, amount: FAUCET_AMOUNT });
    });
    $("inspect-form").addEventListener("submit", (e) => {
        e.preventDefault();
        if (isBusy(state))
            return;
        const typed = $("inspect-address").value.trim();
        const valid = /^0x[0-9a-fA-F]{40}$/.test(typed) && typed !== ZERO;
        $("inspect-error").hidden = valid;
        $("inspect-address").setAttribute("aria-invalid", String(!valid));
        if (!valid)
            return;
        sender = typed.toLowerCase();
        void run({ op: "read" }, () => "Showing " + nameOf(reading.sender) + ".");
    });
    $("pay-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const amount = parseAmount($("pay-amount"));
        if (amount === null)
            return announce("Enter an amount above 0, with at most 6 decimals, up to " + formatUsd(U64_MAX) + ".");
        if (reading)
            send({ kind: "pay", from: actor(), to: reading.payee.address, amount });
    });
    $("self-transfer").addEventListener("click", () => {
        if (reading)
            send({ kind: "pay", from: actor(), to: actor(), amount: 1000n * USD });
    });
    $("mint").addEventListener("click", () => {
        if (reading)
            send({ kind: "mint", to: actor(), amount: 1000n * USD });
    });
    $("burn").addEventListener("click", () => {
        if (reading)
            send({ kind: "burn", from: actor(), amount: 1000n * USD });
    });
    $("next-day").addEventListener("click", () => {
        if (isBusy(state))
            return;
        adapter.advanceDay?.();
        viewedDay = undefined;
        void run({ op: "read" }, () => "New UTC day " + dayLabel(reading.today) + ". Each sender starts a fresh daily total.");
    });
    $("reset").addEventListener("click", () => {
        if (isBusy(state))
            return;
        adapter.reset?.();
        demoResults = [];
        viewedDay = undefined;
        void run({ op: "read" }, () => "Demo reset.");
    });
    select.addEventListener("change", () => {
        if (isBusy(state)) {
            select.value = reading?.sender ?? "";
            return;
        }
        sender = select.value;
        void run({ op: "read" }, () => "Showing " + nameOf(reading.sender) + ".");
    });
    const moveDay = (by) => {
        if (isBusy(state) || !reading)
            return;
        viewedDay = reading.day + by;
        void run({ op: "read" }, () => "Showing " + dayLabel(reading.day) + ".");
    };
    $("day-prev").addEventListener("click", () => moveDay(-1));
    $("day-next").addEventListener("click", () => moveDay(1));
    await run({ op: "read" }, () => (reading.ledger.length > 0 ? "Showing the public history." : "No payments yet."));
    document.body.dataset.ready = "yes";
});
export { U64_MAX };
