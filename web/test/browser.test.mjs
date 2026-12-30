// Browser checks for the three views, driven through headless Chrome's DevTools protocol.
// Run from web/: node test/browser.test.mjs
// Screenshots: SCREENSHOTS=1 node test/browser.test.mjs
import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOYMENT } from "../deployment.js";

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
let port;
let url = "";

let server;
let chrome;
let ws;
let sessionId;
let nextId = 0;
const pending = new Map();
const consoleErrors = [];
let onPaused;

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

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const chosen = probe.address().port;
      probe.close(() => resolve(chosen));
    });
  });
}

before(async () => {
  port = await freePort();
  url = `http://127.0.0.1:${port}/`;
  server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "--directory", webDir], { stdio: "ignore" });
  await waitFor(async () => (await fetch(url)).ok, "the local server");
  const profile = mkdtempSync(join(tmpdir(), "chrome-bnb-"));
  chrome = spawn(
    findChrome(),
    ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
    { stdio: "ignore" },
  );
  const debugPort = await waitFor(() => {
    const path = join(profile, "DevToolsActivePort");
    if (!existsSync(path)) return "";
    const value = readFileSync(path, "utf8").split(/\r?\n/)[0].trim();
    return /^[0-9]+$/.test(value) && value !== "0" ? value : "";
  }, "Chrome DevToolsActivePort");
  const version = await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json(), "Chrome");
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
    if (msg.method === "Runtime.exceptionThrown") consoleErrors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === "Runtime.consoleAPICalled" && ["error", "assert"].includes(msg.params.type)) consoleErrors.push(JSON.stringify(msg.params.args));
    if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") consoleErrors.push(msg.params.entry.text + " " + (msg.params.entry.url ?? ""));
    if (msg.method === "Fetch.requestPaused") onPaused?.(msg.params);
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" }, undefined);
  ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }, undefined));
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  if (saveShots) mkdirSync(shotsDir, { recursive: true });
});

after(() => {
  ws?.close();
  chrome?.kill();
  server?.kill();
});

afterEach(() => {
  assert.deepEqual(consoleErrors.splice(0), [], "browser console errors");
});

async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}

let livePage = false;

async function open({ width, height = 900, reducedMotion = false, query = "pace=0", standIn = !livePage }) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }],
  });
  const params = new URLSearchParams(query);
  params.delete("stand-in");
  const rest = params.toString();
  const search = standIn ? (rest ? `stand-in&${rest}` : "stand-in") : rest;
  await send("Page.navigate", { url: url + (search ? "?" + search : "") });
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
      // On phone the auditor comes first, straight after the demo, then the public explorer and the payer.
      const [pub, payer, aud] = boxes;
      assert.ok(aud.y < pub.y && pub.y < payer.y, JSON.stringify(boxes));
    }
    const size = await evaluate(`(() => {
      const client = document.documentElement.clientWidth;
      const tooWide = [...document.querySelectorAll("body *")]
        .map((e) => ({ what: e.tagName + (e.id && "#" + e.id), right: e.getBoundingClientRect().right }))
        .filter((e) => e.right > client + 0.5);
      return { scroll: document.documentElement.scrollWidth, client, tooWide };
    })()`);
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

