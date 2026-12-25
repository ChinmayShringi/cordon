// Browser checks for the three views, driven through headless Chrome's DevTools protocol.
// Run from web/: node test/browser.test.mjs
// Screenshots: SCREENSHOTS=1 node test/browser.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Chrome lookup that works on Linux and macOS: CHROME, then the macOS app path, then google-chrome.
function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (existsSync(mac)) return mac;
  return "google-chrome";
}

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const shotsDir = join(webDir, "screenshots");
const saveShots = process.env.SCREENSHOTS === "1";
const port = 8781;
const debugPort = 9341;
const url = `http://localhost:${port}/`;

let server;
let chrome;
let ws;
let sessionId;
let nextId = 0;
const pending = new Map();

function send(method, params = {}, session = sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id, method, params, sessionId: session }));
  });
}

async function waitFor(check, what) {
  for (let i = 0; i < 100; i++) {
    try {
      const value = await check();
      if (value) return value;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

before(async () => {
  server = spawn("python3", ["-m", "http.server", String(port), "--directory", webDir], { stdio: "ignore" });
  await waitFor(async () => (await fetch(url)).ok, "the local server");
  const profile = mkdtempSync(join(tmpdir(), "chrome-bnb-"));
  chrome = spawn(
    findChrome(),
    ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "about:blank"],
    { stdio: "ignore" },
  );
  const version = await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json(), "Chrome");
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" }, undefined);
  ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }, undefined));
  await send("Page.enable");
  await send("Runtime.enable");
  if (saveShots) mkdirSync(shotsDir, { recursive: true });
});

after(() => {
  ws?.close();
  chrome?.kill();
  server?.kill();
});

async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}

async function open({ width, height = 900, reducedMotion = false }) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }],
  });
  await send("Page.navigate", { url });
  await waitFor(() => evaluate("document.body.dataset.ready === 'yes'"), "the page to render");
}

async function press(key, code, keyCode, text) {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: keyCode });
  if (text) await send("Input.dispatchKeyEvent", { type: "char", key, code, text });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
}
const tab = () => press("Tab", "Tab", 9);
const enter = () => press("Enter", "Enter", 13, "\r");

async function shot(name) {
  if (!saveShots) return;
  const { cssContentSize } = await send("Page.getLayoutMetrics");
  const r = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 },
  });
  writeFileSync(join(shotsDir, name), Buffer.from(r.data, "base64"));
}

const text = () => evaluate("document.body.innerText");
const auditor = () => evaluate("document.getElementById('auditor-value').textContent");
const auditorState = () => evaluate("document.getElementById('auditor-panel').dataset.state");
const active = () => evaluate("document.activeElement.id || document.activeElement.tagName");
const click = (id) => evaluate(`document.getElementById('${id}').click()`);
const settle = () => evaluate("new Promise((r) => setTimeout(r, 600))");

async function demoPayments(n) {
  for (let i = 0; i < n; i++) {
    await click("demo-next");
    await settle();
  }
}

const widths = [
  { name: "phone", width: 390 },
  { name: "desktop", width: 1280 },
];

