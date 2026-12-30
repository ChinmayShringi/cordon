import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, MAC_CHROME } from "./chrome.mjs";
import { applyWaitCuts, buildTimeline, cutListFromTimeline, WAIT_CUT } from "./cut.mjs";
import { codeFrameHtml, extractReadmeLimits, extractUpdateAndRecord } from "./frames.mjs";
import {
  assertExportAllowed,
  assertRealClipInputs,
  assertShot5Url,
  pageUrlForShot1,
  stampCss,
} from "./honesty.mjs";
import { launchChrome, pngSize, waitFor } from "./cdp.mjs";
import { record } from "./record.mjs";
import { SHOTS, totalDurationSec } from "./shots.mjs";

const videoDir = dirname(fileURLToPath(import.meta.url));
const webDir = join(videoDir, "..");
const port = 8792;
const baseUrl = `http://127.0.0.1:${port}/`;

let server;

before(async () => {
  server = spawn("python3", ["-m", "http.server", String(port), "--directory", webDir], { stdio: "ignore" });
  await waitFor(async () => (await fetch(baseUrl)).ok, "the local server");
});

after(() => {
  server?.kill();
});

test("shot durations are exact and sum to 162 seconds", () => {
  assert.deepEqual(
    SHOTS.map((s) => s.durationSec),
    [18, 17, 26, 16, 16, 28, 20, 21],
  );
  assert.equal(totalDurationSec(), 162);
  assert.equal(18 + 17 + 26 + 16 + 16 + 28 + 20 + 21, 162);
});

test("wait cut cutter marks shots 3, 4 and 5 and leaves scripted shots unmarked", () => {
  const timeline = buildTimeline({ mode: "rehearsal" });
  const cut = cutListFromTimeline(timeline);
  assert.equal(cut.totalDurationSec, 162);
  assert.deepEqual(
    cut.waitCuts.map((w) => w.shot),
    [3, 4, 5],
  );
  for (const item of cut.waitCuts) {
    assert.equal(item.mark, WAIT_CUT);
    assert.match(item.name, /^shot [345]:/);
    assert.equal(item.layout.window.width, 1280);
    assert.equal(item.layout.window.height, 720);
    assert.equal(item.layout.zoom, 100);
    assert.equal(item.layout.scrollY, 0);
    assert.deepEqual(item.layout.crop, { x: 0, y: 0, width: 1280, height: 720 });
  }
  for (const segment of cut.segments) {
    if ([3, 4, 5].includes(segment.shot)) assert.equal(segment.mark, WAIT_CUT);
    else assert.equal(segment.mark, null);
  }
  const stripped = applyWaitCuts({
    ...timeline,
    segments: timeline.segments.map((s) => ({ ...s, mark: null })),
  });
  assert.deepEqual(
    stripped.segments.filter((s) => s.mark === WAIT_CUT).map((s) => s.shot),
    [3, 4, 5],
  );
});

test("rehearsal export guard refuses to write a real clip", () => {
  assert.throws(() => assertExportAllowed({ mode: "rehearsal", outPath: "shot-01.mp4" }), /rehearsal/);
  assert.throws(
    () => assertExportAllowed({ mode: "rehearsal", outPath: "rehearsal-shot-01.mp4", asReal: true }),
    /refusing to export a rehearsal clip as real/,
  );
  assert.doesNotThrow(() => assertExportAllowed({ mode: "rehearsal", outPath: "rehearsal-shot-01.mp4" }));
  assert.doesNotThrow(() => assertExportAllowed({ mode: "real", outPath: "shot-01.mp4" }));
});

