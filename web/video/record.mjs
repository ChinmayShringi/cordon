#!/usr/bin/env node
// Silent storyboard recorder. Rehearsal until --mode real and a verified live base URL.

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchChrome, pngSize, waitFor } from "./cdp.mjs";
import { findFfmpeg } from "./chrome.mjs";
import { assembleStoryboard, buildTimeline, cutListFromTimeline, FPS } from "./cut.mjs";
import {
  codeFrameHtml,
  extractUpdateAndRecord,
  htmlDataUrl,
  limitsFrameHtml,
  testsFrameHtml,
  waitCutFrameHtml,
} from "./frames.mjs";
import {
  assertExportAllowed,
  assertRealBaseUrlShape,
  assertRealClipInputs,
  isRehearsal,
  pageUrlForShot1,
  parseMode,
  rehearsalFileName,
  stampInjectScript,
} from "./honesty.mjs";
import { FRAME, SHOTS, WAIT_CUT_STILL, shotById } from "./shots.mjs";
import { writeClipSidecar } from "./sidecar.mjs";
import { parseWaitRange } from "./cut.mjs";

const videoDir = dirname(fileURLToPath(import.meta.url));
const webDir = join(videoDir, "..");
const repoRoot = join(webDir, "..");

export function parseRecordArgs(argv) {
  return parseArgs(argv);
}

