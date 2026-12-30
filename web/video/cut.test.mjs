import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findFfmpeg, findFfprobe } from "./chrome.mjs";
import {
  assembleStoryboard,
  assertClipGeometry,
  assertKeptFitsShot,
  cutMarksAfterWaits,
  keptDurationSec,
  keptRanges,
  parseWaitRange,
  probeMedia,
} from "./cut.mjs";
import { parseRecordArgs } from "./record.mjs";
import { assertRealScriptedSidecar, writeClipSidecar } from "./sidecar.mjs";
import { SHOTS, totalDurationSec } from "./shots.mjs";
import { writeFileSync } from "node:fs";
import { launchChrome, waitFor } from "./cdp.mjs";

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: "ignore" });
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${bin} exited ${code}`))));
  });
}

test("wait ranges keep the surrounding footage and mark the cut", () => {
  assert.deepEqual(parseWaitRange("10:14"), { from: 10, to: 14 });
  assert.deepEqual(keptRanges(30, [{ from: 10, to: 14 }]), [
    { from: 0, to: 10 },
    { from: 14, to: 30 },
  ]);
  assert.deepEqual(cutMarksAfterWaits([{ from: 10, to: 14 }]), [10]);
});

test("real mode refuses rehearsal sidecar input and never trusts file names", () => {
  const dir = mkdtempSync(join(tmpdir(), "bnb-sidecar-"));
  const clips = {};
  for (const id of [1, 2, 6, 7, 8]) {
    const path = join(dir, `shot-0${id}.mp4`);
    writeFileSync(path, `clip-${id}`);
    clips[id] = path;
  }
  writeClipSidecar(dir, { mode: "rehearsal", clips });
  assert.throws(() => assertRealScriptedSidecar({ mode: "real", clips }), /rehearsal/);
  writeClipSidecar(dir, { mode: "real", clips });
  writeFileSync(clips[1], "changed");
  assert.throws(() => assertRealScriptedSidecar({ mode: "real", clips }), /hash mismatch/);
});

test("a kept take more than 0.5 s longer than the shot stops and says by how many seconds", () => {
  const kept = keptDurationSec(60, [{ from: 10, to: 24 }]);
  assert.equal(kept, 46);
  assert.throws(() => assertKeptFitsShot(3, kept, 26), /20\.00 s longer/);
});

test("a short take that would freeze more than 2 s stops", () => {
  assert.throws(() => assertKeptFitsShot(4, 9, 16), /7\.00 s/);
  assert.doesNotThrow(() => assertKeptFitsShot(4, 14.5, 16));
});

test("a take that is not 16:9 or is under 1280 wide stops", () => {
  assert.throws(() => assertClipGeometry(3, 1000, 1000), /1000x1000/);
  assert.throws(() => assertClipGeometry(3, 1280, 1280), /16:9/);
  assert.doesNotThrow(() => assertClipGeometry(3, 1280, 720));
});

test("record.mjs passes --wait through to assemble", () => {
  const args = parseRecordArgs(["--base-url", "http://127.0.0.1:8770/", "--wait", "3=10:14", "--assemble", "--clips"]);
  assert.deepEqual(args.waits[3], [{ from: 10, to: 14 }]);
  assert.equal(args.assemble, true);
});

test("assembler writes one silent 162 s 1280x720 30 fps clip from generated footage", async () => {
  const ffmpeg = findFfmpeg();
  const ffprobe = findFfprobe();
  assert.ok(ffmpeg, "ffmpeg");
  assert.ok(ffprobe, "ffprobe");
  const dir = mkdtempSync(join(tmpdir(), "bnb-cut-"));
  const clips = {};
  for (const shot of SHOTS) {
    const path = join(dir, `shot-${shot.id}.mp4`);
    const duration = shot.id === 3 ? shot.durationSec + 4 : shot.durationSec;
    await run(ffmpeg, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc=size=1280x720:rate=30`,
      "-t",
      String(duration),
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      path,
    ]);
    clips[shot.id] = path;
  }
  const outPath = join(dir, "rehearsal-cordon-162s.mp4");
  await assembleStoryboard({
    clips,
    waits: { 3: [{ from: 10, to: 14 }] },
    outPath,
    mode: "rehearsal",
    workDir: join(dir, "work"),
  });
  const probe = await probeMedia(outPath, ffprobe);
  const video = probe.streams.find((s) => s.codec_type === "video");
  const audio = probe.streams.find((s) => s.codec_type === "audio");
  assert.equal(video.width, 1280);
  assert.equal(video.height, 720);
  assert.equal(video.r_frame_rate, "30/1");
  assert.equal(audio, undefined);
  assert.ok(Math.abs(Number(probe.format.duration) - totalDurationSec()) < 0.15, `duration ${probe.format.duration}`);

  const session = await launchChrome({ debugPort: 9395 });
  try {
    for (const at of [40, 68, 82]) {
      const frame = join(dir, `rehearsal-stamp-${at}.png`);
      await run(ffmpeg, ["-y", "-ss", String(at), "-i", outPath, "-frames:v", "1", frame]);
      const b64 = (await import("node:fs")).readFileSync(frame).toString("base64");
      await session.navigate(
        "data:text/html;charset=utf-8," +
          encodeURIComponent(`<!doctype html><img id="s" src="data:image/png;base64,${b64}">`),
      );
      await waitFor(() => session.evaluate("document.getElementById('s')?.naturalWidth === 1280"), `stamp frame ${at}`);
      const sample = await session.evaluate(`(() => {
        const img = document.getElementById("s");
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const p = ctx.getImageData(canvas.width - 16 - 24, 16 + 12, 1, 1).data;
        return { r: p[0], g: p[1], b: p[2] };
      })()`);
      assert.ok(sample.r < 30 && sample.g < 30 && sample.b < 30, `shot stamp at ${at}s was rgb(${sample.r},${sample.g},${sample.b})`);
    }
  } finally {
    await session.close();
  }
});

