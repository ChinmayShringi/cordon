#!/usr/bin/env node
// Wire a deployed Cordon token into the page, or check that token on BSC testnet.
// Usage:
//   node scripts/go-live.mjs <token address> <page address>
//   node scripts/go-live.mjs --check <token address>
//   node scripts/go-live.mjs --skip-check <token address> <page address>
// Reads only during --check. Never asks for a key and never sends a transaction.
// --skip-check is for tests. A normal run checks the token first and writes nothing if that check fails.
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_RPC = "https://bsc-testnet.bnbchain.org";
const CHAIN_ID = 97;
const DAILY_LIMIT = 10_000_000_000n; // 10,000 tmUSD with 6 decimals
const SOURCE_FILES = [
  "web/src/deployment.ts",
  "web/index.html",
  "README.md",
  "STATUS.md",
  "web/README.md",
  "contracts/README.md",
];
const OPTIONAL_SOURCE_FILES = new Set(["STATUS.md"]);
const BUILD_SCRIPTS = ["build", "build:live", "check:live"];

export class GoLiveError extends Error {
  constructor(message) {
    super(message);
    this.name = "GoLiveError";
  }
}

export function repoRootFromCwd(cwd = process.cwd()) {
  if (existsSync(join(cwd, "web/src/deployment.ts"))) return resolve(cwd);
  return SCRIPT_ROOT;
}

async function loadViem() {
  const viem = await import(pathToFileURL(join(SCRIPT_ROOT, "contracts/node_modules/viem/_esm/index.js")).href);
  const accounts = await import(pathToFileURL(join(SCRIPT_ROOT, "contracts/node_modules/viem/_esm/accounts/index.js")).href);
  return { ...viem, privateKeyToAccount: accounts.privateKeyToAccount };
}

export function parseChecksumAddress(value, viem) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new GoLiveError("Token address must be a 20-byte EVM address.");
  }
  let checksum;
  try {
    checksum = viem.getAddress(value);
  } catch {
    throw new GoLiveError("Token address must be a 20-byte EVM address.");
  }
  if (checksum !== value) {
    throw new GoLiveError("Token address must use EIP-55 checksum casing.");
  }
  return checksum;
}

export function parsePageAddress(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new GoLiveError("Page address must be a valid https:// URL.");
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new GoLiveError("Page address must be a valid https:// URL.");
  }
  if (url.protocol !== "https:") {
    throw new GoLiveError("Page address must be a valid https:// URL.");
  }
  return url;
}

export function pageHref(url) {
  return url.href;
}

export function ogImageHref(url) {
  const base = new URL(url.href);
  if (!base.pathname.endsWith("/")) {
    const last = base.pathname.split("/").pop() ?? "";
    if (/\.[A-Za-z0-9]+$/.test(last)) base.pathname = base.pathname.replace(/\/[^/]+$/, "/");
    else base.pathname += "/";
  }
  return new URL("og-image.png", base).href;
}

export function bscScanAddress(token) {
  return `https://testnet.bscscan.com/address/${token}`;
}

export function liveLimitLine(token) {
  return `Mock token only, testnet only. Live on BSC testnet at ${token}.`;
}

function replaceOnce(source, pattern, replacement, label) {
  if (!pattern.test(source)) throw new GoLiveError(`Could not update ${label}.`);
  pattern.lastIndex = 0;
  return source.replace(pattern, replacement);
}

export function transformDeployment(source, token) {
  return replaceOnce(source, /token:\s*(?:null|"0x[0-9a-fA-F]{40}")/, `token: "${token}"`, "web/src/deployment.ts");
}

function upsertHeadTag(html, exists, tag, insertAfter) {
  if (exists.test(html)) {
    exists.lastIndex = 0;
    return html.replace(exists, tag);
  }
  if (!insertAfter.test(html)) throw new GoLiveError("Could not update web/index.html.");
  insertAfter.lastIndex = 0;
  return html.replace(insertAfter, (match) => `${match}\n  ${tag}`);
}