test("rehearsal stamp CSS matches the Taste Studio badge", () => {
  const css = stampCss();
  assert.match(css, /top:\s*16px/);
  assert.match(css, /right:\s*16px/);
  assert.match(css, /#09090B/);
  assert.match(css, /#FFFFFF/);
  assert.match(css, /font-size:\s*14px/);
  assert.match(css, /letter-spacing:\s*0.08em/);
  assert.match(css, /padding:\s*6px 12px/);
  assert.match(css, /border-radius:\s*4px/);
});

test("shot 5 faucet exclusion guard", () => {
  assert.throws(() => assertShot5Url("https://testnet.bscscan.com/faucet"), /faucet|transaction/);
  assert.throws(
    () => assertShot5Url("https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/"),
    /faucet|BscScan/,
  );
  assert.throws(() => assertShot5Url("https://bscscan.com/tx/0x" + "ab".repeat(32)), /BscScan testnet/);
  const ok = "https://testnet.bscscan.com/tx/0x" + "ab".repeat(32);
  assert.equal(assertShot5Url(ok), ok);
});

test("Chrome discovery order is CHROME, macOS app, google-chrome, chromium", () => {
  const envChrome = { CHROME: "/custom/chrome", PATH: "" };
  assert.equal(findChrome({ env: envChrome, exists: () => true, which: () => "/bin/google-chrome" }), "/custom/chrome");

  const macOnly = { PATH: "" };
  assert.equal(
    findChrome({
      env: macOnly,
      exists: (p) => p === MAC_CHROME,
      which: () => "/bin/google-chrome",
    }),
    MAC_CHROME,
  );

  const google = { PATH: "/bin" };
  assert.equal(
    findChrome({
      env: google,
      exists: () => false,
      which: (cmd) => (cmd === "google-chrome" ? "/bin/google-chrome" : cmd === "chromium" ? "/bin/chromium" : null),
    }),
    "google-chrome",
  );

  const chromiumOnly = { PATH: "/bin" };
  assert.equal(
    findChrome({
      env: chromiumOnly,
      exists: () => false,
      which: (cmd) => (cmd === "chromium" ? "/bin/chromium" : null),
    }),
    "chromium",
  );
});

test("shot 1 rehearsal URL uses stand-in and real URL does not", () => {
  assert.match(pageUrlForShot1("http://127.0.0.1:8770/", "rehearsal"), /stand-in/);
  assert.equal(pageUrlForShot1("http://127.0.0.1:8770/?stand-in", "real").includes("stand-in"), false);
});

test("code and limits frames come from repo files", () => {
  const code = extractUpdateAndRecord();
  assert.match(code.update, /function _update/);
  assert.match(code.record, /function _record/);
  const limits = extractReadmeLimits();
  assert.equal(limits.heading, "What it does not do");
  assert.ok(limits.items.length >= 4);
  assert.ok(limits.items.some((item) => /Addresses and times stay public/i.test(item)));
});

test("code frame turns ligatures off and marks the named lines", () => {
  const html = codeFrameHtml({ stamp: true, focus: "update" });
  assert.match(html, /font-variant-ligatures:\s*none/);
  assert.match(html, /font-feature-settings:\s*"liga" 0, "calt" 0/);
  assert.match(html, /from != address\(0\)/);
  assert.match(html, /border-left:\s*3px solid #09090B/);
  assert.match(html, /text-indent:\s*-4ch/);
  assert.match(html, /#3F3F46/);
  assert.match(html, /#FEF3C7/);
  assert.doesNotMatch(html, /    function _update/);
});

test("real mode refuses missing wallet files and a missing shot 5 URL", async () => {
  assert.throws(() => assertRealClipInputs({ mode: "real", clips: true }), /shot-5-url/);
  assert.throws(
    () =>
      assertRealClipInputs({
        mode: "real",
        clips: true,
        shot5Url: "https://testnet.bscscan.com/tx/0x" + "ab".repeat(32),
      }),
    /wallet recordings/,
  );
  const outDir = mkdtempSync(join(tmpdir(), "bnb-real-clips-"));
  await assert.rejects(
    () =>
      record({
        baseUrl,
        mode: "real",
        clips: true,
        shots: [3],
        debugPort: 9364,
        outDir,
        shot5Url: "https://testnet.bscscan.com/tx/0x" + "ab".repeat(32),
      }),
    /wallet recordings/,
  );
  assert.equal(existsSync(join(outDir, "shot-03.mp4")), false);
});

test("real mode refuses the stand-in page", async () => {
  await assert.rejects(
    () =>
      record({
        baseUrl,
        mode: "real",
        stills: true,
        shots: [1],
        debugPort: 9361,
        outDir: mkdtempSync(join(tmpdir(), "bnb-real-")),
        shot5Url: "https://testnet.bscscan.com/tx/0x" + "ab".repeat(32),
      }),
    /real mode refused|stand-in|not live/,
  );
});

test("end-to-end rehearsal capture of shots 1, 2, 6 and 8 has no console errors", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "bnb-rehearsal-"));
  const result = await record({
    baseUrl,
    mode: "rehearsal",
    stills: true,
    shots: [1, 2, 6, 8],
    debugPort: 9362,
    outDir,
  });
  assert.deepEqual(result.consoleErrors, []);
  const expected = [
    "rehearsal-shot-01.png",
    "rehearsal-shot-02.png",
    "rehearsal-shot-06-code.png",
    "rehearsal-shot-08-limits.png",
  ];
  for (const name of expected) {
    const path = join(outDir, name);
    assert.equal(existsSync(path), true, path);
    const size = pngSize(readFileSync(path));
    assert.equal(size.width, 1280);
    assert.equal(size.height, 720);
  }

  const session = await launchChrome({ debugPort: 9363 });
  try {
    for (const name of expected) {
      const b64 = readFileSync(join(outDir, name)).toString("base64");
      await session.navigate(
        "data:text/html;charset=utf-8," +
          encodeURIComponent(`<!doctype html><img id="s" src="data:image/png;base64,${b64}">`),
      );
      await waitFor(() => session.evaluate("document.getElementById('s')?.naturalWidth === 1280"), `png ${name}`);
      const sample = await session.evaluate(`(() => {
        const img = document.getElementById("s");
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const x = canvas.width - 16 - 24;
        const y = 16 + 12;
        const p = ctx.getImageData(x, y, 1, 1).data;
        return { r: p[0], g: p[1], b: p[2], w: canvas.width, h: canvas.height };
      })()`);
      assert.equal(sample.w, 1280);
      assert.equal(sample.h, 720);
      assert.ok(sample.r < 30 && sample.g < 30 && sample.b < 30, `${name} stamp pixel was rgb(${sample.r},${sample.g},${sample.b})`);
    }
    assert.deepEqual(session.consoleErrors, []);
  } finally {
    await session.close();
  }
});
