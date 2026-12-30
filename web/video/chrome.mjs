import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

export const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export function whichOnPath(cmd, { env = process.env, exists = existsSync } = {}) {
  const pathValue = env.PATH ?? env.Path ?? "";
  const extensions = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue;
    for (const ext of extensions) {
      const candidate = join(dir, cmd + ext);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

// CHROME, then the macOS app path, then google-chrome, then chromium. No fixed Linux paths.
export function findChrome({ env = process.env, exists = existsSync, which = whichOnPath } = {}) {
  if (env.CHROME) return env.CHROME;
  if (exists(MAC_CHROME)) return MAC_CHROME;
  if (which("google-chrome", { env, exists })) return "google-chrome";
  if (which("chromium", { env, exists })) return "chromium";
  return "google-chrome";
}

export function findFfmpeg({ env = process.env, exists = existsSync, which = whichOnPath } = {}) {
  if (env.FFMPEG) return env.FFMPEG;
  return which("ffmpeg", { env, exists });
}

export function findFfprobe({ env = process.env, exists = existsSync, which = whichOnPath } = {}) {
  if (env.FFPROBE) return env.FFPROBE;
  return which("ffprobe", { env, exists });
}
