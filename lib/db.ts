import Database from "better-sqlite3";
import fs from "fs";
import { DATA_DIR, DB_PATH } from "./paths";

export type VideoStatus = "processing" | "ready" | "failed";

export type VideoRecord = {
  id: string;
  title: string;
  original_filename: string;
  status: VideoStatus;
  hls_path: string | null;
  error_message: string | null;
  created_at: string;
  progress_percent: number;
  duration_seconds: number | null;
  conversion_started_at: string | null;
  conversion_duration_seconds: number | null;
};

let db: Database.Database | null = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function migrate(db: Database.Database) {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(videos)").all() as { name: string }[]).map(
      (column) => column.name,
    ),
  );

  if (!columns.has("progress_percent")) {
    db.exec("ALTER TABLE videos ADD COLUMN progress_percent INTEGER NOT NULL DEFAULT 0");
  }
  if (!columns.has("duration_seconds")) {
    db.exec("ALTER TABLE videos ADD COLUMN duration_seconds REAL");
  }
  if (!columns.has("conversion_started_at")) {
    db.exec("ALTER TABLE videos ADD COLUMN conversion_started_at TEXT");
  }
  if (!columns.has("conversion_duration_seconds")) {
    db.exec("ALTER TABLE videos ADD COLUMN conversion_duration_seconds REAL");
  }
}

export function getDb() {
  if (!db) {
    ensureDataDir();
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    db.exec(`
      CREATE TABLE IF NOT EXISTS videos (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        original_filename TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'processing',
        hls_path TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        progress_percent INTEGER NOT NULL DEFAULT 0,
        duration_seconds REAL,
        conversion_started_at TEXT,
        conversion_duration_seconds REAL
      )
    `);
    migrate(db);
  }
  return db;
}

export function insertVideo(record: {
  id: string;
  title: string;
  original_filename: string;
}) {
  getDb()
    .prepare(
      `INSERT INTO videos (id, title, original_filename, status)
       VALUES (@id, @title, @original_filename, 'processing')`,
    )
    .run(record);
}

export function startVideoConversion(id: string, durationSeconds: number | null) {
  getDb()
    .prepare(
      `UPDATE videos
       SET progress_percent = 0,
           duration_seconds = @duration_seconds,
           conversion_started_at = datetime('now'),
           conversion_duration_seconds = NULL
       WHERE id = @id`,
    )
    .run({ id, duration_seconds: durationSeconds });
}

export function updateVideoProgress(id: string, progressPercent: number) {
  getDb()
    .prepare(
      `UPDATE videos
       SET progress_percent = @progress_percent
       WHERE id = @id`,
    )
    .run({
      id,
      progress_percent: Math.min(99, Math.max(0, Math.round(progressPercent))),
    });
}

export function updateVideoStatus(
  id: string,
  status: VideoStatus,
  updates: {
    hls_path?: string | null;
    error_message?: string | null;
    progress_percent?: number;
    conversion_duration_seconds?: number | null;
  } = {},
) {
  getDb()
    .prepare(
      `UPDATE videos
       SET status = @status,
           hls_path = COALESCE(@hls_path, hls_path),
           error_message = @error_message,
           progress_percent = COALESCE(@progress_percent, progress_percent),
           conversion_duration_seconds = COALESCE(@conversion_duration_seconds, conversion_duration_seconds)
       WHERE id = @id`,
    )
    .run({
      id,
      status,
      hls_path: updates.hls_path ?? null,
      error_message: updates.error_message ?? null,
      progress_percent: updates.progress_percent ?? null,
      conversion_duration_seconds: updates.conversion_duration_seconds ?? null,
    });
}

export function getVideoById(id: string): VideoRecord | undefined {
  return getDb()
    .prepare("SELECT * FROM videos WHERE id = @id")
    .get({ id }) as VideoRecord | undefined;
}

export function listVideos(): VideoRecord[] {
  return getDb()
    .prepare("SELECT * FROM videos ORDER BY created_at DESC")
    .all() as VideoRecord[];
}

export function deleteVideoById(id: string) {
  getDb().prepare("DELETE FROM videos WHERE id = @id").run({ id });
}
