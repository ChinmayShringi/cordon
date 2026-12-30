// The 8-shot, 162-second silent storyboard. Durations are the source of truth.

export const FRAME = { width: 1280, height: 720, zoom: 100, deviceScaleFactor: 1 };

export const HUMAN_LAYOUT = {
  window: { width: 1280, height: 720 },
  zoom: 100,
  deviceScaleFactor: 1,
  scrollY: 0,
  crop: { x: 0, y: 0, width: 1280, height: 720 },
};

export const SHOTS = [
  {
    id: 1,
    durationSec: 18,
    kind: "scripted",
    title: "Page with nothing sent",
    still: "rehearsal-shot-01.png",
    layout: { ...HUMAN_LAYOUT, scrollY: 0 },
  },
  {
    id: 2,
    durationSec: 17,
    kind: "scripted",
    title: "The three columns",
    still: "rehearsal-shot-02.png",
    layout: { ...HUMAN_LAYOUT, scrollTarget: "#views" },
  },
  {
    id: 3,
    durationSec: 26,
    kind: "human",
    title: "Payments 1 and 2, auditor reads 0",
    waitCut: true,
    waitCutName: "shot 3: payments 1 and 2, auditor reads 0",
    layout: {
      ...HUMAN_LAYOUT,
      note: "Keep the auditor panel and the 0 reading inside the 1280x720 crop. Human wallet in a real run.",
    },
  },
  {
    id: 4,
    durationSec: 16,
    kind: "human",
    title: "Payment 3, panel opens at 12,000",
    waitCut: true,
    waitCutName: "shot 4: payment 3, panel opens at 12,000",
    layout: {
      ...HUMAN_LAYOUT,
      note: "Keep the disclosed auditor panel and 12,000 inside the 1280x720 crop. Human wallet in a real run.",
    },
  },
  {
    id: 5,
    durationSec: 16,
    kind: "human",
    title: "One payment on BscScan testnet",
    waitCut: true,
    waitCutName: "shot 5: one payment on BscScan testnet",
    layout: {
      ...HUMAN_LAYOUT,
      note: "Open one payment transaction on https://testnet.bscscan.com/tx/0x... Never the faucet.",
    },
  },
  {
    id: 6,
    durationSec: 28,
    kind: "scripted",
    title: "Code walkthrough of _update and _record",
    still: "rehearsal-shot-06-code.png",
    layout: { ...HUMAN_LAYOUT, scrollY: 0 },
  },
  {
    id: 7,
    durationSec: 20,
    kind: "scripted",
    title: "Tests running",
    still: "rehearsal-shot-07-tests.png",
    layout: { ...HUMAN_LAYOUT, scrollY: 0 },
  },
  {
    id: 8,
    durationSec: 21,
    kind: "scripted",
    title: "Limits section of README.md",
    still: "rehearsal-shot-08-limits.png",
    layout: { ...HUMAN_LAYOUT, scrollY: 0 },
  },
];

export const WAIT_CUT_STILL = "rehearsal-wait-cut.png";

export function shotById(id) {
  const shot = SHOTS.find((s) => s.id === id);
  if (!shot) throw new Error(`unknown shot ${id}`);
  return shot;
}

export function totalDurationSec(shots = SHOTS) {
  return shots.reduce((sum, shot) => sum + shot.durationSec, 0);
}

export function scriptedShots(shots = SHOTS) {
  return shots.filter((s) => s.kind === "scripted");
}

export function humanShots(shots = SHOTS) {
  return shots.filter((s) => s.kind === "human");
}
