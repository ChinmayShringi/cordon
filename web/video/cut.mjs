#!/usr/bin/env node
// Cuts waits from wallet recordings and writes one silent 162 s clip.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findFfmpeg, findFfprobe } from "./chrome.mjs";
import { launchChrome } from "./cdp.mjs";
import { htmlDataUrl, rehearsalStampHtml, waitCutMarkHtml } from "./frames.mjs";
import { assertExportAllowed, parseMode } from "./honesty.mjs";
import { assertRealScriptedSidecar } from "./sidecar.mjs";
import { FRAME, SHOTS, shotById, totalDurationSec } from "./shots.mjs";

export const WAIT_CUT = "wait cut";
export const FPS = 30;
export const MARK_SEC = 1;
export const MAX_HOLD_SEC = 2;
export const MAX_OVER_SEC = 0.5;
export const FADE_SEC = 0.15;

export function buildTimeline({ mode = "rehearsal", shots = SHOTS } = {}) {
  parseMode(mode);
  let t = 0;
  const segments = shots.map((shot) => {
    const segment = {
      shot: shot.id,
      title: shot.title,
      startSec: t,
      durationSec: shot.durationSec,
      kind: shot.kind,
      mark: shot.waitCut ? WAIT_CUT : null,
      waitCutName: shot.waitCut ? shot.waitCutName : null,
      layout: shot.layout,
    };
    t += shot.durationSec;
    return segment;
  });
  return {
    mode,
    totalDurationSec: totalDurationSec(shots),
    segments,
  };
}

export function applyWaitCuts(timeline) {
  if (!timeline || !Array.isArray(timeline.segments)) {
    throw new Error("cut needs a timeline with segments");
  }
  const segments = timeline.segments.map((segment) => {
    const shot = shotById(segment.shot);
    if (shot.waitCut) {
      return {
        ...segment,
        mark: WAIT_CUT,
        waitCutName: shot.waitCutName,
        kind: "human",
      };
    }
    return { ...segment, mark: segment.mark === WAIT_CUT ? null : segment.mark ?? null };
  });
  const marked = segments.filter((s) => s.mark === WAIT_CUT).map((s) => s.shot);
  if (marked.join(",") !== "3,4,5") {
    throw new Error(`wait cut marks must be shots 3, 4 and 5, got ${marked.join(",")}`);
  }
  return { ...timeline, segments, waitCuts: marked };
}

export function cutListFromTimeline(timeline) {
  const cut = applyWaitCuts(timeline);
  return {
    mode: cut.mode,
    totalDurationSec: cut.totalDurationSec,
    waitCuts: cut.segments
      .filter((s) => s.mark === WAIT_CUT)
      .map((s) => ({
        shot: s.shot,
        mark: WAIT_CUT,
        name: s.waitCutName,
        startSec: s.startSec,
        durationSec: s.durationSec,
        layout: s.layout,
      })),
    segments: cut.segments,
  };
}

export function parseWaitRange(value) {
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(value).trim());
  if (!match) throw new Error(`wait range must be from:to seconds, got ${value}`);
  const from = Number(match[1]);
  const to = Number(match[2]);
  if (!(to > from)) throw new Error(`wait range end must be after start, got ${value}`);
  return { from, to };
}

export function keptRanges(durationSec, waits = []) {
  const sorted = [...waits].sort((a, b) => a.from - b.from);
  const kept = [];
  let cursor = 0;
  for (const wait of sorted) {
    if (wait.from > durationSec) break;
    const from = Math.max(0, wait.from);
    const to = Math.min(durationSec, wait.to);
    if (from > cursor) kept.push({ from: cursor, to: from });
    cursor = Math.max(cursor, to);
  }
  if (cursor < durationSec) kept.push({ from: cursor, to: durationSec });
  if (kept.length === 0) throw new Error("wait cuts removed the whole clip");
  return kept;
}

export function cutMarksAfterWaits(waits = []) {
  const sorted = [...waits].sort((a, b) => a.from - b.from);
  let removed = 0;
  return sorted.map((wait) => {
    const at = wait.from - removed;
    removed += wait.to - wait.from;
    return Math.max(0, at);
  });
}

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => {
      out += c.toString();
    });
    child.stderr.on("data", (c) => {
      err += c.toString();
    });
    child.on("close", (code) => {
      if (code === 0) resolve({ out, err });
      else reject(new Error(`${bin} exited ${code}: ${err.slice(-800)}`));
    });
  });
}

export async function probeMedia(path, ffprobe = findFfprobe()) {
  if (!ffprobe) throw new Error("ffprobe is required");
  const { out } = await run(ffprobe, [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_type,width,height,r_frame_rate,avg_frame_rate",
    "-of",
    "json",
    path,
  ]);
  return JSON.parse(out);
}

export function assertClipGeometry(shotId, width, height) {
  if (!(width >= 1280)) {
    throw new Error(`shot ${shotId} is ${width}x${height}: width must be at least 1280`);
  }
  if (Math.abs(width / height - 16 / 9) > 0.01) {
    throw new Error(`shot ${shotId} is ${width}x${height}: need 16:9`);
  }
}