function sampleCenterRgb(ffmpeg, film, at, framePath) {
  return new Promise((resolve, reject) => {
    const extract = spawn(ffmpeg, ["-y", "-ss", String(at), "-i", film, "-frames:v", "1", framePath], { stdio: "ignore" });
    extract.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg exited ${code}`));
        return;
      }
      const raw = spawn(ffmpeg, ["-v", "error", "-i", framePath, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      const chunks = [];
      raw.stdout.on("data", (chunk) => chunks.push(chunk));
      raw.on("close", (rawCode) => {
        if (rawCode !== 0) {
          reject(new Error(`ffmpeg raw exited ${rawCode}`));
          return;
        }
        const buf = Buffer.concat(chunks);
        const offset = (360 * 1280 + 640) * 3;
        resolve({ r: buf[offset], g: buf[offset + 1], b: buf[offset + 2] });
      });
    });
  });
}

test("assembler keeps every shot in its SHOTLIST window", async () => {
  const ffmpeg = findFfmpeg();
  const ffprobe = findFfprobe();
  assert.ok(ffmpeg, "ffmpeg");
  assert.ok(ffprobe, "ffprobe");
  const dir = mkdtempSync(join(tmpdir(), "bnb-windows-"));
  const colors = {
    1: "red",
    2: "lime",
    3: "blue",
    4: "yellow",
    5: "magenta",
    6: "cyan",
    7: "white",
    8: "gray",
  };
  const expected = {
    1: { r: 255, g: 0, b: 0 },
    2: { r: 0, g: 255, b: 0 },
    3: { r: 0, g: 0, b: 255 },
    4: { r: 255, g: 255, b: 0 },
    5: { r: 255, g: 0, b: 255 },
    6: { r: 0, g: 255, b: 255 },
    7: { r: 255, g: 255, b: 255 },
    8: { r: 128, g: 128, b: 128 },
  };
  const clips = {};
  for (const shot of SHOTS) {
    const path = join(dir, `shot-${shot.id}.mp4`);
    const duration = shot.id === 3 ? shot.durationSec + 4 : shot.durationSec;
    await run(ffmpeg, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=${colors[shot.id]}:s=1280x720:r=30`,
      "-t",
      String(duration),
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      path,
    ]);
    clips[shot.id] = path;
  }
  const outPath = join(dir, "rehearsal-cordon-162s.mp4");
  await assembleStoryboard({
    clips,
    waits: { 3: [{ from: 10, to: 14 }] },
    outPath,
    mode: "rehearsal",
    workDir: join(dir, "work"),
  });
  const probe = await probeMedia(outPath, ffprobe);
  assert.ok(Math.abs(Number(probe.format.duration) - totalDurationSec()) < 0.15, `duration ${probe.format.duration}`);

  let start = 0;
  for (const shot of SHOTS) {
    const mid = start + shot.durationSec / 2;
    const sample = await sampleCenterRgb(ffmpeg, outPath, mid, join(dir, `mid-${shot.id}.png`));
    const want = expected[shot.id];
    const close = Math.abs(sample.r - want.r) < 40 && Math.abs(sample.g - want.g) < 40 && Math.abs(sample.b - want.b) < 40;
    assert.ok(close, `shot ${shot.id} at ${mid}s was rgb(${sample.r},${sample.g},${sample.b}), expected near rgb(${want.r},${want.g},${want.b})`);
    start += shot.durationSec;
  }
});