export function transformIndexHtml(source, token, pageUrl) {
  const page = pageHref(pageUrl);
  const image = ogImageHref(pageUrl);
  let html = source;
  html = upsertHeadTag(
    html,
    /<link rel="canonical" href="[^"]*">/,
    `<link rel="canonical" href="${page}">`,
    /<meta name="description" content="[^"]*">/,
  );
  html = replaceOnce(
    html,
    /<meta property="og:site_name" content="[^"]*">/,
    `<meta property="og:site_name" content="Cordon">`,
    "og:site_name",
  );
  html = upsertHeadTag(
    html,
    /<meta property="og:url" content="[^"]*">/,
    `<meta property="og:url" content="${page}">`,
    /<meta property="og:description" content="[^"]*">/,
  );
  html = upsertHeadTag(
    html,
    /<meta property="og:image" content="[^"]*">/,
    `<meta property="og:image" content="${image}">`,
    /<meta property="og:url" content="[^"]*">/,
  );
  html = replaceOnce(
    html,
    /<li id="limit-chain">[\s\S]*?<\/li>/,
    `<li id="limit-chain">${liveLimitLine(token)}</li>`,
    "web/index.html line 189",
  );
  return html;
}

export function transformReadme(source, token) {
  const line = `**Status:** deployed on BSC testnet at \`${token}\` ([BscScan](${bscScanAddress(token)})).`;
  if (/^\*\*Status:\*\*.*$/m.test(source)) return source.replace(/^\*\*Status:\*\*.*$/m, line);
  throw new GoLiveError("Could not update README.md.");
}

export function transformStatus(source, token) {
  const row = `| BSC testnet | Deployed at \`${token}\` ([BscScan](${bscScanAddress(token)})) |`;
  if (/^\| BSC testnet \|.*\|$/m.test(source)) return source.replace(/^\| BSC testnet \|.*\|$/m, row);
  throw new GoLiveError("Could not update STATUS.md.");
}

export function transformWebReadme(source, token) {
  const deployed =
    `It reaches the chain only through a chain adapter. The token is deployed at \`${token}\` on BSC testnet ` +
    `([BscScan](${bscScanAddress(token)})). \`?stand-in\` still opens the local stand-in. ` +
    `A live adapter shows "Live on BSC testnet (chain 97)".`;
  const original =
    /It reaches the chain only through a chain adapter\. Today that is\s+the \*\*local stand-in\*\* over a mock contract client: no contract is deployed and nothing is sent to any\s+chain\. Every value on the page is mock data, and the page says so with the "Local stand-in",\s+"TESTNET ONLY" and "MOCK TOKEN tmUSD" labels\. A live adapter shows "Live on BSC testnet \(chain 97\)"\./;
  const previous =
    /It reaches the chain only through a chain adapter\. The token is deployed at `0x[0-9a-fA-F]{40}` on BSC testnet \(\[BscScan\]\(https:\/\/testnet\.bscscan\.com\/address\/0x[0-9a-fA-F]{40}\)\)\. `\?stand-in` still opens the local stand-in\. A live adapter shows "Live on BSC testnet \(chain 97\)"\./;
  if (original.test(source)) return source.replace(original, deployed);
  if (previous.test(source)) return source.replace(previous, deployed);
  throw new GoLiveError("Could not update web/README.md.");
}

export function transformContractsReadme(source, token) {
  const line = `- Deployed on BSC testnet at \`${token}\` ([BscScan](${bscScanAddress(token)})).`;
  if (/^- Nothing is deployed\. A BSC testnet deployment needs the user's wallet\.$/m.test(source)) {
    return source.replace(/^- Nothing is deployed\. A BSC testnet deployment needs the user's wallet\.$/m, line);
  }
  if (/^- Deployed on BSC testnet at `0x[0-9a-fA-F]{40}` \(\[BscScan\]\(https:\/\/testnet\.bscscan\.com\/address\/0x[0-9a-fA-F]{40}\)\)\.$/m.test(source)) {
    return source.replace(
      /^- Deployed on BSC testnet at `0x[0-9a-fA-F]{40}` \(\[BscScan\]\(https:\/\/testnet\.bscscan\.com\/address\/0x[0-9a-fA-F]{40}\)\)\.$/m,
      line,
    );
  }
  throw new GoLiveError("Could not update contracts/README.md.");
}

export function plannedWrites(root, token, pageUrl) {
  const read = (rel) => readFileSync(join(root, rel), "utf8");
  const writes = {
    "web/src/deployment.ts": transformDeployment(read("web/src/deployment.ts"), token),
    "web/index.html": transformIndexHtml(read("web/index.html"), token, pageUrl),
    "README.md": transformReadme(read("README.md"), token),
    "web/README.md": transformWebReadme(read("web/README.md"), token),
    "contracts/README.md": transformContractsReadme(read("contracts/README.md"), token),
  };
  if (existsSync(join(root, "STATUS.md"))) {
    writes["STATUS.md"] = transformStatus(read("STATUS.md"), token);
  }
  return writes;
}

function walkFiles(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walkFiles(path, acc);
    else acc.push(path);
  }
  return acc;
}

