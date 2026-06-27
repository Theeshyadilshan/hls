import { execSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

let cachedFfmpegPath: string | undefined;

const WINDOWS_CANDIDATES = [
  "C:\\ffmpeg\\bin\\ffmpeg.exe",
  "C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe",
  path.join(process.env.ProgramFiles ?? "", "ffmpeg", "bin", "ffmpeg.exe"),
  path.join(process.env["ProgramFiles(x86)"] ?? "", "ffmpeg", "bin", "ffmpeg.exe"),
  path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WinGet", "Links", "ffmpeg.exe"),
  path.join(process.env.USERPROFILE ?? "", "scoop", "shims", "ffmpeg.exe"),
  path.join(process.env.USERPROFILE ?? "", "ffmpeg", "bin", "ffmpeg.exe"),
];

function getWindowsPathFromRegistry(): string {
  try {
    const machine = execSync(
      'powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable(\'Path\',\'Machine\')"',
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();

    const user = execSync(
      'powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable(\'Path\',\'User\')"',
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();

    return [machine, user, process.env.PATH].filter(Boolean).join(";");
  } catch {
    return process.env.PATH ?? "";
  }
}

function findInPathDirs(searchPath: string): string | null {
  for (const dir of searchPath.split(";")) {
    const trimmed = dir.trim();
    if (!trimmed) continue;

    const candidate = path.join(trimmed, os.platform() === "win32" ? "ffmpeg.exe" : "ffmpeg");
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

function findWithWhere(searchPath: string): string | null {
  try {
    const command =
      os.platform() === "win32" ? "cmd /c where ffmpeg" : "which ffmpeg";
    const result = execSync(command, {
      encoding: "utf8",
      env: { ...process.env, Path: searchPath, PATH: searchPath },
      stdio: ["ignore", "pipe", "ignore"],
    });

    const first = result
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);

    if (first && fs.existsSync(first)) {
      return first;
    }
  } catch {
    // where exits non-zero when ffmpeg is not found
  }

  return null;
}

export function resolveFfmpegPath(): string {
  if (cachedFfmpegPath) {
    return cachedFfmpegPath;
  }

  const configured = process.env.FFMPEG_PATH?.trim();
  if (configured && fs.existsSync(configured)) {
    cachedFfmpegPath = configured;
    return configured;
  }

  if (os.platform() === "win32") {
    for (const candidate of WINDOWS_CANDIDATES) {
      if (fs.existsSync(candidate)) {
        cachedFfmpegPath = candidate;
        return candidate;
      }
    }

    const registryPath = getWindowsPathFromRegistry();
    const fromRegistry = findInPathDirs(registryPath) ?? findWithWhere(registryPath);
    if (fromRegistry) {
      cachedFfmpegPath = fromRegistry;
      return fromRegistry;
    }
  }

  const fromProcessPath = findInPathDirs(process.env.PATH ?? "");
  if (fromProcessPath) {
    cachedFfmpegPath = fromProcessPath;
    return fromProcessPath;
  }

  cachedFfmpegPath = os.platform() === "win32" ? "ffmpeg.exe" : "ffmpeg";
  return cachedFfmpegPath;
}
