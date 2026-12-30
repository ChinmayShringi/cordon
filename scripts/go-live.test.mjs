// Tests for scripts/go-live.mjs. Run from the repo root:
//   node --test scripts/go-live.test.mjs
// Uses a temp copy of the repo files and a fake JSON-RPC server. Never writes the real tree.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, cpSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";

import { checkLive, goLive, GoLiveError } from "./go-live.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts/go-live.mjs");
const PAGE = "https://cordon.example/app/";
const TOKEN = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const AUDITOR = "0x95a10a0053B48Bfd97255413a43Aa37998E21177";
const LIMIT_HEX = "0x" + (10_000_000_000n).toString(16).padStart(64, "0");
const AUDITOR_WORD = "0x" + AUDITOR.slice(2).toLowerCase().padStart(64, "0");
const REAL_FILES = [
  "web/src/deployment.ts",
  "web/index.html",
  "README.md",
  "STATUS.md",
  "web/deployment.js",
  "web/README.md",
  "contracts/README.md",
];

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function realHashes() {
  return Object.fromEntries(
    REAL_FILES.filter((rel) => rel !== "STATUS.md" || existsSync(join(ROOT, rel))).map((rel) => [rel, sha256(join(ROOT, rel))]),
  );
}

const REAL_BEFORE = realHashes();

function copyRepo() {
  const dir = mkdtempSync(join(tmpdir(), "cordon-golive-"));
  cpSync(join(ROOT, "README.md"), join(dir, "README.md"));
  if (existsSync(join(ROOT, "STATUS.md"))) cpSync(join(ROOT, "STATUS.md"), join(dir, "STATUS.md"));
  cpSync(join(ROOT, "web"), join(dir, "web"), {
    recursive: true,
    filter: (src) => !src.includes(`${join(ROOT, "web", "screenshots")}`) && !src.endsWith(`${join("web", "live")}`),
  });
  mkdirSync(join(dir, "contracts"), { recursive: true });
  cpSync(join(ROOT, "contracts/README.md"), join(dir, "contracts/README.md"));
  const modules = join(ROOT, "contracts/node_modules");
  if (existsSync(modules)) symlinkSync(modules, join(dir, "contracts/node_modules"));
  return dir;
}

function fileMap(root) {
  const out = {};
  for (const rel of ["web/src/deployment.ts", "web/index.html", "README.md", "STATUS.md", "web/README.md", "contracts/README.md"]) {
    const path = join(root, rel);
    if (rel === "STATUS.md" && !existsSync(path)) continue;
    out[rel] = readFileSync(path);
  }
  return out;
}

function sameBytes(a, b) {
  for (const key of Object.keys(a)) {
    assert.equal(Buffer.compare(a[key], b[key]), 0, `${key} changed`);
  }
}

function recordingRunner(calls, failOn) {
  return async (script) => {
    calls.push(script);
    if (script === failOn) throw new Error(`${script} failed`);
  };
}

function padWord(hex) {
  return "0x" + hex.replace(/^0x/, "").padStart(64, "0");
}

async function withRpc(state, fn) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const send = (payload) => {
        res.writeHead(200, { "content-type": "application/json", connection: "close" });
        res.end(JSON.stringify(payload));
      };
      if (body.method === "eth_chainId") return send({ jsonrpc: "2.0", id: body.id, result: state.chainId });
      if (body.method === "eth_getCode") return send({ jsonrpc: "2.0", id: body.id, result: state.code });
      if (body.method === "eth_call") {
        const data = body.params[0].data;
        if (data === "0x67eeba0c") return send({ jsonrpc: "2.0", id: body.id, result: state.limit });
        if (data === "0x3ec045a6") return send({ jsonrpc: "2.0", id: body.id, result: state.auditor });
      }
      send({ jsonrpc: "2.0", id: body.id, error: { message: `unexpected ${body.method}` } });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

function validRpc(overrides = {}) {
  return {
    chainId: "0x61",
    code: "0x60806040",
    limit: LIMIT_HEX,
    auditor: AUDITOR_WORD,
    ...overrides,
  };
}