function parseArgs(argv) {
  const args = {
    baseUrl: null,
    mode: "rehearsal",
    stills: false,
    shots: null,
    outDir: null,
    asReal: false,
    clips: false,
    assemble: false,
    debugPort: 9360,
    shot3: null,
    shot4: null,
    shot5: null,
    shot5Url: null,
    waits: {},
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base-url") args.baseUrl = argv[++i];
    else if (a === "--mode") args.mode = argv[++i];
    else if (a === "--stills") args.stills = true;
    else if (a === "--clips") args.clips = true;
    else if (a === "--assemble") args.assemble = true;
    else if (a === "--shots") args.shots = argv[++i].split(",").map((n) => Number(n.trim()));
    else if (a === "--out") args.outDir = argv[++i];
    else if (a === "--as-real") args.asReal = true;
    else if (a === "--debug-port") args.debugPort = Number(argv[++i]);
    else if (a === "--shot-3") args.shot3 = argv[++i];
    else if (a === "--shot-4") args.shot4 = argv[++i];
    else if (a === "--shot-5") args.shot5 = argv[++i];
    else if (a === "--shot-5-url") args.shot5Url = argv[++i];
    else if (a === "--wait") {
      const [id, range] = argv[++i].split("=");
      const shot = Number(id);
      args.waits[shot] = args.waits[shot] ?? [];
      args.waits[shot].push(parseWaitRange(range));
    }
    else if (a === "--help") args.help = true;
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

function usage() {
  return `Usage: node record.mjs --base-url <address> [--mode rehearsal|real] [--stills] [--clips] [--shots 1,2,6,8]
       real mode also needs --shot-5-url and, with --clips, --shot-3 --shot-4 --shot-5
       --assemble accepts --wait 3=from:to
`;
}

async function urlOk(url) {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureBaseUrl(baseUrl) {
  if (await urlOk(baseUrl)) return { started: null };
  const parsed = new URL(baseUrl);
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (!local) throw new Error(`base URL is not reachable: ${baseUrl}`);
  const port = parsed.port || "80";
  const server = spawn("python3", ["-m", "http.server", String(port), "--directory", webDir], { stdio: "ignore" });
  await waitFor(() => urlOk(baseUrl), `local server at ${baseUrl}`);
  return { started: server };
}

async function applyStamp(session, stamp) {
  await session.evaluate(stampInjectScript({ stamp }));
}

async function preparePageShot(session, { baseUrl, mode, shot, stamp }) {
  const url = pageUrlForShot1(baseUrl, mode);
  await session.navigate(url);
  await waitFor(() => session.evaluate("document.body.dataset.ready === 'yes'"), "the page to render");
  if (shot.id === 1) {
    const count = await session.evaluate("document.getElementById('explorer-count').textContent");
    if (!String(count).startsWith("0 ")) {
      throw new Error(`shot 1 needs a page with nothing sent, got ${count}`);
    }
    await session.evaluate("window.scrollTo(0, 0)");
  }
  if (shot.id === 2) {
    await session.evaluate(`(() => {
      const day = document.querySelector(".daybar");
      day.style.marginTop = "64px";
      const top = day.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, Math.max(0, Math.round(top - 48)));
    })()`);
    await session.evaluate(`(() => {
      if (document.getElementById("clip-pointer")) return;
      const el = document.createElement("div");
      el.id = "clip-pointer";
      el.style.cssText = "position:fixed;width:18px;height:18px;border:2px solid #09090B;border-radius:50%;background:#FEF3C7;z-index:2147483646;pointer-events:none;transition:left 500ms cubic-bezier(0.4, 0, 0.2, 1), top 500ms cubic-bezier(0.4, 0, 0.2, 1);";
      document.documentElement.appendChild(el);
      const col = document.querySelector(".view-public");
      const r = col.getBoundingClientRect();
      el.style.left = Math.round(r.left + r.width / 2) + "px";
      el.style.top = Math.round(r.top + 36) + "px";
    })()`);
  }
  await applyStamp(session, stamp);
}

async function showHtml(session, html, stamp) {
  await session.navigate(htmlDataUrl(html));
  await applyStamp(session, stamp);
}

function startHardhatTests() {
  const command = "cd contracts && npx hardhat test";
  const child = spawn("npx", ["hardhat", "test"], {
    cwd: join(repoRoot, "contracts"),
    env: process.env,
  });
  let output = "";
  const lines = [];
  const onChunk = (chunk) => {
    output += chunk.toString();
    const next = output.split("\n").filter((line) => line.trim() !== "");
    lines.splice(0, lines.length, ...next);
  };
  child.stdout.on("data", onChunk);
  child.stderr.on("data", onChunk);
  const done = new Promise((resolve) => child.on("close", resolve));
  return { command, lines, done, child, get output() { return output; } };
}

async function captureStill(session, filePath) {
  const png = await session.screenshot();
  const size = pngSize(png);
  if (size.width < FRAME.width || size.height < FRAME.height) {
    throw new Error(`still is ${size.width}x${size.height}, need at least 1280x720`);
  }
  writeFileSync(filePath, png);
  return filePath;
}

function encodeClip(ffmpeg, framesDir, outPath, fps) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpeg,
      ["-y", "-framerate", String(fps), "-i", join(framesDir, "frame-%04d.png"), "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", String(fps), outPath],
      { stdio: "ignore" },
    );
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });
}

function encodeStillHold(ffmpeg, pngPath, outPath, durationSec, fps) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpeg,
      ["-y", "-loop", "1", "-i", pngPath, "-t", String(durationSec), "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", String(fps), outPath],
      { stdio: "ignore" },
    );
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });
}

export async function verifyLivePage(session, baseUrl) {
  assertRealBaseUrlShape(baseUrl);
  await session.navigate(baseUrl);
  await waitFor(() => session.evaluate("document.body.dataset.ready === 'yes'"), "the live page to render");
  const mode = await session.evaluate("document.body.dataset.mode");
  if (mode !== "live") {
    throw new Error(`real mode refused: page mode is ${mode}, not live`);
  }
  const stamp = await session.evaluate("Boolean(document.getElementById('rehearsal-stamp'))");
  if (stamp) throw new Error("real mode refused: rehearsal stamp is still on the page");
  return true;
}