// Layout fit checks for bnb-ui-fit.
const rect = (selector) =>
  evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; })()`);

async function viewportShot(name) {
  if (!saveShots) return;
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(shotsDir, name), Buffer.from(r.data, "base64"));
}

function insideViewport(box, height, what) {
  assert.ok(box.top >= 0 && box.bottom <= height, `${what} is outside the viewport: ${JSON.stringify(box)}`);
}

for (const reducedMotion of [false, true]) {
  const tag = reducedMotion ? " with reduced motion" : "";
  test(`1280x720: demo button, three steps and auditor panel fit on one screen${tag}`, async () => {
    await open({ width: 1280, height: 720, reducedMotion });
    for (let payment = 0; payment <= 3; payment++) {
      if (payment > 0) {
        await click("demo-next");
        await settle();
      }
      assert.equal(await evaluate("window.scrollY"), 0);
      insideViewport(await rect("#demo-next"), 720, "demo button");
      const steps = await evaluate("[...document.querySelectorAll('#steps li')].map((li) => { const r = li.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })");
      assert.equal(steps.length, 3);
      steps.forEach((s, i) => insideViewport(s, 720, `step ${i + 1}`));
      insideViewport(await rect("#auditor-panel"), 720, "auditor panel");
      insideViewport(await rect("#auditor-value"), 720, "auditor number");
    }
    assert.equal(await auditor(), "12,000");
    if (!reducedMotion) await viewportShot("desktop-720-third-payment.png");
  });

  test(`390x844: the auditor panel is on screen right after pressing the demo button${tag}`, async () => {
    await open({ width: 390, height: 844, reducedMotion });
    await click("demo-next");
    await settle();
    assert.equal(await evaluate("window.scrollY"), 0);
    const button = await rect("#demo-next");
    const panel = await rect("#auditor-panel");
    assert.ok(panel.top >= button.bottom, `auditor panel starts below the demo button: ${JSON.stringify({ button, panel })}`);
    insideViewport(panel, 844, "auditor panel");
    insideViewport(await rect("#auditor-value"), 844, "auditor number");
    if (!reducedMotion) await viewportShot("phone-844-after-demo.png");
    await demoPayments(2);
    assert.equal(await auditor(), "12,000");
    insideViewport(await rect("#auditor-panel"), 844, "auditor panel after the third payment");
    insideViewport(await rect("#auditor-value"), 844, "auditor number after the third payment");
    const size = await evaluate("({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })");
    assert.ok(size.scroll <= size.client, JSON.stringify(size));
    if (!reducedMotion) await viewportShot("phone-844-third-payment.png");
  });
}

// Reads pixels from a screenshot of the current viewport.
async function pixels() {
  const r = await send("Page.captureScreenshot", { format: "png" });
  return r.data;
}

for (const { name, width, height } of [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 720 },
]) {
  test(`${name}: the pink disclosed background reaches the right edge of the auditor column`, async () => {
    await open({ width, height });
    await demoPayments(3);
    assert.equal(await auditorState(), "disclosed");
    // Scroll so the auditor column is on screen, then compare the column's background just inside
    // its right border with the background in the middle of the column, away from the panel.
    await evaluate("document.querySelector('.view-auditor').scrollIntoView({ block: 'start' })");
    const geo = await evaluate(`(() => {
      // The outer frame is the bordered .views box, or on phone the auditor column's own border.
      const frame = document.querySelector('.views');
      const framed = getComputedStyle(frame).display !== 'contents';
      const v = (framed ? frame : document.querySelector('.view-auditor')).getBoundingClientRect();
      const p = document.getElementById('auditor-panel').getBoundingClientRect();
      return { right: v.right, left: v.left, y: Math.max(v.top + 6, 4), panelTop: p.top, columnLeft: document.querySelector('.view-auditor').getBoundingClientRect().left };
    })()`);
    const data = await pixels();
    const sample = await evaluate(`(async () => {
      const img = new Image();
      img.src = 'data:image/png;base64,${data}';
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const at = (x, y) => [...g.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)];
      return { nearEdge: at(${geo.right} - 4, ${geo.y}), middle: at(${geo.columnLeft} + 6, ${geo.y}), outside: at(${geo.right} + 6, ${geo.y}) };
    })()`);
    const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 3);
    assert.ok(same(sample.nearEdge, sample.middle), `pink stops before the right edge: ${JSON.stringify(sample)}`);
    assert.ok(!same(sample.outside, sample.middle), `expected the page background outside the column: ${JSON.stringify(sample)}`);
  });

  test(`${name}: ruled lines do not run through text`, async () => {
    await open({ width, height });
    await demoPayments(3);
    const exposed = await evaluate(`(() => {
      const opaque = (c) => {
        const m = c.match(/rgba?\\(([^)]+)\\)/);
        if (!m) return false;
        const parts = m[1].split(',').map((x) => Number(x.trim()));
        return parts.length < 4 || parts[3] >= 0.99;
      };
      const covered = (el) => {
        for (let n = el; n && n !== document.body; n = n.parentElement) {
          const s = getComputedStyle(n);
          if (opaque(s.backgroundColor) || s.backgroundImage !== 'none') return true;
        }
        return false;
      };
      const bad = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        if (!t.textContent.trim()) continue;
        const el = t.parentElement;
        if (el.closest('.sr-only, script, style, option')) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (!covered(el)) bad.push(el.tagName.toLowerCase() + (el.className ? '.' + el.className : '') + ': ' + t.textContent.trim().slice(0, 40));
      }
      return bad;
    })()`);
    assert.deepEqual(exposed, [], "text sits directly on the ruled paper");
  });
}

test("the gauge track has an opaque background, not a transparent one", async () => {
  await open({ width: 1280, height: 720 });
  const backgrounds = await evaluate("[...document.querySelectorAll('.gauge')].map((g) => getComputedStyle(g).backgroundColor)");
  assert.equal(backgrounds.length, 2);
  for (const bg of backgrounds) {
    assert.notEqual(bg, "rgba(0, 0, 0, 0)", "gauge background is transparent");
    assert.notEqual(bg, "transparent", "gauge background is transparent");
  }
  assert.deepEqual(backgrounds, ["rgb(244, 244, 245)", "rgb(244, 244, 245)"]);
});

// Cordon product name, metadata, and the step 3 auditor text contrast.
const TITLE = "Cordon | Confidential Payments on BSC Testnet";
const DESCRIPTION = "Send encrypted test-dollar payments on BNB Smart Chain testnet with Zama FHE and verify auditor-only totals without exposing individual amounts.";

async function canonicalLinks() {
  return evaluate("[...document.querySelectorAll('link[rel=\"canonical\"]')].map((link) => link.href)");
}

async function assertCanonical() {
  const links = await canonicalLinks();
  if (DEPLOYMENT.token === null) {
    assert.equal(links.length, 0);
    return;
  }
  assert.equal(links.length, 1);
  assert.match(links[0], /^https:\/\//);
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const parseRgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);

test("Cordon is in the title, the description and the Open Graph and Twitter tags", async () => {
  await open({ width: 1280, height: 720 });
  const meta = await evaluate(`(() => {
    const m = (s) => document.querySelector(s)?.getAttribute('content') ?? null;
    return {
      title: document.title,
      description: m('meta[name="description"]'),
      ogTitle: m('meta[property="og:title"]'),
      ogDescription: m('meta[property="og:description"]'),
      twitterTitle: m('meta[name="twitter:title"]'),
      twitterDescription: m('meta[name="twitter:description"]'),
      jsonLd: document.querySelectorAll('script[type="application/ld+json"]').length,
    };
  })()`);
  assert.equal(meta.title, TITLE);
  assert.equal(meta.ogTitle, TITLE);
  assert.equal(meta.twitterTitle, TITLE);
  assert.equal(meta.description, DESCRIPTION);
  assert.equal(meta.ogDescription, DESCRIPTION);
  assert.equal(meta.twitterDescription, DESCRIPTION);
  await assertCanonical();
  assert.equal(meta.jsonLd, 0);
  for (const file of ["robots.txt", "sitemap.xml"]) {
    assert.equal((await fetch(new URL(file, url))).status, 404, `${file} should not exist`);
  }
});

for (const { name, width, height } of [
  { name: "1280x720", width: 1280, height: 720 },
  { name: "390x844", width: 390, height: 844 },
]) {
  test(`${name}: Cordon is rendered on the page, and the page fits with headroom`, async () => {
    await open({ width, height });
    const brand = await evaluate(`(() => {
      const el = document.querySelector('.product-name');
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        text: el.textContent.trim(),
        box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
        fontSize: s.fontSize, fontWeight: s.fontWeight, color: s.color, letterSpacing: s.letterSpacing,
        visible: s.visibility === 'visible' && s.display !== 'none' && Number(s.opacity) > 0,
        onTop: hit === el || el.contains(hit),
      };
    })()`);
    assert.equal(brand.text, "Cordon");
    assert.ok(brand.visible && brand.box.width > 0 && brand.box.height > 0, JSON.stringify(brand));
    assert.ok(brand.onTop, `Cordon is covered: ${JSON.stringify(brand)}`);
    assert.ok(brand.box.left >= 0 && brand.box.right <= width && brand.box.top >= 0 && brand.box.bottom <= height, JSON.stringify(brand.box));
    assert.equal(brand.fontSize, "14px");
    assert.equal(brand.fontWeight, "700");
    assert.equal(brand.color, "rgb(9, 9, 11)");
    assert.ok(Math.abs(parseFloat(brand.letterSpacing) - -0.14) < 0.01, `tracking ${brand.letterSpacing}`);
    if (width >= 861) {
      const track = await evaluate(`(() => {
        const el = document.querySelector('.kicker-track');
        const s = getComputedStyle(el);
        const k = document.querySelector('.kicker').getBoundingClientRect();
        const n = document.querySelector('.product-name').getBoundingClientRect();
        const t = el.getBoundingClientRect();
        return { text: el.textContent.trim(), fontSize: s.fontSize, fontWeight: s.fontWeight, color: s.color, transform: s.textTransform, spacing: s.letterSpacing, sameLine: Math.abs((n.top + n.bottom) / 2 - (t.top + t.bottom) / 2) < 4 && t.left >= n.right - 1, kickerHeight: k.height };
      })()`);
      assert.equal(track.text, "· BNB Chain privacy, Zama track");
      assert.equal(track.fontSize, "11px");
      assert.equal(track.fontWeight, "600");
      assert.equal(track.color, "rgb(82, 82, 91)");
      assert.equal(track.transform, "uppercase");
      assert.ok(Math.abs(parseFloat(track.spacing) - 0.66) < 0.01, `tracking ${track.spacing}`);
      assert.ok(track.sameLine, JSON.stringify(track));
      assert.equal(track.kickerHeight, 18);
    }

    const labels = await text();
    for (const label of ["Sealed until the daily limit is passed", "TESTNET ONLY", "MOCK TOKEN tmUSD", "Local mock client, nothing deployed, no real funds"]) {
      assert.ok(labels.includes(label), `missing ${label}`);
    }

    // Step 3 after the third payment: "auditor sees 12,000" uses --red-text on the pink step.
    await demoPayments(3);
    const step = await evaluate(`(() => {
      const li = document.querySelectorAll('#steps li')[2];
      const view = li.querySelector('.step-view');
      const token = getComputedStyle(document.documentElement).getPropertyValue('--red-text').trim();
      const probe = document.createElement('span');
      probe.style.color = 'var(--red-text)';
      document.body.appendChild(probe);
      const tokenRgb = getComputedStyle(probe).color;
      probe.remove();
      return { text: view.textContent.trim(), color: getComputedStyle(view).color, background: getComputedStyle(li).backgroundColor, token, tokenRgb, fontSize: getComputedStyle(view).fontSize };
    })()`);
    assert.equal(step.text, "auditor sees 12,000");
    assert.equal(step.token.toLowerCase(), "#b91c1c");
    assert.equal(step.color, step.tokenRgb);
    assert.equal(step.color, "rgb(185, 28, 28)");
    assert.equal(step.background, "rgb(254, 242, 242)");
    const ratio = contrast(parseRgb(step.color), parseRgb(step.background));
    assert.ok(ratio >= 4.5, `step 3 contrast ${ratio.toFixed(2)}:1`);

    // Headroom: no sideways scroll, every visible text run stays inside the viewport, and the
    // auditor panel ends at least 15px above the bottom. Side margins are recorded, not forced:
    // the existing layout keeps 24px (desktop) and 14px (phone) gutters.
    for (let payment = 3; payment >= 0; payment--) {
      if (payment < 3) {
        await click("reset");
        await settle();
        await demoPayments(payment);
      }
      const fit = await evaluate(`(() => {
        const client = document.documentElement.clientWidth;
        let right = 0, left = Infinity;
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.textContent.trim() || n.parentElement.closest('.skip, .sr-only, script, style, option')) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of range.getClientRects()) {
            if (r.width === 0 || r.height === 0) continue;
            left = Math.min(left, r.left);
            right = Math.max(right, r.right);
          }
        }
        const panel = document.getElementById('auditor-panel').getBoundingClientRect();
        return { client, left, right, scroll: document.documentElement.scrollWidth, panelBottom: panel.bottom, scrollY: window.scrollY };
      })()`);
      assert.equal(fit.scrollY, 0);
      assert.ok(fit.scroll <= fit.client, JSON.stringify(fit));
      assert.ok(fit.left >= 0 && fit.right <= fit.client, `text runs outside the viewport: ${JSON.stringify(fit)}`);
      assert.ok(height - fit.panelBottom >= 15, `vertical headroom ${height - fit.panelBottom}px after ${payment} payments: ${JSON.stringify(fit)}`);
    }
  });
}

// Chain adapter states. STATE_SHOTS=<dir> also saves viewport screenshots of each.
const stateShotsDir = process.env.STATE_SHOTS;
const chainState = () => evaluate("document.getElementById('chain-state').dataset.state");
const inState = (name) => waitFor(async () => (await chainState()) === name, `state ${name}`);
const textOf = (id) => evaluate(`document.getElementById('${id}').textContent`);
const blocked = (id) => evaluate(`document.getElementById('${id}').getAttribute('aria-disabled') === 'true'`);
const ledgerRows = () => evaluate("document.querySelectorAll('#explorer-list .row').length");

/** A test double for a browser wallet. It holds no key and can only answer the four calls below. */
async function withWallet({ chainId = "0x61", rejectFirst = false } = {}, body) {
  const source = `(() => {
    let account = "0x1234000000000000000000000000000000005678";
    let chain = ${JSON.stringify(chainId)}, reject = ${rejectFirst};
    const listeners = {};
    window.walletCalls = [];
    window.ethereum = {
      on: (event, listener) => (listeners[event] = listener),
      setChain: (next) => { chain = next; listeners.chainChanged?.(); },
      setAccount: (next) => { account = next; listeners.accountsChanged?.(); },
      async request({ method, params }) {
        window.walletCalls.push(method);
        if (method === "eth_requestAccounts") {
          if (reject) { reject = false; throw Object.assign(new Error("rejected"), { code: 4001 }); }
          return [account];
        }
        if (method === "eth_chainId") return chain;
        if (method === "wallet_switchEthereumChain") { window.ethereum.setChain(params[0].chainId); return null; }
        throw new Error("unexpected " + method);
      },
    };
  })()`;
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source });
  try {
    await body();
  } finally {
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
}

for (const { name, width, height } of [
  { name: "desktop-1280x800", width: 1280, height: 800 },
  { name: "phone-390x844", width: 390, height: 844 },
]) {
  const stateShot = async (label) => {
    if (!stateShotsDir) return;
    mkdirSync(stateShotsDir, { recursive: true });
    // Initial views stay at the top. Others scroll just far enough to include the state panel.
    await evaluate(label === "initial" ? "window.scrollTo(0, 0)" : "window.scrollTo(0, Math.max(0, document.getElementById('chain-state').getBoundingClientRect().bottom + window.scrollY + 12 - innerHeight))");
    const r = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(stateShotsDir, `${name}-${label}.png`), Buffer.from(r.data, "base64"));
  };
  const view = { width, height };

  test(`${name}: the stand-in badge, and the demo auditor button beside Connect wallet`, async () => {
    await open(view);
    assert.equal(await textOf("mode-badge"), "Local stand-in");
    assert.equal(await textOf("demo-auditor"), "Demo auditor · read-only public key, no funds");
    assert.equal(await textOf("connect-wallet"), "Connect wallet");
    const a = await rect("#connect-wallet");
    const b = await rect("#demo-auditor");
    assert.ok(a.right <= b.left && Math.abs(a.top - b.top) < 2, JSON.stringify({ a, b }));
    assert.equal((await text()).includes("Live on BSC testnet"), false);
    const badge = await rect("#mode-badge");
    const product = await rect(".product-name");
    const apart = badge.right <= product.left || badge.left >= product.right || badge.bottom <= product.top || badge.top >= product.bottom;
    assert.ok(apart, `mode badge overlaps the product name: ${JSON.stringify({ badge, product })}`);
    await stateShot("initial");
    if (stateShotsDir) {
      await evaluate("document.getElementById('chain-state').scrollIntoView({ block: 'end' })");
      await stateShot("access-controls");
    }
  });

  test(`${name}: a payment shows encrypting, signing, sending, confirming and decrypting, locked meanwhile`, async () => {
    await open({ ...view, query: "pace=1200" });
    await inState("no-wallet");
    await evaluate("window.seen = []; new MutationObserver(() => window.seen.push(document.getElementById('chain-state').dataset.state)).observe(document.getElementById('chain-state'), { attributeFilter: ['data-state'] })");
    await click("demo-next");
    for (const stage of ["encrypting", "signing", "sending", "confirming", "decrypting"]) {
      await inState(stage);
      assert.match(await textOf("state-detail"), /^Simulated:/);
      for (const id of ["demo-next", "mint", "connect-wallet", "demo-auditor"]) assert.equal(await blocked(id), true, `${id} while ${stage}`);
      await click("demo-next");
      await stateShot(stage);
    }
    await inState("no-wallet");
    assert.deepEqual(await evaluate("[...new Set(window.seen)]"), ["encrypting", "signing", "sending", "confirming", "decrypting", "no-wallet"]);
    assert.equal(await ledgerRows(), 1, "clicks while busy sent nothing more");
    assert.match(await status(), /^Demo payment 1: Alice paid Carol 4,000\. The auditor still sees 0\./);
  });

  test(`${name}: connect with no wallet says so and the stand-in demo still works`, async () => {
    await open(view);
    await click("connect-wallet");
    await inState("no-wallet");
    assert.match(await textOf("state-detail"), /No browser wallet was found/);
    await stateShot("no-wallet");
    await demoPayments(3);
    assert.equal(await auditor(), "12,000");
  });

  test(`${name}: wrong network offers chain 97, switches, and connects without signing`, async () => {
    await withWallet({ chainId: "0x38" }, async () => {
      await open(view);
      await click("connect-wallet");
      await inState("wrong-network");
      assert.match(await textOf("state-detail"), /chain 56\. Switch to BSC testnet \(chain 97\)/);
      await stateShot("wrong-network");
      await click("state-action");
      await inState("ready");
      assert.equal(await textOf("state-title"), "Wallet connected");
      assert.match(await textOf("state-detail"), /never asked to sign/);
      await stateShot("wallet-connected");
      await demoPayments(1);
      assert.deepEqual(await evaluate("[...new Set(window.walletCalls)].sort()"), ["eth_chainId", "eth_requestAccounts", "wallet_switchEthereumChain"]);
      await evaluate("window.ethereum.setChain('0x1')");
      await inState("wrong-network");
    });
  });

  test(`${name}: a rejected connection fails with a reason and Try again recovers`, async () => {
    await withWallet({ rejectFirst: true }, async () => {
      await open(view);
      await click("connect-wallet");
      await inState("failed");
      assert.match(await textOf("state-detail"), /you rejected the request in your wallet\. Nothing was sent/);
      assert.equal(await textOf("state-action"), "Try again");
      await click("state-action");
      await inState("ready");
    });
  });

  test(`${name}: a failed payment stage shows recovery copy and retrying works`, async () => {
    await open({ ...view, query: "pace=0&fail=signing" });
    await click("demo-next");
    await inState("failed");
    assert.match(await textOf("state-detail"), /Failed while signing.*Nothing was sent/);
    assert.equal(await ledgerRows(), 0);
    await stateShot("failed");
    await click("state-action");
    await inState("no-wallet");
    assert.equal(await ledgerRows(), 1);
    assert.match(await status(), /^Demo payment 1:/);
  });

  test(`${name}: a failure after sending only checks status, so nothing is paid twice`, async () => {
    await open({ ...view, query: "pace=0&fail=confirming" });
    await click("demo-next");
    await inState("failed");
    assert.equal(await textOf("state-action"), "Check status");
    await click("state-action");
    await inState("no-wallet");
    assert.equal(await ledgerRows(), 0);
  });

  test(`${name}: the demo auditor reads the view, sees no amounts, and cannot write`, async () => {
    await open(view);
    await demoPayments(3);
    await click("demo-auditor");
    await inState("ready");
    assert.equal(await textOf("state-title"), "Demo auditor");
    assert.match(await textOf("state-detail"), /public, read-only, zero-fund BSC testnet demo key\. In this stand-in no key is in use/);
    assert.equal(await auditor(), "12,000");
    assert.equal(await textOf("payer-total"), "sealed");
    assert.equal(await textOf("payer-balance"), "sealed");
    for (const id of ["pay-send", "mint", "burn", "self-transfer"]) assert.equal(await blocked(id), true, id);
    await click("mint");
    assert.match(await status(), /read only/);
    assert.equal(await ledgerRows(), 3);
    const size = await evaluate("({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })");
    assert.ok(size.scroll <= size.client, JSON.stringify(size));
    await stateShot("demo-auditor");
    await click("state-action");
    await inState("no-wallet");
    assert.equal(await textOf("payer-total"), "12,000");
  });
}

test("the default pace is visible, and the demo still completes", async () => {
  await open({ width: 1280, query: "" });
  await click("demo-next");
  assert.notEqual(await chainState(), "no-wallet");
  await inState("no-wallet");
  assert.equal(await ledgerRows(), 1);
});

const TOKEN = "0x" + "ab".repeat(20);

/** Serves a page whose adapter has mode "live" and whose deployment has a token. Nothing touches a chain. */
async function withLive(body) {
  livePage = true;
  const modules = {
    "chain.js": 'export { createChainAdapter } from "./test/fake-live.js";',
    "deployment.js": `export const DEPLOYMENT = { token: "${TOKEN}", payee: { name: "Demo payee", address: "0x${"c4".repeat(20)}" } };`,
  };
  onPaused = ({ requestId, request }) =>
    void send("Fetch.fulfillRequest", {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "text/javascript" }],
      body: Buffer.from(modules[new URL(request.url).pathname.slice(1)]).toString("base64"),
    });
  await send("Network.enable");
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  await send("Fetch.enable", { patterns: Object.keys(modules).map((file) => ({ urlPattern: "*/" + file })) });
  try {
    await body();
  } finally {
    livePage = false;
    await send("Fetch.disable");
    await send("Network.setCacheDisabled", { cacheDisabled: false });
    onPaused = undefined;
  }
}

test("a live adapter swaps in at chain.js with no page changes", async () => {
  await withLive(() =>
    withWallet({}, async () => {
      await open({ width: 1280 });
      assert.equal(await textOf("mode-badge"), "Live on BSC testnet (chain 97)");
      const t = await text();
      assert.equal(/Local stand-in|Local mock client|Nothing is deployed/.test(t), false);
      assert.equal(await evaluate("document.getElementById('next-day-field').hidden"), true);
      assert.equal(await shown("reset"), false);
      assert.equal(await blocked("demo-next"), true);
      await click("demo-next");
      assert.match(await status(), /Connect a wallet on BSC testnet/);
      assert.equal(await ledgerRows(), 0);
      await click("connect-wallet");
      await inState("ready");
    }),
  );
});

// First visit on the live chain. LIVE_SHOTS=<dir> also saves a viewport screenshot of each state.
const liveShotsDir = process.env.LIVE_SHOTS;
const ME = "0x1234000000000000000000000000000000005678";
const BOB = "0xb0b0000000000000000000000000000000000b0b";
const shown = (id) => evaluate(`document.getElementById('${id}').checkVisibility()`);
const css = (selector, property) => evaluate(`getComputedStyle(document.querySelector('${selector}')).${property}`);
const inspect = async (address) => {
  await evaluate(`(() => { const i = document.getElementById('inspect-address'); i.value = '${address}'; i.focus(); })()`);
  await enter();
};
const noOverflow = async () => {
  const size = await evaluate(`(() => {
    const client = document.documentElement.clientWidth;
    const tooWide = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > client + 0.5).map((e) => e.tagName + "#" + e.id);
    return { scroll: document.documentElement.scrollWidth, client, tooWide };
  })()`);
  assert.ok(size.scroll <= size.client && size.tooWide.length === 0, JSON.stringify(size));
};
const connectLive = async () => {
  await click("connect-wallet");
  await inState("ready");
};
const funded = () => waitFor(async () => !(await shown("faucet")), "the faucet strip to collapse");

test("stand-in: no faucet strip, wait line, token link or cap note, and any address can be inspected", async () => {
  await open({ width: 1280, height: 800 });
  await demoPayments(3);
  for (const id of ["faucet", "wait-note", "token-link", "explorer-cap", "payer-cap", "auditor-cap", "inspect-error"]) assert.equal(await shown(id), false, id);
  await inspect(BOB);
  await waitFor(async () => (await textOf("payer-name")) === "Bob", "Bob");
  assert.equal(await auditor(), "0");
  await inspect("0x" + "D".repeat(40));
  await waitFor(async () => (await textOf("auditor-whose")) === "0xdddd...dddd's", "the typed address");
  assert.equal(await evaluate("document.getElementById('sender-select').value"), "0x" + "d".repeat(40));
  await noOverflow();
});

for (const { name, width, height } of [
  { name: "desktop-1280x800", width: 1280, height: 800 },
  { name: "phone-390x844", width: 390, height: 844 },
]) {
  const view = { width, height };
  const liveShot = async (label, top) => {
    await noOverflow();
    if (!liveShotsDir) return;
    mkdirSync(liveShotsDir, { recursive: true });
    await evaluate(top ? `window.scrollTo(0, document.querySelector('${top}').getBoundingClientRect().top + scrollY - 8)` : "window.scrollTo(0, 0)");
    const r = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(liveShotsDir, `${name}-${label}.png`), Buffer.from(r.data, "base64"));
  };

  test(`${name} live: step 0 gets test dollars, then the three payments unlock`, async () => {
    await withLive(() =>
      withWallet({}, async () => {
        await open(view);
        assert.equal(await shown("faucet"), false, "no strip before a wallet connects");
        await connectLive();
        assert.equal(await textOf("faucet-mint"), "Get 20,000 test dollars (free)");
        assert.equal(await textOf("auditor-whose"), "your");
        assert.match(await textOf("faucet"), /Need gas\? Get free test BNB from the BNB Chain testnet faucet\./);
        assert.equal(await css("#faucet", "backgroundColor"), "rgb(248, 250, 252)");
        assert.equal(await css("#faucet", "borderTopColor"), "rgb(212, 212, 216)");
        assert.equal(await css("#faucet-mint", "backgroundColor"), "rgb(24, 24, 27)");
        assert.equal(await css("#faucet p", "color"), "rgb(82, 82, 91)");
        assert.ok((await rect("#faucet")).bottom <= (await rect("#demo-next")).top, "strip sits above the payment controls");
        assert.equal(await blocked("demo-next"), true);
        await click("demo-next");
        assert.match(await status(), /^Get test dollars first/);
        assert.deepEqual(await evaluate("window.liveWrites"), []);
        await liveShot("step-0-faucet");
        await click("faucet-mint");
        await funded();
        await inState("ready");
        assert.deepEqual(await evaluate("window.liveWrites"), [{ kind: "mint", to: ME, amount: "20000000000" }]);
        assert.equal(await blocked("demo-next"), false);
        await demoPayments(3);
        assert.equal(await textOf("payer-balance"), "8,000");
        assert.equal(await auditor(), "12,000");
        assert.equal(await shown("faucet"), false);
      }),
    );
  });

  test(`${name} live: the strip appears only when the balance cannot cover the remaining payments`, async () => {
    await withLive(() =>
      withWallet({}, async () => {
        await open({ ...view, query: "balance=11999" });
        await connectLive();
        assert.equal(await shown("faucet"), true);
        await open({ ...view, query: "balance=12000" });
        await connectLive();
        assert.equal(await shown("faucet"), false);
        await demoPayments(1);
        assert.equal(await shown("faucet"), false, "8,000 left covers two more payments");
        // Looking at someone else does not forget the wallet's own balance, and writes stay the wallet's.
        await inspect(BOB);
        await inState("ready");
        assert.equal(await shown("faucet"), false);
        await evaluate("document.querySelector('details').open = true");
        await click("burn");
        await waitFor(() => shown("faucet"), "the strip after burning below the remaining payments");
        assert.equal((await evaluate("window.liveWrites.at(-1)")).from, ME);
        // Another account starts its own three steps.
        await evaluate("window.ethereum.setAccount('0x9999000000000000000000000000000000009999')");
        await waitFor(async () => (await textOf("demo-next")).includes("1 of 3"), "fresh demo steps");
      }),
    );
  });

  test(`${name} live: one calm line while encrypting and while waiting for confirmation`, async () => {
    await withLive(() =>
      withWallet({}, async () => {
        await open({ ...view, reducedMotion: true, query: "balance=20000&pace=900" });
        await connectLive();
        assert.equal(await shown("wait-note"), false);
        await click("demo-next");
        await inState("encrypting");
        assert.equal(await textOf("wait-note"), "Encrypting on Zama testnet (about 10 seconds)...");
        assert.equal(await css("#wait-note", "color"), "rgb(82, 82, 91)");
        assert.equal(await css("#wait-note", "animationName"), "none");
        assert.equal(await evaluate("document.getElementById('wait-note').parentElement.id"), "controls");
        await inState("confirming");
        assert.equal(await textOf("wait-note"), "Waiting for BSC testnet confirmation (usually 12 to 24 seconds)...");
        await liveShot("honest-waiting");
        await inState("ready");
        assert.equal(await shown("wait-note"), false);
      }),
    );
  });

  test(`${name} live: without a wallet the auditor panel stays legible and says there is no sender yet`, async () => {
    await withLive(async () => {
      for (const query of ["pace=0", "senders=empty"]) {
        await open({ ...view, query });
        assert.equal(await textOf("auditor-note"), "No sender yet");
        assert.equal(await css("#auditor-note", "color"), "rgb(82, 82, 91)");
        assert.equal(await auditor(), "0");
        assert.equal(await textOf("payer-total"), "sealed");
        assert.equal(await textOf("payer-name"), "No sender yet");
        assert.match(await textOf("demo-who"), /^Connect a wallet to pay Demo payee three times\. Watching needs no wallet/);
        assert.equal(await shown("demo-who"), true);
        assert.equal(await shown("faucet"), false);
      }
      await open({ ...view, query: "pace=0" });
      await liveShot("no-wallet", width < 700 ? ".demo" : undefined);
      await open({ ...view, query: "history" });
      assert.equal(await auditor(), "12,000", "the public demo key shows a value with no wallet");
      assert.equal(await textOf("payer-total"), "sealed");
    });
  });

  test(`${name} live: caps are noted under the lists, and a typed address is read for the viewed day`, async () => {
    await withLive(async () => {
      await open({ ...view, query: "notShown=1,1" });
      assert.equal(await textOf("explorer-cap"), "1 older movement is not shown");
      assert.equal(await textOf("auditor-cap"), "1 older sender-day is not shown. To check a sender who is missing here, type the address above.");
      // A mint comes from the zero address, which is not "no sender yet".
      await open({ ...view, query: "history&notShown=3,2" });
      assert.match(await evaluate("document.querySelector('#explorer-list .row[data-kind=mint] .row-path').textContent"), /^none/);
      assert.equal(await textOf("explorer-cap"), "3 older movements are not shown");
      assert.equal(await textOf("auditor-cap"), "2 older sender-days are not shown. To check a sender who is missing here, type the address above.");
      assert.equal(await shown("payer-cap"), false, "no payer list without a payer");
      assert.equal(await css("#explorer-cap", "color"), "rgb(82, 82, 91)");

      assert.equal(await css("#inspect-address", "borderTopColor"), "rgb(100, 116, 139)");
      assert.match(await css("#inspect-address", "fontFamily"), /^"JetBrains Mono"/);
      assert.equal(await evaluate("document.fonts.load('13px \"JetBrains Mono\"').then((f) => f.length)"), 1);
      assert.equal(await evaluate("document.getElementById('inspect-address').placeholder"), "0x... sender address");
      const reads = await evaluate("window.liveReads.length");
      await inspect("0x123");
      assert.equal(await shown("inspect-error"), true);
      assert.equal(await evaluate("window.liveReads.length"), reads);
      const typed = "0x" + "e".repeat(40);
      await inspect(typed);
      await waitFor(async () => (await textOf("auditor-whose")) === "0xeeee...eeee's", "the typed address");
      assert.equal(await shown("inspect-error"), false);
      const last = await evaluate("window.liveReads.at(-1)");
      assert.equal(last.sender, typed);
      assert.equal(last.day, await evaluate("Date.parse(document.getElementById('day-label').textContent.slice(0, 10)) / 86400000"));
      assert.equal(await auditor(), "0");
      await inspect(BOB);
      await waitFor(async () => (await auditor()) === "12,000", "Bob's total");
      assert.ok(await evaluate("(() => { const i = document.getElementById('inspect-address'); i.value = ''; const fits = i.scrollWidth <= i.clientWidth; i.value = '0xb0b0000000000000000000000000000000000b0b'; return fits; })()"));
      await settle();
      await liveShot("not-shown-and-custom-sender", width < 700 ? ".view-auditor" : ".daybar");
    });
  });

  test(`${name} live: metadata, token link, and transaction links only when there is a hash`, async () => {
    await withLive(() =>
      withWallet({}, async () => {
        await open({ ...view, query: "balance=20000&tx&notShown=2,0" });
        const meta = await evaluate(`[document.title, ...['og:title', 'twitter:title', 'description', 'og:description', 'twitter:description']
          .map((n) => document.querySelector('meta[property="' + n + '"], meta[name="' + n + '"]').content)]`);
        const title = "Cordon | Confidential Payments on BSC Testnet";
        const description = "Send encrypted test-dollar payments on BNB Smart Chain testnet with Zama FHE and verify auditor-only totals without exposing individual amounts.";
        assert.deepEqual(meta, [title, title, title, description, description, description]);
        await assertCanonical();
        assert.equal(await evaluate("document.querySelectorAll('script[type=\"application/ld+json\"]').length"), 0);
        const link = (selector) => evaluate(`(() => { const a = document.querySelector('${selector}'); return a && [a.textContent, a.href, a.target, a.rel]; })()`);
        assert.deepEqual(await link("#token-link a"), ["0xabab...abab", "https://testnet.bscscan.com/address/" + TOKEN, "_blank", "noopener noreferrer"]);
        assert.equal(await css("#token-link a", "color"), "rgb(15, 118, 110)");
        await connectLive();
        await demoPayments(1);
        const hash = "0x" + "2".padStart(64, "f");
        const expected = ["0xffff...fff2", "https://testnet.bscscan.com/tx/" + hash, "_blank", "noopener noreferrer"];
        assert.deepEqual(await link("#explorer-list a"), expected);
        assert.deepEqual(await link("#payer-list a"), expected);
        assert.deepEqual(await link("#live-status a"), expected);
        assert.equal(await textOf("payer-cap"), "2 older movements are not shown");
        await noOverflow();

        await open({ ...view, query: "balance=20000" });
        await connectLive();
        await demoPayments(1);
        assert.equal(await evaluate("document.querySelectorAll('#views a, #live-status a').length"), 0);
      }),
    );
  });
}
