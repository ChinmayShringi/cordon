import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const videoDir = dirname(fileURLToPath(import.meta.url));

export const STAMP_TEXT = "REHEARSAL";

export const STAMP_STYLE = {
  top: "16px",
  right: "16px",
  background: "#09090B",
  color: "#FFFFFF",
  fontSize: "14px",
  fontWeight: "700",
  letterSpacing: "0.08em",
  padding: "6px 12px",
  borderRadius: "4px",
};

export function parseMode(value) {
  const mode = value ?? "rehearsal";
  if (mode !== "rehearsal" && mode !== "real") {
    throw new Error(`mode must be rehearsal or real, got ${mode}`);
  }
  return mode;
}

export function isRehearsal(mode) {
  return mode !== "real";
}

export function rehearsalFileName(name, mode) {
  if (!isRehearsal(mode)) return name.replace(/^rehearsal-/, "");
  return name.startsWith("rehearsal-") ? name : `rehearsal-${name}`;
}

export function assertExportAllowed({ mode, outPath, asReal = false }) {
  if (isRehearsal(mode)) {
    if (asReal) {
      throw new Error("refusing to export a rehearsal clip as real");
    }
    const base = String(outPath).split(/[/\\]/).pop() ?? "";
    if (!/rehearsal/i.test(base) && !/rehearsal/i.test(String(outPath))) {
      throw new Error("rehearsal output filename must include rehearsal");
    }
  }
}

export function assertShot5Url(url) {
  if (url == null || url === "") {
    throw new Error("shot 5 needs a BscScan testnet transaction URL");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("shot 5 URL is not a valid URL");
  }
  const href = parsed.href.toLowerCase();
  if (href.includes("faucet")) {
    throw new Error("shot 5 must never open the faucet");
  }
  if (parsed.hostname !== "testnet.bscscan.com") {
    throw new Error("shot 5 must be a BscScan testnet URL");
  }
  if (!/^\/tx\/0x[0-9a-f]{64}$/i.test(parsed.pathname)) {
    throw new Error("shot 5 must be one payment transaction, not a faucet or address page");
  }
  return parsed.href;
}

export function pageUrlForShot1(baseUrl, mode) {
  const url = new URL(baseUrl);
  if (isRehearsal(mode)) url.searchParams.set("stand-in", "");
  else url.searchParams.delete("stand-in");
  return url.href;
}

export function assertRealClipInputs({ mode, clips = false, shot3, shot4, shot5, shot5Url }) {
  if (mode !== "real") return;
  if (!shot5Url) throw new Error("real mode needs --shot-5-url");
  assertShot5Url(shot5Url);
  if (clips) {
    const missing = [
      ["--shot-3", shot3],
      ["--shot-4", shot4],
      ["--shot-5", shot5],
    ].filter(([, path]) => !path);
    if (missing.length) {
      throw new Error(`real mode needs wallet recordings: ${missing.map(([flag]) => flag).join(", ")}`);
    }
  }
}

export function assertRealBaseUrlShape(baseUrl) {
  const url = new URL(baseUrl);
  if (url.searchParams.has("stand-in")) {
    throw new Error("real mode refuses a stand-in URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("real mode needs an http or https base URL");
  }
  return url.href;
}

export function stampCss() {
  return `
#rehearsal-stamp {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 2147483647;
  background: #09090B;
  color: #FFFFFF;
  font-family: "JetBrains Mono", ui-monospace, monospace;
  font-weight: 700;
  font-size: 14px;
  letter-spacing: 0.08em;
  padding: 6px 12px;
  border-radius: 4px;
  line-height: 1;
  pointer-events: none;
}`.trim();
}

export function fontFaceCss() {
  const bold = readFileSync(join(videoDir, "fonts", "JetBrainsMono-Bold.woff2")).toString("base64");
  const medium = readFileSync(join(videoDir, "fonts", "JetBrainsMono-Medium.woff2")).toString("base64");
  const regular = readFileSync(join(videoDir, "fonts", "JetBrainsMono-Regular.woff2")).toString("base64");
  return `
@font-face {
  font-family: "JetBrains Mono";
  src: url("data:font/woff2;base64,${regular}") format("woff2");
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: "JetBrains Mono";
  src: url("data:font/woff2;base64,${medium}") format("woff2");
  font-weight: 500;
  font-style: normal;
}
@font-face {
  font-family: "JetBrains Mono";
  src: url("data:font/woff2;base64,${bold}") format("woff2");
  font-weight: 700;
  font-style: normal;
}`.trim();
}

export function stampInjectScript({ stamp }) {
  const css = `${fontFaceCss()}\n${stamp ? stampCss() : ""}`;
  return `(() => {
    const style = document.getElementById("rehearsal-stamp-style") || document.createElement("style");
    style.id = "rehearsal-stamp-style";
    style.textContent = ${JSON.stringify(css)};
    document.documentElement.appendChild(style);
    const existing = document.getElementById("rehearsal-stamp");
    if (${stamp ? "true" : "false"}) {
      const el = existing || document.createElement("div");
      el.id = "rehearsal-stamp";
      el.textContent = "REHEARSAL";
      document.documentElement.appendChild(el);
    } else if (existing) {
      existing.remove();
    }
    return Boolean(document.getElementById("rehearsal-stamp"));
  })()`;
}
