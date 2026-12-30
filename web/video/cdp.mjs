import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome } from "./chrome.mjs";
import { FRAME } from "./shots.mjs";

export async function waitFor(check, what, tries = 100) {
  for (let i = 0; i < tries; i++) {
    try {
      const value = await check();
      if (value) return value;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

export async function launchChrome({ debugPort }) {
  const profile = mkdtempSync(join(tmpdir(), "chrome-bnb-video-"));
  const chrome = spawn(
    findChrome(),
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--hide-scrollbars",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const version = await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json(), "Chrome");
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });

  let sessionId;
  let nextId = 0;
  const pending = new Map();
  const consoleErrors = [];

  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
    if (msg.method === "Runtime.exceptionThrown") {
      consoleErrors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    }
    if (msg.method === "Runtime.consoleAPICalled" && ["error", "assert"].includes(msg.params.type)) {
      consoleErrors.push(JSON.stringify(msg.params.args));
    }
    if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
      consoleErrors.push(msg.params.entry.text + " " + (msg.params.entry.url ?? ""));
    }
  });

  function send(method, params = {}, session = sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
      ws.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
  }

  const { targetId } = await send("Target.createTarget", { url: "about:blank" }, undefined);
  ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }, undefined));
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: FRAME.width,
    height: FRAME.height,
    deviceScaleFactor: FRAME.deviceScaleFactor,
    mobile: false,
  });

  async function evaluate(expression) {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  }

  async function navigate(url) {
    await send("Page.navigate", { url });
    await waitFor(() => evaluate("document.readyState === 'complete'"), `load ${url}`);
  }

  async function screenshot() {
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  }

  async function close() {
    try { ws.close(); } catch {}
    chrome.kill();
  }

  return { send, evaluate, navigate, screenshot, close, consoleErrors, chrome };
}

export function pngSize(buffer) {
  if (buffer.length < 24 || buffer.toString("ascii", 1, 4) !== "PNG") {
    throw new Error("not a PNG");
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}