for (const { name, width } of widths) {
  test(`${name}: labels, three views side by side on desktop and stacked on phone, no sideways scroll`, async () => {
    await open({ width });
    const t = await text();
    assert.match(t, /TESTNET ONLY/);
    assert.match(t, /MOCK TOKEN tmUSD/);
    assert.match(t, /Public explorer/);
    assert.match(t, /Payer: Alice/);
    assert.match(t, /Auditor/);
    assert.match(t, /1,127,160 HCU/);
    assert.match(t, /5\.64%/);
    assert.equal(/untraceable/i.test(t), false);
    const boxes = await evaluate("[...document.querySelectorAll('.view')].map((v) => { const r = v.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y) }; })");
    assert.equal(boxes.length, 3);
    if (width >= 860) {
      assert.equal(boxes[0].y, boxes[1].y);
      assert.equal(boxes[1].y, boxes[2].y);
      assert.ok(boxes[0].x < boxes[1].x && boxes[1].x < boxes[2].x);
    } else {
      assert.ok(boxes[0].y < boxes[1].y && boxes[1].y < boxes[2].y);
    }
    const size = await evaluate("({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })");
    assert.ok(size.scroll <= size.client, JSON.stringify(size));
    assert.equal(await auditor(), "0");
    await shot(`${name}-default.png`);
  });

  test(`${name}: the third payment reveals the total to the auditor, the first two do not`, async () => {
    await open({ width });
    await demoPayments(1);
    assert.equal(await auditor(), "0");
    await demoPayments(1);
    assert.equal(await auditor(), "0");
    assert.equal(await auditorState(), "sealed");
    await demoPayments(1);
    assert.equal(await auditor(), "12,000");
    assert.equal(await auditorState(), "disclosed");
    assert.equal(await evaluate("document.getElementById('payer-total').textContent"), "12,000");
    const explorer = await evaluate("document.getElementById('explorer-list').innerText");
    assert.equal(explorer.includes("4,000"), false, "public explorer shows no amount");
    assert.equal((await evaluate("document.querySelectorAll('#explorer-list .amount-note').length")), 3);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.step-reveal'), '::after').content`), '"LIMIT PASSED"');
    assert.equal(await evaluate("document.getElementById('demo-next').getAttribute('aria-disabled') === 'true'"), true);
    const size = await evaluate("({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })");
    assert.ok(size.scroll <= size.client, JSON.stringify(size));
    await shot(`${name}-third-payment.png`);
  });

  test(`${name}: mint, burn and self-transfer show as not counted`, async () => {
    await open({ width });
    await evaluate("document.querySelector('details').open = true");
    await click("mint");
    await click("burn");
    await click("self-transfer");
    const rows = await evaluate("[...document.querySelectorAll('#explorer-list .row')].map((r) => r.dataset.kind + ':' + r.querySelector('.tag').textContent)");
    assert.deepEqual(rows, ["self-transfer:Not counted", "burn:Not counted", "mint:Not counted"]);
    assert.equal(await evaluate("document.getElementById('payer-total').textContent"), "0");
    assert.equal(await auditor(), "0");
    assert.match(await evaluate("document.getElementById('explorer-count').textContent"), /^0 counted/);
  });

  test(`${name}: keyboard only sends all three demo payments with Tab and Enter`, async () => {
    await open({ width });
    await evaluate("document.activeElement.blur()");
    await tab();
    assert.equal(await evaluate("document.activeElement.className"), "skip");
    assert.equal(await evaluate("document.querySelector('.skip').getBoundingClientRect().top >= 0"), true);
    await tab();
    assert.equal(await active(), "demo-next");
    const outline = await evaluate("getComputedStyle(document.getElementById('demo-next')).outlineStyle + ' ' + getComputedStyle(document.getElementById('demo-next')).outlineWidth");
    assert.match(outline, /solid [1-9]/);
    await shot(`${name}-keyboard-focus.png`);
    await enter();
    await settle();
    await enter();
    await settle();
    assert.equal(await auditor(), "0");
    await enter();
    await settle();
    assert.equal(await auditor(), "12,000");
    assert.equal(await active(), "demo-next");
    await tab();
    assert.equal(await active(), "reset");
    await enter();
    await settle();
    assert.equal(await auditor(), "0");
    assert.equal(await evaluate("document.querySelectorAll('#explorer-list .row').length"), 0);
    // Every control is reachable by keyboard: walk the tab order with the extra actions open.
    await evaluate("document.querySelector('details').open = true");
    const ids = await evaluate("[...document.querySelectorAll('a[href], button, select, input, summary')].filter((e) => !e.disabled).map((e) => e.id || e.tagName)");
    const reached = [await active()];
    for (let i = 0; i < ids.length; i++) {
      await tab();
      reached.push(await active());
    }
    for (const id of ["demo-next", "reset", "sender-select", "pay-amount", "mint", "burn", "self-transfer", "next-day"]) {
      assert.ok(reached.includes(id), `${id} reachable, got ${reached.join(",")}`);
    }
  });

  test(`${name}: reduced motion turns transitions off and still reveals on the third payment`, async () => {
    await open({ width, reducedMotion: true });
    assert.equal(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.motion-note')).display"), "block");
    const durations = await evaluate("[...document.querySelectorAll('.gauge-fill, .auditor-panel')].map((e) => getComputedStyle(e).transitionDuration)");
    assert.ok(durations.every((d) => d === "0s"), JSON.stringify(durations));
    await demoPayments(3);
    assert.equal(await auditor(), "12,000");
    assert.equal(await auditorState(), "disclosed");
    await shot(`${name}-reduced-motion.png`);
  });

  test(`${name}: with motion allowed, the gauge animates`, async () => {
    await open({ width });
    const d = await evaluate("getComputedStyle(document.querySelector('.gauge-fill')).transitionDuration");
    assert.notEqual(d, "0s");
  });
}

const steps = () =>
  evaluate("[...document.querySelectorAll('#steps li')].map((li) => li.querySelector('.step-total').textContent + ', ' + li.querySelector('.step-view').textContent)");
const payCustom = (amount) =>
  evaluate(`(() => { document.getElementById('pay-amount').value = '${amount}'; document.getElementById('pay-form').requestSubmit(); })()`);
const status = () => evaluate("document.getElementById('live-status').textContent");

test("the demo steps show what the auditor really read, also after another payment", async () => {
  await open({ width: 1280 });
  await payCustom("5000");
  await demoPayments(3);
  assert.deepEqual(await steps(), [
    "total 9,000, auditor sees 0",
    "total 13,000, auditor sees 13,000",
    "total 17,000, auditor sees 17,000",
  ]);
  assert.equal(await auditor(), "17,000");
  await click("reset");
  assert.deepEqual(await steps(), [
    "total 4,000, auditor sees ?",
    "total 8,000, auditor sees ?",
    "total 12,000, auditor sees ?",
  ]);
});

test("a custom amount is used exactly, and one that cannot be used is refused with a reason", async () => {
  await open({ width: 1280 });
  await payCustom("123456.654321");
  assert.match(await status(), /paid Carol 123,456\.654321\./);
  for (const amount of ["99999999999999999999", "1e30", "0.0000001", "0", ""]) {
    await payCustom("1");
    await evaluate("window.pageErrors = 0; addEventListener('error', () => { window.pageErrors += 1; })");
    await evaluate("document.getElementById('pay-form').noValidate = true");
    await payCustom(amount);
    assert.match(await status(), /^Enter an amount/, `amount "${amount}"`);
    assert.equal(await evaluate("window.pageErrors"), 0, `amount "${amount}"`);
  }
});