export function keptDurationSec(durationSec, waits = []) {
  return keptRanges(durationSec, waits).reduce((sum, range) => sum + (range.to - range.from), 0);
}

export function assertKeptFitsShot(shotId, keptDuration, shotDuration) {
  const extra = keptDuration - shotDuration;
  if (extra > MAX_OVER_SEC) {
    throw new Error(`shot ${shotId} kept part is ${extra.toFixed(2)} s longer than the shot`);
  }
  const pad = shotDuration - keptDuration;
  if (pad > MAX_HOLD_SEC) {
    throw new Error(`shot ${shotId} would hold a frozen picture for ${pad.toFixed(2)} s, more than 2 s`);
  }
}

async function renderOverlayPng(outPath, html, debugPort) {
  const session = await launchChrome({ debugPort });
  try {
    await session.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 280,
      height: 80,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await session.navigate(htmlDataUrl(html));
    const box = await session.evaluate(`(() => {
      const el = document.getElementById("mark") || document.getElementById("rehearsal-stamp");
      const r = el.getBoundingClientRect();
      return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) };
    })()`);
    const { data } = await session.send("Page.captureScreenshot", {
      format: "png",
      clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 },
    });
    writeFileSync(outPath, Buffer.from(data, "base64"));
  } finally {
    await session.close();
  }
}

async function renderStampPng(outPath) {
  await renderOverlayPng(outPath, rehearsalStampHtml(), 9389);
}

async function renderMarkPng(outPath) {
  const session = await launchChrome({ debugPort: 9388 });
  try {
    await session.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 240,
      height: 80,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await session.navigate(htmlDataUrl(waitCutMarkHtml()));
    const box = await session.evaluate(`(() => {
      const r = document.getElementById("mark").getBoundingClientRect();
      return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) };
    })()`);
    const { data } = await session.send("Page.captureScreenshot", {
      format: "png",
      clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 },
    });
    writeFileSync(outPath, Buffer.from(data, "base64"));
  } finally {
    await session.close();
  }
}

function clipFilter(index, sourceDuration, shotDuration, waits) {
  const kept = keptRanges(sourceDuration, waits);
  const keptDuration = kept.reduce((sum, range) => sum + (range.to - range.from), 0);
  const pad = Math.max(0, shotDuration - keptDuration);
  const parts = kept.map((range, i) => {
    return `[${index}:v]trim=start=${range.from}:end=${range.to},setpts=PTS-STARTPTS,scale=${FRAME.width}:${FRAME.height},fps=${FPS},setsar=1[k${index}_${i}]`;
  });
  const labels = kept.map((_, i) => `[k${index}_${i}]`).join("");
  const concat = kept.length === 1 ? `[k${index}_0]null[c${index}]` : `${labels}concat=n=${kept.length}:v=1:a=0[c${index}]`;
  const fit = `[c${index}]tpad=stop_mode=clone:stop_duration=${pad},trim=duration=${shotDuration},setpts=PTS-STARTPTS[s${index}]`;
  return { parts: [...parts, concat, fit], marks: cutMarksAfterWaits(waits) };
}