function runCli(args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

after(() => {
  assert.deepEqual(realHashes(), REAL_BEFORE, "real tracked files must stay unchanged");
});

test("rejects a bad address before any write", async () => {
  const dir = copyRepo();
  const before = fileMap(dir);
  await assert.rejects(() => goLive({ token: "0x1234", page: PAGE, cwd: dir, run: recordingRunner([]), skipCheck: true }), GoLiveError);
  await assert.rejects(
    () => goLive({ token: TOKEN.toLowerCase(), page: PAGE, cwd: dir, run: recordingRunner([]), skipCheck: true }),
    /EIP-55/,
  );
  const cli = await runCli(["not-an-address", PAGE], dir);
  assert.notEqual(cli.status, 0);
  sameBytes(before, fileMap(dir));
});

test("rejects a bad URL before any write", async () => {
  const dir = copyRepo();
  const before = fileMap(dir);
  await assert.rejects(() => goLive({ token: TOKEN, page: "http://cordon.example/", cwd: dir, run: recordingRunner([]), skipCheck: true }), /https/);
  await assert.rejects(() => goLive({ token: TOKEN, page: "not a url", cwd: dir, run: recordingRunner([]), skipCheck: true }), /https/);
  const cli = await runCli([TOKEN, "ftp://cordon.example/"], dir);
  assert.notEqual(cli.status, 0);
  sameBytes(before, fileMap(dir));
});

test("rolls back every file if a later step fails", async () => {
  const dir = copyRepo();
  const before = fileMap(dir);
  const calls = [];
  await assert.rejects(
    () => goLive({ token: TOKEN, page: PAGE, cwd: dir, run: recordingRunner(calls, "build:live"), skipCheck: true }),
    /build:live failed/,
  );
  assert.deepEqual(calls, ["build", "build:live"]);
  sameBytes(before, fileMap(dir));
});

test("writes deployment, SEO tags, docs, and stays idempotent", async () => {
  const dir = copyRepo();
  const calls = [];
  await goLive({ token: TOKEN, page: PAGE, cwd: dir, run: recordingRunner(calls), skipCheck: true });
  assert.deepEqual(calls, ["build", "build:live", "check:live"]);

  const deployment = readFileSync(join(dir, "web/src/deployment.ts"), "utf8");
  assert.match(deployment, new RegExp(`token: "${TOKEN}"`));
  assert.equal(deployment.includes("token: null"), false);

  const html = readFileSync(join(dir, "web/index.html"), "utf8");
  assert.match(html, /<link rel="canonical" href="https:\/\/cordon.example\/app\/">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/cordon.example\/app\/">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/cordon.example\/app\/og-image.png">/);
  assert.match(html, /<meta property="og:site_name" content="Cordon">/);
  assert.match(html, new RegExp(`Live on BSC testnet at ${TOKEN}`));
  assert.equal(html.includes("Nothing is deployed"), false);

  const readme = readFileSync(join(dir, "README.md"), "utf8");
  const webReadme = readFileSync(join(dir, "web/README.md"), "utf8");
  const contractsReadme = readFileSync(join(dir, "contracts/README.md"), "utf8");
  assert.equal(readme.includes("not deployed yet"), false);
  assert.match(readme, new RegExp(TOKEN));
  assert.match(readme, new RegExp(`https://testnet.bscscan.com/address/${TOKEN}`));
  if (existsSync(join(dir, "STATUS.md"))) {
    const status = readFileSync(join(dir, "STATUS.md"), "utf8");
    assert.match(status, new RegExp(TOKEN));
    assert.match(status, new RegExp(`https://testnet.bscscan.com/address/${TOKEN}`));
  }
  assert.equal(webReadme.includes("no contract is deployed"), false);
  assert.match(webReadme, new RegExp(TOKEN));
  assert.match(webReadme, /\?stand-in/);
  assert.equal(contractsReadme.includes("Nothing is deployed"), false);
  assert.match(contractsReadme, new RegExp(TOKEN));
  assert.match(contractsReadme, new RegExp(`https://testnet.bscscan.com/address/${TOKEN}`));

  const afterFirst = fileMap(dir);
  const secondCalls = [];
  await goLive({ token: TOKEN, page: PAGE, cwd: dir, run: recordingRunner(secondCalls), skipCheck: true });
  sameBytes(afterFirst, fileMap(dir));
});

test("succeeds when STATUS.md is absent and still updates the other files", async () => {
  const dir = copyRepo();
  rmSync(join(dir, "STATUS.md"), { force: true });
  const calls = [];
  await goLive({ token: TOKEN, page: PAGE, cwd: dir, run: recordingRunner(calls), skipCheck: true });
  assert.deepEqual(calls, ["build", "build:live", "check:live"]);
  assert.equal(existsSync(join(dir, "STATUS.md")), false);

  const deployment = readFileSync(join(dir, "web/src/deployment.ts"), "utf8");
  assert.match(deployment, new RegExp(`token: "${TOKEN}"`));
  assert.equal(deployment.includes("token: null"), false);

  const html = readFileSync(join(dir, "web/index.html"), "utf8");
  assert.match(html, /<link rel="canonical" href="https:\/\/cordon.example\/app\/">/);
  assert.match(html, new RegExp(`Live on BSC testnet at ${TOKEN}`));

  const readme = readFileSync(join(dir, "README.md"), "utf8");
  const webReadme = readFileSync(join(dir, "web/README.md"), "utf8");
  const contractsReadme = readFileSync(join(dir, "contracts/README.md"), "utf8");
  assert.equal(readme.includes("not deployed yet"), false);
  assert.match(readme, new RegExp(TOKEN));
  assert.equal(webReadme.includes("no contract is deployed"), false);
  assert.match(webReadme, new RegExp(TOKEN));
  assert.equal(contractsReadme.includes("Nothing is deployed"), false);
  assert.match(contractsReadme, new RegExp(TOKEN));

  const afterFirst = fileMap(dir);
  await goLive({ token: TOKEN, page: PAGE, cwd: dir, run: recordingRunner([]), skipCheck: true });
  sameBytes(afterFirst, fileMap(dir));
  assert.equal(existsSync(join(dir, "STATUS.md")), false);
});

test("--check passes on a valid fake RPC and fails on each bad field", async () => {
  const dir = copyRepo();
  await withRpc(validRpc(), async (rpcUrl) => {
    const result = await checkLive({ token: TOKEN, cwd: dir, rpcUrl });
    assert.equal(result.chainId, 97);
    assert.equal(result.auditor, AUDITOR);
    assert.equal(result.dailyLimit, 10_000_000_000n);
  });

  await withRpc(validRpc({ chainId: "0x1" }), async (rpcUrl) => {
    await assert.rejects(() => checkLive({ token: TOKEN, cwd: dir, rpcUrl }), /Chain id is 1/);
  });
  await withRpc(validRpc({ code: "0x" }), async (rpcUrl) => {
    await assert.rejects(() => checkLive({ token: TOKEN, cwd: dir, rpcUrl }), /No bytecode/);
  });
  await withRpc(validRpc({ limit: padWord("0x1") }), async (rpcUrl) => {
    await assert.rejects(() => checkLive({ token: TOKEN, cwd: dir, rpcUrl }), /dailyLimit/);
  });
  await withRpc(validRpc({ auditor: padWord("0x0000000000000000000000000000000000000001") }), async (rpcUrl) => {
    await assert.rejects(() => checkLive({ token: TOKEN, cwd: dir, rpcUrl }), /auditor/);
  });
});

test("goLive runs --check first and writes nothing when the fake RPC fails", async () => {
  const dir = copyRepo();
  const before = fileMap(dir);
  await withRpc(validRpc({ chainId: "0x1" }), async (rpcUrl) => {
    await assert.rejects(
      () => goLive({ token: TOKEN, page: PAGE, cwd: dir, run: recordingRunner([]), rpcUrl }),
      /Chain id is 1/,
    );
  });
  sameBytes(before, fileMap(dir));
  await withRpc(validRpc(), async (rpcUrl) => {
    const calls = [];
    await goLive({ token: TOKEN, page: PAGE, cwd: dir, run: recordingRunner(calls), rpcUrl });
    assert.deepEqual(calls, ["build", "build:live", "check:live"]);
    assert.match(readFileSync(join(dir, "web/src/deployment.ts"), "utf8"), new RegExp(TOKEN));
  });
});

test("--skip-check writes without talking to RPC", async () => {
  const dir = copyRepo();
  const calls = [];
  await goLive({ token: TOKEN, page: PAGE, cwd: dir, run: recordingRunner(calls), skipCheck: true });
  assert.deepEqual(calls, ["build", "build:live", "check:live"]);
  const cli = await runCli(["--skip-check", TOKEN, PAGE], dir);
  assert.equal(cli.status, 0, cli.stderr);
});

test("--check CLI uses the fake RPC and never asks for a key", async () => {
  const dir = copyRepo();
  await withRpc(validRpc(), async (rpcUrl) => {
    const cli = await runCli(["--check", "--rpc", rpcUrl, TOKEN], dir);
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /check ok/);
    assert.equal(/private key|keystore|password/i.test(cli.stdout + cli.stderr), false);
  });
  await withRpc(validRpc({ chainId: "0x38" }), async (rpcUrl) => {
    const cli = await runCli(["--check", "--rpc", rpcUrl, TOKEN], dir);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stderr, /Chain id/);
  });
});

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (existsSync(mac)) return mac;
  return "google-chrome";
}

