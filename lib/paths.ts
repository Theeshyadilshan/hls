import path from "path";
import fs from "fs";

export const ROOT_DIR = process.cwd();
export const DATA_DIR = path.join(ROOT_DIR, "data");
export const DB_PATH = path.join(DATA_DIR, "videos.db");
export const UPLOADS_DIR = path.join(ROOT_DIR, "uploads");
export const VIDEOS_DIR = path.join(ROOT_DIR, "videos");

export function getVideoDir(id: string) {
  return path.join(VIDEOS_DIR, id);
}

export function getUploadPath(id: string, filename: string) {
  const ext = path.extname(filename);
  return path.join(UPLOADS_DIR, `${id}${ext}`);
}

export function getHlsPlaylistPath(id: string) {
  const dir = getVideoDir(id);
  const masterPath = path.join(dir, "master.m3u8");
  if (fs.existsSync(masterPath)) {
    return masterPath;
  }
  return path.join(dir, "playlist.m3u8");
}

export function getHlsUrl(id: string) {
  const dir = getVideoDir(id);
  if (fs.existsSync(path.join(dir, "master.m3u8"))) {
    return `/videos/${id}/master.m3u8`;
  }
  return `/videos/${id}/playlist.m3u8`;
}