export async function assembleStoryboard({
  clips,
  waits = {},
  outPath,
  mode = "rehearsal",
  ffmpeg = findFfmpeg(),
  ffprobe = findFfprobe(),
  workDir,
}) {
  parseMode(mode);
  if (!ffmpeg) throw new Error("ffmpeg is required to write the storyboard");
  if (!ffprobe) throw new Error("ffprobe is required to check the storyboard");
  assertExportAllowed({ mode, outPath });
  for (const shot of SHOTS) {
    if (!clips[shot.id] || !existsSync(clips[shot.id])) {
      throw new Error(`missing clip for shot ${shot.id}`);
    }
  }
  assertRealScriptedSidecar({ mode, clips });

  const dir = workDir ?? join(dirname(outPath), "assemble-work");
  mkdirSync(dir, { recursive: true });
  mkdirSync(dirname(outPath), { recursive: true });
  const markPath = join(dir, "wait-cut-mark.png");
  await renderMarkPng(markPath);
  const stampPath = join(dir, "rehearsal-stamp.png");
  if (mode === "rehearsal") await renderStampPng(stampPath);

  const probes = {};
  for (const shot of SHOTS) {
    probes[shot.id] = await probeMedia(clips[shot.id], ffprobe);
  }

  const inputs = [];
  const filters = [];
  const marks = [];
  let timelineAt = 0;
  SHOTS.forEach((shot, index) => {
    inputs.push("-i", clips[shot.id]);
    const video = probes[shot.id].streams.find((s) => s.codec_type === "video");
    assertClipGeometry(shot.id, video.width, video.height);
    const duration = Number(probes[shot.id].format.duration);
    const kept = keptDurationSec(duration, waits[shot.id] ?? []);
    assertKeptFitsShot(shot.id, kept, shot.durationSec);
    const built = clipFilter(index, duration, shot.durationSec, waits[shot.id] ?? []);
    filters.push(...built.parts);
    if (shot.waitCut) {
      for (const at of built.marks) marks.push(timelineAt + at);
    }
    timelineAt += shot.durationSec;
  });
  inputs.push("-loop", "1", "-t", String(MARK_SEC), "-i", markPath);
  let stampIndex = null;
  if (mode === "rehearsal") {
    stampIndex = SHOTS.length + 1;
    inputs.push("-loop", "1", "-t", String(totalDurationSec()), "-i", stampPath);
    const stamped = SHOTS.filter((shot) => shot.waitCut);
    filters.push(`[${stampIndex}:v]format=rgba,split=${stamped.length}${stamped.map((_, i) => `[st${i}]`).join("")}`);
    stamped.forEach((shot, i) => {
      const index = shot.id - 1;
      filters.push(`[s${index}][st${i}]overlay=W-w-16:16:shortest=1[s${index}r]`);
    });
  }

  const concatLabels = SHOTS.map((shot, i) => (mode === "rehearsal" && shot.waitCut ? `[s${i}r]` : `[s${i}]`)).join("");
  const concat = `${concatLabels}concat=n=${SHOTS.length}:v=1:a=0[base]`;
  filters.push(concat);
  let last = "base";
  const markInput = SHOTS.length;
  if (marks.length === 1) {
    filters.push(`[${markInput}:v]format=rgba,split=1[ms0]`);
  } else if (marks.length > 1) {
    filters.push(`[${markInput}:v]format=rgba,split=${marks.length}${marks.map((_, i) => `[ms${i}]`).join("")}`);
  }
  marks.forEach((at, i) => {
    const next = `m${i}`;
    const fadeOutAt = Math.max(0, MARK_SEC - FADE_SEC);
    filters.push(
      `[ms${i}]fade=t=in:st=0:d=${FADE_SEC}:alpha=1,fade=t=out:st=${fadeOutAt}:d=${FADE_SEC}:alpha=1,setpts=PTS+${at}/TB[mk${i}]`,
    );
    filters.push(`[${last}][mk${i}]overlay=24:24:enable='between(t,${at},${at + MARK_SEC})'[${next}]`);
    last = next;
  });
  filters.push(`[${last}]tpad=stop_mode=clone:stop_duration=1,trim=duration=${totalDurationSec()},setpts=PTS-STARTPTS,fps=${FPS}[outv]`);

  await run(ffmpeg, [
    "-y",
    ...inputs,
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[outv]",
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(FPS),
    outPath,
  ]);

  const probed = await probeMedia(outPath, ffprobe);
  return { outPath, probe: probed, marks };
}

function parseArgs(argv) {
  const args = {
    mode: "rehearsal",
    inPath: null,
    outPath: null,
    assemble: false,
    clips: {},
    waits: {},
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--mode") args.mode = argv[++i];
    else if (a === "--in") args.inPath = argv[++i];
    else if (a === "--out") args.outPath = argv[++i];
    else if (a === "--assemble") args.assemble = true;
    else if (a === "--clip") {
      const [id, path] = argv[++i].split("=");
      args.clips[Number(id)] = path;
    } else if (a === "--wait") {
      const [id, range] = argv[++i].split("=");
      const shot = Number(id);
      args.waits[shot] = args.waits[shot] ?? [];
      args.waits[shot].push(parseWaitRange(range));
    } else if (a === "--help") args.help = true;
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(
      "Usage: node cut.mjs [--mode rehearsal|real] [--in timeline.json] [--out cut-list.json]\n" +
        "       node cut.mjs --assemble --clip 1=shot-01.mp4 ... --wait 3=10:14 --out rehearsal-cordon-162s.mp4\n",
    );
    return;
  }
  const mode = parseMode(args.mode);
  if (args.assemble) {
    const outPath =
      args.outPath ??
      join(dirname(fileURLToPath(import.meta.url)), "out", mode === "real" ? "cordon-162s.mp4" : "rehearsal-cordon-162s.mp4");
    const result = await assembleStoryboard({ clips: args.clips, waits: args.waits, outPath, mode });
    process.stdout.write(`wrote ${result.outPath}\n`);
    return;
  }
  const timeline = args.inPath ? JSON.parse(readFileSync(args.inPath, "utf8")) : buildTimeline({ mode });
  const cut = cutListFromTimeline({ ...timeline, mode: timeline.mode ?? mode });
  const outPath = args.outPath ?? join(dirname(fileURLToPath(import.meta.url)), "out", mode === "real" ? "cut-list.json" : "rehearsal-cut-list.json");
  assertExportAllowed({ mode, outPath });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(cut, null, 2) + "\n");
  process.stdout.write(`wrote ${outPath}\n`);
  for (const item of cut.waitCuts) {
    process.stdout.write(`${item.mark}: ${item.name} (${item.durationSec}s)\n`);
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main(process.argv.slice(2)).catch((err) => {
    process.stderr.write(String(err.message ?? err) + "\n");
    process.exit(1);
  });
}
