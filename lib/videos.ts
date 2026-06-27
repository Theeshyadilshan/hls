import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { convertToHls, probeVideoInfo } from "./ffmpeg";
import {
  deleteVideoById,
  getVideoById,
  insertVideo,
  listVideos,
  startVideoConversion,
  updateVideoProgress,
  updateVideoStatus,
  type VideoRecord,
} from "./db";
import {
  getHlsUrl,
  getUploadPath,
  getVideoDir,
  UPLOADS_DIR,
  VIDEOS_DIR,
} from "./paths";

function ensureDirs() {
  for (const dir of [UPLOADS_DIR, VIDEOS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export async function createVideoFromUpload(
  file: File,
): Promise<VideoRecord> {
  ensureDirs();

  const id = randomUUID();
  const title = file.name.replace(/\.[^.]+$/, "") || file.name;
  const uploadPath = getUploadPath(id, file.name);

  insertVideo({
    id,
    title,
    original_filename: file.name,
  });

  const buffer = Buffer.from(await file.arrayBuffer());
  await fs.promises.writeFile(uploadPath, buffer);

  void processVideo(id, uploadPath);

  return getVideoById(id)!;
}

async function processVideo(id: string, uploadPath: string) {
  const startedAt = Date.now();
  let lastPersistedProgress = -1;

  try {
    const probe = await probeVideoInfo(uploadPath);
    startVideoConversion(id, probe.duration);

    const hlsPath = await convertToHls(uploadPath, id, {
      totalSeconds: probe.duration,
      sourceHeight: probe.height,
      hasAudio: probe.hasAudio,
      onProgress: (progress) => {
        const rounded = Math.round(progress.percent);
        if (rounded <= lastPersistedProgress) return;

        lastPersistedProgress = rounded;
        updateVideoProgress(id, rounded);
      },
    });

    const conversionDurationSeconds = (Date.now() - startedAt) / 1000;
    updateVideoStatus(id, "ready", {
      hls_path: hlsPath,
      error_message: null,
      progress_percent: 100,
      conversion_duration_seconds: conversionDurationSeconds,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    updateVideoStatus(id, "failed", {
      error_message: message,
      conversion_duration_seconds: (Date.now() - startedAt) / 1000,
    });
  } finally {
    await fs.promises.unlink(uploadPath).catch(() => undefined);
  }
}

export function getVideos(): VideoRecord[] {
  return listVideos();
}

export function getVideo(id: string): VideoRecord | undefined {
  return getVideoById(id);
}

export async function deleteVideo(id: string): Promise<boolean> {
  const video = getVideoById(id);
  if (!video) return false;

  await fs.promises.rm(getVideoDir(id), { recursive: true, force: true }).catch(() => undefined);

  const uploads = await fs.promises.readdir(UPLOADS_DIR).catch(() => [] as string[]);
  await Promise.all(
    uploads
      .filter((file) => file.startsWith(id))
      .map((file) => fs.promises.unlink(path.join(UPLOADS_DIR, file)).catch(() => undefined)),
  );

  deleteVideoById(id);
  return true;
}

export function toPublicVideo(video: VideoRecord) {
  return {
    id: video.id,
    title: video.title,
    originalFilename: video.original_filename,
    status: video.status,
    hlsUrl: video.status === "ready" && video.hls_path ? getHlsUrl(video.id) : null,
    errorMessage: video.error_message,
    createdAt: video.created_at,
    progressPercent: video.progress_percent ?? 0,
    durationSeconds: video.duration_seconds,
    conversionStartedAt: video.conversion_started_at,
    conversionDurationSeconds: video.conversion_duration_seconds,
  };
}
