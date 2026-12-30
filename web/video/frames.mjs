import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fontFaceCss, stampCss, STAMP_TEXT } from "./honesty.mjs";

const videoDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(videoDir, "..", "..");

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function shell({ title, body, stamp, extraCss = "" }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <style>
    ${fontFaceCss()}
    ${stamp ? stampCss() : ""}
    html, body { margin: 0; width: 1280px; height: 720px; overflow: hidden; }
    ${extraCss}
  </style>
</head>
<body>
  ${stamp ? `<div id="rehearsal-stamp">${STAMP_TEXT}</div>` : ""}
  ${body}
</body>
</html>`;
}

export function dedent(text) {
  const lines = String(text).split("\n");
  const widths = lines.filter((line) => line.trim()).map((line) => line.match(/^ */)[0].length);
  const cut = widths.length ? Math.min(...widths) : 0;
  return lines.map((line) => line.slice(cut)).join("\n");
}

export function extractUpdateAndRecord(source = readFileSync(join(repoRoot, "contracts", "src", "ThresholdToken.sol"), "utf8")) {
  const start = source.indexOf("    function _update(");
  const record = source.indexOf("    function _record(");
  if (start < 0 || record < 0) throw new Error("could not find _update and _record in ThresholdToken.sol");
  const end = source.indexOf("\n}", record);
  const block = source.slice(start, end).replace(/\n$/, "");
  const updateEnd = block.indexOf("    function _record(");
  return {
    update: dedent(block.slice(0, updateEnd).replace(/\n$/, "")),
    record: dedent(block.slice(updateEnd)),
    all: dedent(block),
  };
}

export const VOICE_LINES = {
  update: ["if (from != address(0)", "_record(from, to, transferred)"],
  record: ["FHESafeMath.saturatingAdd", "FHE.gt(total, dailyLimit)", "FHE.select(overLimit, total"],
  recordEnd: ["FHE.allow(view_, auditor);"],
};

export function extractReadmeLimits(markdown = readFileSync(join(repoRoot, "README.md"), "utf8")) {
  const marker = "## What it does not do";
  const start = markdown.indexOf(marker);
  if (start < 0) throw new Error("README.md has no limits section");
  const rest = markdown.slice(start + marker.length);
  const next = rest.search(/\n## /);
  const body = (next < 0 ? rest : rest.slice(0, next)).trim();
  const items = [];
  for (const line of body.split("\n")) {
    if (line.startsWith("- ")) items.push(line.slice(2).trim());
    else if (line.trim() && items.length) items[items.length - 1] += " " + line.trim();
  }
  if (items.length === 0) throw new Error("README.md limits section is empty");
  return { heading: "What it does not do", items };
}

function codeLinesHtml(text, marks) {
  return text
    .split("\n")
    .map((line) => {
      const indent = (line.match(/^ */) || [""])[0].length;
      const marked = marks.some((needle) => line.includes(needle));
      const text = line.slice(indent);
      return `<div class="line${marked ? " marked" : ""}" style="--indent: ${indent}ch">${escapeHtml(text) || " "}</div>`;
    })
    .join("");
}

export function codeFrameHtml({ stamp, focus = "update" } = {}) {
  const code = extractUpdateAndRecord();
  const recordLines = code.record.split("\n");
  const splitAt = Math.ceil(recordLines.length / 2);
  let shown = code.update;
  let heading = "_update";
  let marks = VOICE_LINES.update;
  let size = 28;
  if (focus === "record" || focus === "record-a") {
    shown = recordLines.slice(0, splitAt).join("\n");
    heading = "_record";
    marks = VOICE_LINES.record;
    size = 26;
  } else if (focus === "record-b") {
    shown = recordLines.slice(splitAt).join("\n");
    heading = "_record";
    marks = [...VOICE_LINES.record, ...VOICE_LINES.recordEnd];
    size = 26;
  } else if (focus === "both") {
    shown = code.all;
    heading = "_update and _record";
    marks = [...VOICE_LINES.update, ...VOICE_LINES.record];
    size = 20;
  }
  return shell({
    title: "Shot 6 code",
    stamp,
    extraCss: `
      body { background: #FFFFFF; color: #09090B; }
      main { padding: 28px 36px 24px; }
      h1 { margin: 0 0 18px; font: 700 36px/1.2 "JetBrains Mono", monospace; color: #09090B; font-variant-ligatures: none; font-feature-settings: "liga" 0, "calt" 0; }
      .code { font: 400 ${size}px/1.3 "JetBrains Mono", monospace; color: #3F3F46; font-variant-ligatures: none; font-feature-settings: "liga" 0, "calt" 0; }
      .line { color: #3F3F46; white-space: pre-wrap; padding-left: calc(var(--indent) + 4ch); text-indent: -4ch; overflow-wrap: break-word; }
      .line.marked { color: #09090B; border-left: 3px solid #09090B; background: #FEF3C7; }
    `,
    body: `<main><h1>${escapeHtml(heading)}</h1><div class="code">${codeLinesHtml(shown, marks)}</div></main>`,
  });
}

export function testsFrameHtml({ stamp, output, command }) {
  const text = output && output.trim() ? output : "Tests have not produced output yet.";
  return shell({
    title: "Shot 7 tests",
    stamp,
    extraCss: `
      body { background: #FAFAFA; color: #09090B; }
      main { padding: 36px 48px 32px; }
      h1 { margin: 0 0 8px; font: 700 28px/1.2 "JetBrains Mono", monospace; }
      p { margin: 0 0 16px; font: 400 20px/1.4 "JetBrains Mono", monospace; color: #09090B; }
      pre { margin: 0; font: 400 20px/1.35 "JetBrains Mono", monospace; color: #09090B; white-space: pre-wrap; }
    `,
    body: `<main><h1>Tests running</h1><p>${escapeHtml(command)}</p><pre id="test-output">${escapeHtml(text)}</pre></main>`,
  });
}

export function limitsFrameHtml({ stamp } = {}) {
  const limits = extractReadmeLimits();
  const items = limits.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  return shell({
    title: "Shot 8 limits",
    stamp,
    extraCss: `
      body { background: #FFFFFF; color: #09090B; }
      main { padding: 40px 56px; }
      h1 { margin: 0 0 20px; font: 700 32px/1.2 Inter, "JetBrains Mono", sans-serif; }
      ul { margin: 0; padding-left: 28px; }
      li { margin: 0 0 12px; font: 400 24px/1.35 Inter, sans-serif; color: #09090B; }
    `,
    body: `<main><h1>${escapeHtml(limits.heading)}</h1><ul>${items}</ul></main>`,
  });
}

export function waitCutFrameHtml({ stamp, name }) {
  return shell({
    title: "wait cut",
    stamp,
    extraCss: `
      body { background: #FAFAFA; color: #09090B; }
      .slate {
        position: absolute;
        left: 50%;
        top: 50%;
        transform: translate(-50%, -50%);
        border: 1px solid #71717A;
        background: #FAFAFA;
        color: #09090B;
        font: 700 28px/1.35 "JetBrains Mono", monospace;
        padding: 36px 48px;
        text-align: center;
        max-width: 980px;
      }
      .mark { display: block; letter-spacing: 0.08em; margin-bottom: 12px; }
    `,
    body: `<div class="slate"><span class="mark">wait cut</span>${escapeHtml(name)}</div>`,
  });
}

export function rehearsalStampHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <style>
    ${fontFaceCss()}
    html, body { margin: 0; background: transparent; }
    ${stampCss()}
    #rehearsal-stamp { position: static; display: inline-block; }
  </style>
</head>
<body><div id="rehearsal-stamp">${STAMP_TEXT}</div></body>
</html>`;
}

export function waitCutMarkHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <style>
    ${fontFaceCss()}
    html, body { margin: 0; background: transparent; }
    .mark {
      display: inline-block;
      background: #09090B;
      color: #FFFFFF;
      font-family: "JetBrains Mono", monospace;
      font-weight: 500;
      font-size: 14px;
      letter-spacing: 0.02em;
      padding: 6px 10px;
      border-radius: 4px;
      line-height: 1;
    }
  </style>
</head>
<body><div class="mark" id="mark">wait cut</div></body>
</html>`;
}

export function htmlDataUrl(html) {
  return "data:text/html;charset=utf-8," + encodeURIComponent(html);
}