async function captureShot1(session, { framesDir, shot, fps, stamp }) {
  mkdirSync(framesDir, { recursive: true });
  const count = Math.max(1, Math.round(shot.durationSec * fps));
  const maxScroll = await session.evaluate("Math.max(0, document.documentElement.scrollHeight - window.innerHeight)");
  for (let i = 0; i < count; i++) {
    const y = Math.round((maxScroll * i) / Math.max(1, count - 1) * 0.45);
    await session.evaluate(`window.scrollTo(0, ${y})`);
    await applyStamp(session, stamp);
    await captureStill(session, join(framesDir, `frame-${String(i).padStart(4, "0")}.png`));
  }
}

function cubicBezier(t, x1, y1, x2, y2) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  let guess = t;
  for (let i = 0; i < 6; i++) {
    const x = ((ax * guess + bx) * guess + cx) * guess - t;
    const dx = (3 * ax * guess + 2 * bx) * guess + cx;
    if (Math.abs(dx) < 1e-6) break;
    guess -= x / dx;
  }
  return ((ay * guess + by) * guess + cy) * guess;
}

function pointerAt(time, points) {
  const holds = [4.5, 4.5, 99];
  const glide = 0.5;
  let cursor = 0;
  for (let i = 0; i < points.length; i++) {
    const holdEnd = cursor + holds[i];
    if (time <= holdEnd || i === points.length - 1) return points[i];
    const glideEnd = holdEnd + glide;
    if (time <= glideEnd) {
      const u = cubicBezier((time - holdEnd) / glide, 0.4, 0, 0.2, 1);
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * u,
        y: points[i].y + (points[i + 1].y - points[i].y) * u,
      };
    }
    cursor = glideEnd;
  }
  return points[points.length - 1];
}

async function captureShot2(session, { framesDir, shot, fps, stamp }) {
  mkdirSync(framesDir, { recursive: true });
  const count = Math.max(1, Math.round(shot.durationSec * fps));
  const points = await session.evaluate(`[".view-public", ".view-payer", ".view-auditor"].map((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + 36 };
  })`);
  for (let i = 0; i < count; i++) {
    const pos = pointerAt(i / fps, points);
    await session.evaluate(`(() => {
      const el = document.getElementById("clip-pointer");
      el.style.left = "${Math.round(pos.x)}px";
      el.style.top = "${Math.round(pos.y)}px";
    })()`);
    await applyStamp(session, stamp);
    await captureStill(session, join(framesDir, `frame-${String(i).padStart(4, "0")}.png`));
  }
}

async function captureShot7(session, { framesDir, shot, fps, stamp }) {
  mkdirSync(framesDir, { recursive: true });
  const run = startHardhatTests();
  await showHtml(session, testsFrameHtml({ stamp, output: "", command: run.command }), stamp);
  const count = Math.max(1, Math.round(shot.durationSec * fps));
  const started = Date.now();
  for (let i = 0; i < count; i++) {
    const visible = run.lines.slice(-16).join("\n");
    await session.evaluate(`document.getElementById("test-output").textContent = ${JSON.stringify(visible)}`);
    await applyStamp(session, stamp);
    await captureStill(session, join(framesDir, `frame-${String(i).padStart(4, "0")}.png`));
    const target = started + Math.round(((i + 1) * 1000) / fps);
    const wait = target - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  const exit = await run.done;
  if (exit !== 0) throw new Error(`shot 7 tests failed with exit ${exit}`);
  return run;
}

async function captureCodeWalkthrough(session, { framesDir, shot, fps, stamp }) {
  mkdirSync(framesDir, { recursive: true });
  const count = Math.max(1, Math.round(shot.durationSec * fps));
  let lastFocus = null;
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const focus = t < 0.36 ? "update" : t < 0.68 ? "record-a" : "record-b";
    if (focus !== lastFocus) {
      await showHtml(session, codeFrameHtml({ stamp, focus }), stamp);
      lastFocus = focus;
    }
    await captureStill(session, join(framesDir, `frame-${String(i).padStart(4, "0")}.png`));
  }
}