async function waitFor(check, what) {
  for (let i = 0; i < 80; i++) {
    try {
      const value = await check();
      if (value) return value;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

test("after a real build, ?stand-in still opens the rehearsal page", async () => {
  const dir = copyRepo();
  await goLive({ token: TOKEN, page: PAGE, cwd: dir, skipCheck: true });
  const deploymentJs = readFileSync(join(dir, "web/deployment.js"), "utf8");
  assert.match(deploymentJs, new RegExp(TOKEN));
  const afterFirst = { ...fileMap(dir), "web/deployment.js": readFileSync(join(dir, "web/deployment.js")) };
  await goLive({ token: TOKEN, page: PAGE, cwd: dir, skipCheck: true });
  sameBytes(afterFirst, { ...fileMap(dir), "web/deployment.js": readFileSync(join(dir, "web/deployment.js")) });

  const { createChainAdapter } = await import(pathToFileURL(join(dir, "web/chain.js")).href);
  globalThis.window = { ethereum: undefined };
  assert.equal((await createChainAdapter("?stand-in")).mode, "stand-in");

  const port = 18000 + Math.floor(Math.random() * 1000);
  const debugPort = 19000 + Math.floor(Math.random() * 1000);
  const url = `http://127.0.0.1:${port}/?stand-in`;
  const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "--directory", join(dir, "web")], {
    stdio: "ignore",
  });
  const profile = mkdtempSync(join(tmpdir(), "chrome-golive-"));
  const chrome = spawn(
    findChrome(),
    ["--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "about:blank"],
    { stdio: "ignore" },
  );
  try {
    await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/`)).ok, "the temp page server");
    const version = await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json(), "Chrome");
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve) => ws.addEventListener("open", resolve));
    let nextId = 0;
    const pending = new Map();
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    });
    const send = (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, (msg) => (msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)));
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      });
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sessionId);
    await send("Runtime.enable", {}, sessionId);
    await send("Page.navigate", { url }, sessionId);
    const badge = await waitFor(async () => {
      const result = await send(
        "Runtime.evaluate",
        { expression: "document.getElementById('mode-badge')?.textContent ?? ''", returnByValue: true },
        sessionId,
      );
      return result.result.value === "Local stand-in" ? result.result.value : "";
    }, "the stand-in badge");
    assert.equal(badge, "Local stand-in");
    const limit = await send(
      "Runtime.evaluate",
      { expression: "document.getElementById('limit-chain').textContent", returnByValue: true },
      sessionId,
    );
    assert.match(limit.result.value, /Nothing is deployed|Mock token only/);
    ws.close();
  } finally {
    chrome.kill();
    server.kill();
  }
});

test("source stays free of fixed Linux paths", () => {
  const script = readFileSync(SCRIPT, "utf8");
  const tests = readFileSync(fileURLToPath(import.meta.url), "utf8");
  assert.equal(script.includes("/home/"), false);
  assert.equal(script.includes("/usr/local"), false);
  assert.match(script, /tmpdir|join\(/);
  assert.match(tests, /tmpdir\(\)/);
  assert.match(tests, /process\.env\.CHROME/);
  assert.match(tests, /Applications\/Google Chrome\.app/);
});