function snapshotTree(root) {
  const files = new Map();
  const extras = [];
  for (const rel of SOURCE_FILES) {
    const path = join(root, rel);
    if (!existsSync(path) && OPTIONAL_SOURCE_FILES.has(rel)) continue;
    files.set(rel, readFileSync(path));
  }
  const web = join(root, "web");
  for (const name of readdirSync(web)) {
    if (name.endsWith(".js")) files.set(`web/${name}`, readFileSync(join(web, name)));
  }
  const live = join(web, "live");
  if (existsSync(live)) {
    for (const path of walkFiles(live)) {
      const rel = path.slice(root.length + 1);
      files.set(rel, readFileSync(path));
    }
  } else {
    extras.push("web/live");
  }
  return { files, extras };
}

function restoreTree(root, snap) {
  rmSync(join(root, "web/live"), { recursive: true, force: true });
  for (const rel of snap.extras) rmSync(join(root, rel), { recursive: true, force: true });
  for (const [rel, bytes] of snap.files) {
    const dest = join(root, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
}

function atomicWrite(root, writes) {
  const staged = [];
  try {
    for (const [rel, content] of Object.entries(writes)) {
      const dest = join(root, rel);
      const tmp = `${dest}.golive-tmp`;
      writeFileSync(tmp, content);
      staged.push([tmp, dest]);
    }
    for (const [tmp, dest] of staged) renameSync(tmp, dest);
  } catch (error) {
    for (const [tmp] of staged) rmSync(tmp, { force: true });
    throw error;
  }
}

export function defaultRun(script, { cwd }) {
  return new Promise((resolve, reject) => {
    const child = spawn("npm", ["run", script], {
      cwd: join(cwd, "web"),
      stdio: "inherit",
      env: process.env,
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new GoLiveError(`npm run ${script} failed with exit ${code}`));
    });
  });
}

export async function goLive({ token, page, cwd, run = defaultRun, viem, skipCheck = false, rpcUrl, fetch: fetchImpl } = {}) {
  const loaded = viem ?? (await loadViem());
  const checksum = parseChecksumAddress(token, loaded);
  const pageUrl = parsePageAddress(page);
  const root = resolve(cwd ?? repoRootFromCwd());
  for (const rel of SOURCE_FILES) {
    if (OPTIONAL_SOURCE_FILES.has(rel)) continue;
    if (!existsSync(join(root, rel))) throw new GoLiveError(`Missing ${rel} under ${root}.`);
  }
  if (!skipCheck) await checkLive({ token: checksum, cwd: root, rpcUrl, fetch: fetchImpl, viem: loaded });
  const writes = plannedWrites(root, checksum, pageUrl);
  const snap = snapshotTree(root);
  try {
    atomicWrite(root, writes);
    for (const script of BUILD_SCRIPTS) await run(script, { cwd: root });
  } catch (error) {
    restoreTree(root, snap);
    throw error;
  }
  return { token: checksum, page: pageHref(pageUrl) };
}

async function rpc(rpcUrl, method, params, fetchImpl) {
  const response = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new GoLiveError(`RPC ${method} failed with HTTP ${response.status}.`);
  const body = await response.json();
  if (body.error) throw new GoLiveError(`RPC ${method} failed: ${body.error.message ?? "error"}.`);
  return body.result;
}

function decodeUint(hex) {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]*$/.test(hex)) {
    throw new GoLiveError("RPC returned a value that is not hex.");
  }
  return BigInt(hex);
}

function decodeAddress(hex) {
  if (typeof hex !== "string" || hex.length < 66) throw new GoLiveError("RPC returned a short address word.");
  return `0x${hex.slice(-40)}`;
}