export async function record(options) {
  const mode = parseMode(options.mode);
  if (!options.baseUrl) throw new Error("--base-url is required");
  assertRealClipInputs({
    mode,
    clips: Boolean(options.clips),
    shot3: options.shot3,
    shot4: options.shot4,
    shot5: options.shot5,
    shot5Url: options.shot5Url,
  });
  const stamp = isRehearsal(mode);
  const outDir = options.outDir ?? join(videoDir, options.stills ? "stills" : "out");
  mkdirSync(outDir, { recursive: true });

  if (options.asReal) assertExportAllowed({ mode, outPath: "real-export", asReal: true });
  if (mode === "real") assertRealBaseUrlShape(options.baseUrl);

  const wanted = options.shots?.length ? options.shots.map(shotById) : SHOTS;
  const server = await ensureBaseUrl(options.baseUrl);
  const session = await launchChrome({ debugPort: options.debugPort ?? 9360 });
  const written = [];
  const clipPaths = {};

  try {
    if (mode === "real") await verifyLivePage(session, options.baseUrl);

    const stillJobs = options.stills
      ? wanted.filter((s) => s.kind === "scripted" || s.id === 3)
      : [];

    if (options.stills) {
      for (const shot of stillJobs) {
        if (shot.id === 1 || shot.id === 2) {
          await preparePageShot(session, { baseUrl: options.baseUrl, mode, shot, stamp });
        } else if (shot.id === 6) {
          extractUpdateAndRecord();
          await showHtml(session, codeFrameHtml({ stamp, focus: "update" }), stamp);
        } else if (shot.id === 7) {
          const run = startHardhatTests();
          await showHtml(session, testsFrameHtml({ stamp, output: "", command: run.command }), stamp);
          await waitFor(() => run.lines.some((line) => /\(\d+m?s\)/.test(line)), "the first finished test line", 200);
          await session.evaluate(`document.getElementById("test-output").textContent = ${JSON.stringify("")}`);
          const mid = run.lines.slice(-12).join("\n");
          await session.evaluate(`document.getElementById("test-output").textContent = ${JSON.stringify(mid)}`);
          await applyStamp(session, stamp);
          const exit = await run.done;
          if (exit !== 0) throw new Error(`shot 7 tests failed with exit ${exit}`);
        } else if (shot.id === 8) {
          await showHtml(session, limitsFrameHtml({ stamp }), stamp);
        } else if (shot.id === 3) {
          await showHtml(session, waitCutFrameHtml({ stamp, name: shot.waitCutName }), stamp);
        }
        const name = shot.id === 3 ? WAIT_CUT_STILL : rehearsalFileName(shot.still, mode);
        const path = join(outDir, name);
        assertExportAllowed({ mode, outPath: path, asReal: options.asReal });
        written.push(await captureStill(session, path));
      }
    } else {
      const fps = FPS;
      for (const shot of wanted) {
        const clipName = rehearsalFileName(`shot-${String(shot.id).padStart(2, "0")}.mp4`, mode);
        const clipPath = join(outDir, clipName);
        assertExportAllowed({ mode, outPath: clipPath, asReal: options.asReal });

        if (shot.kind === "human") {
          if (mode === "real") {
            const src = shot.id === 3 ? options.shot3 : shot.id === 4 ? options.shot4 : options.shot5;
            if (!src || !existsSync(src)) throw new Error(`real mode needs wallet recording for shot ${shot.id}`);
            if (options.clips) {
              copyFileSync(src, clipPath);
              written.push(clipPath);
              clipPaths[shot.id] = clipPath;
            }
            continue;
          }
          await showHtml(session, waitCutFrameHtml({ stamp, name: shot.waitCutName }), stamp);
        } else if (shot.id === 1 || shot.id === 2) {
          await preparePageShot(session, { baseUrl: options.baseUrl, mode, shot, stamp });
        } else if (shot.id === 6) {
          await showHtml(session, codeFrameHtml({ stamp, focus: "update" }), stamp);
        } else if (shot.id === 8) {
          await showHtml(session, limitsFrameHtml({ stamp }), stamp);
        }

        if (options.clips) {
          const ffmpeg = findFfmpeg();
          if (!ffmpeg) throw new Error("ffmpeg is required to write clips");
          const framesDir = join(outDir, rehearsalFileName(`shot-${String(shot.id).padStart(2, "0")}-frames`, mode));
          if (shot.id === 1) {
            await captureShot1(session, { framesDir, shot, fps, stamp });
            await encodeClip(ffmpeg, framesDir, clipPath, fps);
          } else if (shot.id === 2) {
            await captureShot2(session, { framesDir, shot, fps, stamp });
            await encodeClip(ffmpeg, framesDir, clipPath, fps);
          } else if (shot.id === 6) {
            await captureCodeWalkthrough(session, { framesDir, shot, fps, stamp });
            await encodeClip(ffmpeg, framesDir, clipPath, fps);
          } else if (shot.id === 7) {
            await captureShot7(session, { framesDir, shot, fps, stamp });
            await encodeClip(ffmpeg, framesDir, clipPath, fps);
          } else if (shot.kind === "human") {
            const png = join(outDir, rehearsalFileName(`shot-${String(shot.id).padStart(2, "0")}.png`, mode));
            await captureStill(session, png);
            await encodeStillHold(ffmpeg, png, clipPath, shot.durationSec, fps);
          } else {
            const png = join(outDir, rehearsalFileName(shot.still ?? `shot-${String(shot.id).padStart(2, "0")}.png`, mode));
            await captureStill(session, png);
            await encodeStillHold(ffmpeg, png, clipPath, shot.durationSec, fps);
          }
          written.push(clipPath);
          clipPaths[shot.id] = clipPath;
        } else {
          const stillName = shot.still ? rehearsalFileName(shot.still, mode) : rehearsalFileName(`shot-${String(shot.id).padStart(2, "0")}.png`, mode);
          const stillPath = join(outDir, stillName);
          assertExportAllowed({ mode, outPath: stillPath, asReal: options.asReal });
          written.push(await captureStill(session, stillPath));
        }
      }
    }

    const timeline = buildTimeline({ mode });
    const cut = cutListFromTimeline(timeline);
    const timelineDir = options.stills ? join(videoDir, "out") : outDir;
    mkdirSync(timelineDir, { recursive: true });
    const timelinePath = join(timelineDir, rehearsalFileName("timeline.json", mode));
    assertExportAllowed({ mode, outPath: timelinePath, asReal: options.asReal });
    writeFileSync(timelinePath, JSON.stringify(cut, null, 2) + "\n");

    if (options.clips && Object.keys(clipPaths).length) {
      writeClipSidecar(outDir, { mode, clips: clipPaths });
    }

    if (options.assemble && options.clips) {
      const assembled = join(outDir, rehearsalFileName("cordon-162s.mp4", mode));
      await assembleStoryboard({ clips: clipPaths, waits: options.waits ?? {}, outPath: assembled, mode, workDir: join(outDir, "assemble-work") });
      written.push(assembled);
    }

    if (session.consoleErrors.length) {
      throw new Error("console or page errors: " + session.consoleErrors.join(" | "));
    }
    return { written, timelinePath, consoleErrors: session.consoleErrors, mode, clipPaths };
  } finally {
    await session.close();
    server.started?.kill();
  }
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(usage());
    return;
  }
  const result = await record(args);
  for (const path of result.written) process.stdout.write(path + "\n");
  process.stdout.write(result.timelinePath + "\n");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main(process.argv.slice(2)).catch((err) => {
    process.stderr.write(String(err.message ?? err) + "\n");
    process.exit(1);
  });
}
