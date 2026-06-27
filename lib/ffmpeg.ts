import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { getVideoDir } from "./paths";
import { resolveFfmpegPath } from "./resolve-ffmpeg";

export type ConversionProgress = {
  percent: number;
  currentSeconds: number;
  totalSeconds: number;
};

export type VideoProbeInfo = {
  duration: number | null;
  height: number | null;
  hasAudio: boolean;
};

export type QualityPreset = {
  name: string;
  height: number;
  width: number;
  videoBitrate: string;
  audioBitrate: string;
};

const QUALITY_PRESETS: QualityPreset[] = [
  { name: "360p", height: 360, width: 640, videoBitrate: "800k", audioBitrate: "96k" },
  { name: "720p", height: 720, width: 1280, videoBitrate: "2800k", audioBitrate: "128k" },
  { name: "1080p", height: 1080, width: 1920, videoBitrate: "5000k", audioBitrate: "192k" },
];

function ffmpegPath(value: string) {
  return value.replace(/\\/g, "/");
}

function parseTimestamp(value: string) {
  const match = value.match(/(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  return hours * 3600 + minutes * 60 + seconds;
}

function extractLatestTime(stderr: string) {
  const matches = [...stderr.matchAll(/time=(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/g)];
  const last = matches.at(-1)?.[1];
  return last ? parseTimestamp(last) : null;
}

export function getQualitiesForSource(sourceHeight: number | null): QualityPreset[] {
  if (!sourceHeight) {
    return QUALITY_PRESETS;
  }

  const qualities = QUALITY_PRESETS.filter((preset) => preset.height <= sourceHeight);
  return qualities.length > 0 ? qualities : [QUALITY_PRESETS[0]];
}

export function probeVideoInfo(inputPath: string): Promise<VideoProbeInfo> {
  return new Promise((resolve) => {
    const ffmpegBin = resolveFfmpegPath();

    const proc = spawn(ffmpegBin, ["-i", inputPath], {
      stdio: ["ignore", "ignore", "pipe"],
    });

    let stderr = "";
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    proc.on("close", () => {
      const durationMatch = stderr.match(/Duration:\s*(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/);
      const sizeMatch = stderr.match(/Video:.*?\s(\d{2,5})x(\d{2,5})/);
      const hasAudio = /\n\s*Stream #\d+:\d+.*Audio:/.test(stderr);

      resolve({
        duration: durationMatch ? parseTimestamp(durationMatch[1]) : null,
        height: sizeMatch ? Number(sizeMatch[2]) : null,
        hasAudio,
      });
    });

    proc.on("error", () => {
      resolve({ duration: null, height: null, hasAudio: false });
    });
  });
}

export function probeVideoDuration(inputPath: string): Promise<number | null> {
  return probeVideoInfo(inputPath).then((info) => info.duration);
}

function parseBitrate(value: string) {
  if (value.endsWith("k")) {
    return Number.parseInt(value, 10) * 1000;
  }
  if (value.endsWith("M")) {
    return Number.parseInt(value, 10) * 1_000_000;
  }
  return Number.parseInt(value, 10);
}

function writeMasterPlaylist(
  outputDir: string,
  qualities: QualityPreset[],
  hasAudio: boolean,
) {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3"];

  qualities.forEach((quality, index) => {
    const bandwidth =
      parseBitrate(quality.videoBitrate) +
      (hasAudio ? parseBitrate(quality.audioBitrate) : 0);
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${quality.width}x${quality.height},NAME="${quality.name}"`,
      `v${index}/playlist.m3u8`,
    );
  });

  fs.writeFileSync(path.join(outputDir, "master.m3u8"), `${lines.join("\n")}\n`);
}

function buildVariantArgs(
  inputPath: string,
  variantDir: string,
  quality: QualityPreset,
  hasAudio: boolean,
): string[] {
  fs.mkdirSync(variantDir, { recursive: true });

  const segmentPattern = ffmpegPath(path.join(variantDir, "segment_%03d.ts"));
  const playlistPath = ffmpegPath(path.join(variantDir, "playlist.m3u8"));

  const args = [
    "-y",
    "-i",
    ffmpegPath(inputPath),
    "-vf",
    `scale=-2:${quality.height}`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-b:v",
    quality.videoBitrate,
  ];

  if (hasAudio) {
    args.push("-c:a", "aac", "-b:a", quality.audioBitrate);
  } else {
    args.push("-an");
  }

  args.push(
    "-hls_time",
    "10",
    "-hls_playlist_type",
    "vod",
    "-hls_segment_filename",
    segmentPattern,
    playlistPath,
  );

  return args;
}

function runFfmpeg(
  args: string[],
  options: {
    totalSeconds?: number | null;
    onProgress?: (progress: ConversionProgress) => void;
  } = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpegBin = resolveFfmpegPath();
    const proc = spawn(ffmpegBin, args, { stdio: ["ignore", "pipe", "pipe"] });

    let stderr = "";
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();

      if (!options.onProgress) return;

      const currentSeconds = extractLatestTime(stderr);
      if (currentSeconds === null) return;

      const totalSeconds = options.totalSeconds ?? 0;
      const percent =
        totalSeconds > 0 ? Math.min(99, (currentSeconds / totalSeconds) * 100) : 0;

      options.onProgress({
        percent,
        currentSeconds,
        totalSeconds,
      });
    });

    proc.on("error", (err) => {
      reject(
        new Error(
          `Failed to start ffmpeg (${ffmpegBin}): ${err.message}. Set FFMPEG_PATH in .env.local to the full path of ffmpeg.exe if needed.`,
        ),
      );
    });

    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      const tail = stderr.trim().split("\n").slice(-8).join("\n");
      reject(new Error(`ffmpeg exited with code ${code}${tail ? `: ${tail}` : ""}`));
    });
  });
}

export async function convertToHls(
  inputPath: string,
  videoId: string,
  options: {
    totalSeconds?: number | null;
    sourceHeight?: number | null;
    hasAudio?: boolean;
    onProgress?: (progress: ConversionProgress) => void;
  } = {},
): Promise<string> {
  const ffmpegBin = resolveFfmpegPath();
  const outputDir = getVideoDir(videoId);
  fs.mkdirSync(outputDir, { recursive: true });

  const probe = options.hasAudio === undefined ? await probeVideoInfo(inputPath) : null;
  const hasAudio = options.hasAudio ?? probe?.hasAudio ?? false;
  const totalSeconds = options.totalSeconds ?? probe?.duration ?? null;
  const qualities = getQualitiesForSource(options.sourceHeight ?? probe?.height ?? null);
  const masterPath = path.join(outputDir, "master.m3u8");

  let lastPersistedProgress = -1;

  for (let index = 0; index < qualities.length; index += 1) {
    const quality = qualities[index];
    const variantDir = path.join(outputDir, `v${index}`);
    const args = buildVariantArgs(inputPath, variantDir, quality, hasAudio);

    await runFfmpeg(args, {
      totalSeconds,
      onProgress: options.onProgress
        ? (progress) => {
            const sliceStart = (index / qualities.length) * 100;
            const sliceSize = 100 / qualities.length;
            const overallPercent = Math.round(sliceStart + (progress.percent / 100) * sliceSize);
            if (overallPercent <= lastPersistedProgress) return;

            lastPersistedProgress = overallPercent;
            options.onProgress?.({
              percent: Math.min(99, overallPercent),
              currentSeconds: progress.currentSeconds,
              totalSeconds: progress.totalSeconds,
            });
          }
        : undefined,
    });

    const playlistPath = path.join(variantDir, "playlist.m3u8");
    if (!fs.existsSync(playlistPath)) {
      throw new Error(`ffmpeg finished but ${quality.name} playlist was not created`);
    }
  }

  writeMasterPlaylist(outputDir, qualities, hasAudio);

  if (!fs.existsSync(masterPath)) {
    throw new Error("ffmpeg finished but master.m3u8 was not created");
  }

  return masterPath;
}