export async function demoAuditorAddress(root, viem) {
  const source = readFileSync(join(root, "web/src/live/auditor.ts"), "utf8");
  const match = /DEMO_AUDITOR_PHRASE = "([^"]+)"/.exec(source);
  if (!match) throw new GoLiveError("Could not read the demo auditor phrase from web/src/live/auditor.ts.");
  return viem.privateKeyToAccount(viem.keccak256(viem.toBytes(match[1]))).address;
}

export async function checkLive({ token, cwd, rpcUrl, fetch: fetchImpl = fetch, viem } = {}) {
  const loaded = viem ?? (await loadViem());
  const checksum = parseChecksumAddress(token, loaded);
  const root = resolve(cwd ?? repoRootFromCwd());
  const url = rpcUrl || process.env.BSC_RPC_URL || process.env.BSC_RPC || DEFAULT_RPC;
  const auditor = await demoAuditorAddress(root, loaded);

  const chainHex = await rpc(url, "eth_chainId", [], fetchImpl);
  const chainId = Number(decodeUint(chainHex));
  if (chainId !== CHAIN_ID) {
    throw new GoLiveError(`Chain id is ${chainId}, expected ${CHAIN_ID} (BSC testnet).`);
  }

  const code = await rpc(url, "eth_getCode", [checksum, "latest"], fetchImpl);
  if (typeof code !== "string" || code === "0x" || code === "0x0" || /^0x0+$/.test(code)) {
    throw new GoLiveError(`No bytecode at ${checksum}.`);
  }

  const limitHex = await rpc(url, "eth_call", [{ to: checksum, data: "0x67eeba0c" }, "latest"], fetchImpl);
  const limit = decodeUint(limitHex);
  if (limit !== DAILY_LIMIT) {
    throw new GoLiveError(`dailyLimit is ${limit}, expected ${DAILY_LIMIT} (10,000 tmUSD with 6 decimals).`);
  }

  const auditorHex = await rpc(url, "eth_call", [{ to: checksum, data: "0x3ec045a6" }, "latest"], fetchImpl);
  const onChain = loaded.getAddress(decodeAddress(auditorHex));
  if (onChain !== auditor) {
    throw new GoLiveError(`auditor is ${onChain}, expected the public demo auditor ${auditor}.`);
  }

  return { chainId, token: checksum, dailyLimit: limit, auditor: onChain, rpcUrl: url };
}

export function parseArgv(argv) {
  const args = argv.slice(2);
  const check = args.includes("--check");
  const skipCheck = args.includes("--skip-check");
  let rpcUrl;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--check" || arg === "--skip-check") continue;
    if (arg === "--rpc") {
      rpcUrl = args[++i];
      continue;
    }
    if (arg.startsWith("--rpc=")) {
      rpcUrl = arg.slice("--rpc=".length);
      continue;
    }
    if (arg.startsWith("-")) throw new GoLiveError(`Unknown flag ${arg}.`);
    positional.push(arg);
  }
  return { check, skipCheck, rpcUrl, positional };
}

export async function main(argv = process.argv, options = {}) {
  const { check, skipCheck, rpcUrl, positional } = parseArgv(argv);
  const cwd = options.cwd ?? repoRootFromCwd();
  if (check) {
    if (positional.length < 1) throw new GoLiveError("Usage: node scripts/go-live.mjs --check <token address>");
    const result = await checkLive({ token: positional[0], cwd, rpcUrl: rpcUrl ?? options.rpcUrl, fetch: options.fetch });
    console.log(`check ok: chain ${result.chainId}, token ${result.token}, dailyLimit ${result.dailyLimit}, auditor ${result.auditor}`);
    return result;
  }
  if (positional.length < 2) throw new GoLiveError("Usage: node scripts/go-live.mjs <token address> <page address>");
  const result = await goLive({
    token: positional[0],
    page: positional[1],
    cwd,
    run: options.run,
    skipCheck: skipCheck || options.skipCheck,
    rpcUrl: rpcUrl ?? options.rpcUrl,
    fetch: options.fetch,
  });
  console.log(`wired ${result.token} for ${result.page}`);
  return result;
}

const invokedDirectly = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
