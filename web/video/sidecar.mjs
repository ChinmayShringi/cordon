import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const SIDECAR_NAME = "clips.sidecar.json";
export const SCRIPTED_SHOTS = [1, 2, 6, 7, 8];

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function sidecarPathFor(clipPath) {
  return join(dirname(clipPath), SIDECAR_NAME);
}

export function writeClipSidecar(dir, { mode, clips }) {
  const payload = { mode, clips: {} };
  for (const [id, path] of Object.entries(clips)) {
    payload.clips[String(id)] = {
      file: String(path).split(/[/\\]/).pop(),
      sha256: sha256File(path),
    };
  }
  const out = join(dir, SIDECAR_NAME);
  writeFileSync(out, JSON.stringify(payload, null, 2) + "\n");
  return out;
}

export function assertRealScriptedSidecar({ mode, clips }) {
  if (mode !== "real") return;
  for (const id of SCRIPTED_SHOTS) {
    const clip = clips[id];
    if (!clip || !existsSync(clip)) throw new Error(`missing clip for shot ${id}`);
    const sidecarFile = sidecarPathFor(clip);
    if (!existsSync(sidecarFile)) {
      throw new Error(`real mode needs ${SIDECAR_NAME} beside shot ${id}`);
    }
    const sidecar = JSON.parse(readFileSync(sidecarFile, "utf8"));
    if (sidecar.mode === "rehearsal") {
      throw new Error(`real mode refuses rehearsal input for shot ${id}`);
    }
    if (sidecar.mode !== "real") {
      throw new Error(`real mode sidecar for shot ${id} must say real`);
    }
    const entry = sidecar.clips?.[String(id)];
    if (!entry?.sha256) throw new Error(`sidecar missing hash for shot ${id}`);
    const actual = sha256File(clip);
    if (entry.sha256 !== actual) {
      throw new Error(`sidecar hash mismatch for shot ${id}`);
    }
  }
}
