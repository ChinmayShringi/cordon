// Page logic for the three views. Reads only through the mock client interface.
import { ACCOUNTS, USD, U64_MAX, createMockClient } from "./mock-client.js";
const $ = (id) => document.getElementById(id);
const DEMO = [4000n * USD, 4000n * USD, 4000n * USD];
let client;
/** What the payer and the auditor could read right after each demo payment. */
let demoResults = [];
let viewedDay = 0;
let firstDay = 0;
let sender = ACCOUNTS.alice.address;
const short = (a) => (a === "0x0000000000000000000000000000000000000000" ? "none" : a.slice(0, 6) + "..." + a.slice(-4));
const nameOf = (a) => Object.values(ACCOUNTS).find((x) => x.address === a)?.name ?? short(a);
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
function renderExplorer() {
    const list = $("explorer-list");
    list.replaceChildren();
    const rows = client.publicLedger();
    $("explorer-empty").hidden = rows.length > 0;
    for (const r of [...rows].reverse()) {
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
        list.append(li);
    }
    const counted = rows.filter((r) => r.counted).length;
    $("explorer-count").textContent = counted + (counted === 1 ? " counted payment" : " counted payments");
}
function renderPayer() {
    const v = client.payerView(sender, viewedDay);
    $("payer-name").textContent = nameOf(sender);
    $("payer-balance").textContent = formatUsd(v.balance);
    $("payer-total").textContent = formatUsd(v.total);
    $("payer-total-note").textContent = v.saturated
        ? "Saturated at uint64 max. The total never wraps to 0."
        : v.total > client.dailyLimit
            ? "Over the daily limit."
            : "At or under the daily limit.";
    const list = $("payer-list");
    list.replaceChildren();
    $("payer-empty").hidden = v.actions.length > 0;
    for (const a of [...v.actions].reverse()) {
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
        li.append(head, amount);
        list.append(li);
    }
    drawGauge("payer-gauge", v.total, true);
}
function renderAuditor() {
    const v = client.auditorView(sender, viewedDay);
    const panel = $("auditor-panel");
    panel.dataset.state = v.disclosed ? "disclosed" : "sealed";
    $("auditor-sender").textContent = nameOf(sender);
    $("auditor-value").textContent = formatUsd(v.view);
    $("auditor-stamp").textContent = v.disclosed ? "Disclosed" : "Sealed";
    $("auditor-note").textContent = v.disclosed
        ? "The daily total passed the limit, so the auditor can read it."
        : v.countedPayments === 0
            ? "No counted payment from this sender on this day. The view reads 0."
            : "The daily total is at or under the limit, so the view reads 0.";
    $("auditor-count").textContent = String(v.countedPayments);
    drawGauge("auditor-gauge", v.view, v.disclosed);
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
        s.dataset.done = result ? "yes" : "no";
        s.classList.toggle("step-reveal", result?.disclosed ?? false);
        s.querySelector(".step-total").textContent = "total " + formatUsd(result ? result.total : planned);
        s.querySelector(".step-view").textContent = "auditor sees " + (result ? formatUsd(result.view) : "?");
    });
    const next = $("demo-next");
    if (demoResults.length < DEMO.length) {
        next.textContent = "Send demo payment " + (demoResults.length + 1) + " of 3 (4,000)";
        next.removeAttribute("aria-disabled");
    }
    else {
        next.textContent = "All three demo payments sent";
        next.setAttribute("aria-disabled", "true");
    }
}
function renderDay() {
    const today = client.currentDay();
    $("day-label").textContent = dayLabel(viewedDay) + (viewedDay === today ? " (today)" : " (earlier day)");
    $("day-prev").disabled = viewedDay <= firstDay;
    $("day-next").disabled = viewedDay >= today;
}
function render() {
    renderExplorer();
    renderPayer();
    renderAuditor();
    renderSteps();
    renderDay();
}
function announce(text) {
    $("live-status").textContent = text;
}
function afterAction(text) {
    viewedDay = client.currentDay();
    render();
    announce(text);
}
function auditorSays() {
    const v = client.auditorView(sender, client.currentDay());
    return v.disclosed ? "The auditor now sees " + formatUsd(v.view) + "." : "The auditor still sees 0.";
}
function setup() {
    client = createMockClient();
    demoResults = [];
    viewedDay = client.currentDay();
    firstDay = viewedDay;
    sender = $("sender-select").value || ACCOUNTS.alice.address;
    render();
}
/** Reads the digits themselves, because large amounts lose their last decimals as a number. */
function parseAmount(input) {
    const match = /^(\d*)(?:\.(\d{1,6})0*)?$/.exec(input.value.trim());
    if (!match)
        return null;
    const units = BigInt(match[1] || "0") * USD + BigInt((match[2] ?? "").padEnd(6, "0"));
    return units > 0n && units <= U64_MAX ? units : null;
}
function payeeOf(from) {
    return from === ACCOUNTS.carol.address ? ACCOUNTS.alice.address : ACCOUNTS.carol.address;
}
window.addEventListener("DOMContentLoaded", () => {
    const select = $("sender-select");
    for (const a of [ACCOUNTS.alice, ACCOUNTS.bob]) {
        const o = document.createElement("option");
        o.value = a.address;
        o.textContent = a.name + " (mock)";
        select.append(o);
    }
    setup();
    $("demo-next").addEventListener("click", () => {
        const amount = DEMO[demoResults.length];
        if (amount === undefined)
            return;
        sender = ACCOUNTS.alice.address;
        select.value = sender;
        client.transfer(ACCOUNTS.alice.address, ACCOUNTS.carol.address, amount);
        const { view, disclosed } = client.auditorView(sender);
        demoResults = [...demoResults, { total: client.payerView(sender).total, view, disclosed }];
        afterAction("Demo payment " + demoResults.length + ": Alice paid Carol 4,000. " + auditorSays());
    });
    $("pay-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const amount = parseAmount($("pay-amount"));
        if (amount === null)
            return announce("Enter an amount above 0, with at most 6 decimals, up to " + formatUsd(U64_MAX) + ".");
        const r = client.transfer(sender, payeeOf(sender), amount);
        afterAction(nameOf(sender) + " paid " + nameOf(payeeOf(sender)) + " " + formatUsd(r.moved) + ". " + auditorSays());
    });
    $("self-transfer").addEventListener("click", () => {
        client.transfer(sender, sender, 1000n * USD);
        afterAction(nameOf(sender) + " transferred 1,000 to itself. Not counted. " + auditorSays());
    });
    $("mint").addEventListener("click", () => {
        client.mint(sender, 1000n * USD);
        afterAction("Minted 1,000 to " + nameOf(sender) + ". Not counted. " + auditorSays());
    });
    $("burn").addEventListener("click", () => {
        client.burn(sender, 1000n * USD);
        afterAction(nameOf(sender) + " burned 1,000. Not counted. " + auditorSays());
    });
    $("next-day").addEventListener("click", () => {
        client.advanceDay();
        afterAction("New UTC day " + dayLabel(client.currentDay()) + ". Each sender starts a fresh daily total.");
    });
    $("reset").addEventListener("click", () => {
        setup();
        announce("Demo reset.");
    });
    select.addEventListener("change", () => {
        sender = select.value;
        render();
        announce("Showing " + nameOf(sender) + ".");
    });
    $("day-prev").addEventListener("click", () => {
        viewedDay -= 1;
        render();
    });
    $("day-next").addEventListener("click", () => {
        viewedDay += 1;
        render();
    });
    document.body.dataset.ready = "yes";
});
export { U64_MAX };
