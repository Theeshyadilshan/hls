"use client";

import { useCallback, useEffect, useState } from "react";
import { ProgressBar } from "./ProgressBar";
import { VideoPlayer } from "./VideoPlayer";

type Video = {
  id: string;
  title: string;
  originalFilename: string;
  status: "processing" | "ready" | "failed";
  hlsUrl: string | null;
  errorMessage: string | null;
  createdAt: string;
  progressPercent: number;
  durationSeconds: number | null;
  conversionStartedAt: string | null;
  conversionDurationSeconds: number | null;
};

type UploadPhase = "idle" | "uploading" | "processing" | "completed";

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0s";
  if (seconds < 60) return `${Math.round(seconds)}s`;

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  if (minutes < 60) return `${minutes}m ${remainingSeconds}s`;

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m ${remainingSeconds}s`;
}

function estimateRemainingSeconds(
  conversionStartedAt: string | null,
  progressPercent: number,
) {
  if (!conversionStartedAt || progressPercent <= 0 || progressPercent >= 100) {
    return null;
  }

  const elapsedSeconds = (Date.now() - new Date(conversionStartedAt).getTime()) / 1000;
  if (elapsedSeconds <= 0) return null;

  return elapsedSeconds * (100 / progressPercent - 1);
}

function uploadVideo(
  file: File,
  onProgress: (loaded: number, total: number) => void,
): Promise<{ video?: Video; error?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const body = new FormData();
    body.append("file", file);

    xhr.open("POST", "/api/videos");
    xhr.responseType = "json";

    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded, event.total);
      }
    });

    xhr.addEventListener("load", () => {
      const data = xhr.response as { video?: Video; error?: string } | null;
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data ?? {});
        return;
      }

      resolve({ error: data?.error ?? "Upload failed" });
    });

    xhr.addEventListener("error", () => {
      reject(new Error("Network error during upload"));
    });

    xhr.send(body);
  });
}

function ConversionProgressPanel({
  video,
  tick,
}: {
  video: Video | null;
  tick: number;
}) {
  const progress = video?.progressPercent ?? 0;
  const remaining = estimateRemainingSeconds(
    video?.conversionStartedAt ?? null,
    progress,
  );

  void tick;

  const label =
    progress > 0
      ? `Converting to HLS... ${progress}%${
          remaining !== null ? ` · ~${formatDuration(remaining)} left` : ""
        }`
      : "Converting to HLS with ffmpeg...";

  return (
    <div className="w-full max-w-md space-y-2">
      <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{label}</p>
      <ProgressBar
        value={progress > 0 ? progress : 0}
        indeterminate={progress === 0}
        label={progress > 0 ? `${progress}% complete` : "Starting conversion"}
      />
    </div>
  );
}

export function VideoLibrary() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>("idle");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadLoaded, setUploadLoaded] = useState(0);
  const [uploadTotal, setUploadTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [completionMessage, setCompletionMessage] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const loadVideos = useCallback(async () => {
    const response = await fetch("/api/videos");
    if (!response.ok) return;
    const data = (await response.json()) as { videos: Video[] };
    setVideos(data.videos);
    setSelectedId((current) => current ?? data.videos[0]?.id ?? null);
    return data.videos;
  }, []);

  useEffect(() => {
    void loadVideos();
  }, [loadVideos]);

  useEffect(() => {
    const hasProcessing = videos.some((video) => video.status === "processing");
    if (!hasProcessing) {
      return;
    }

    const poll = setInterval(() => {
      void loadVideos();
    }, 1000);

    const countdown = setInterval(() => {
      setTick((current) => current + 1);
    }, 1000);

    return () => {
      clearInterval(poll);
      clearInterval(countdown);
    };
  }, [videos, loadVideos]);

  useEffect(() => {
    const selected = videos.find((video) => video.id === selectedId);
    if (
      uploadPhase === "processing" &&
      selected?.status === "ready" &&
      selected.conversionDurationSeconds !== null
    ) {
      setUploadPhase("completed");
      setCompletionMessage(
        `Conversion finished in ${formatDuration(selected.conversionDurationSeconds)}`,
      );
    }
  }, [videos, selectedId, uploadPhase]);

  useEffect(() => {
    if (!completionMessage) return;

    const timeout = setTimeout(() => {
      setCompletionMessage(null);
      setUploadPhase("idle");
    }, 8000);

    return () => clearTimeout(timeout);
  }, [completionMessage]);

  async function handleDelete(id: string) {
    const video = videos.find((item) => item.id === id);
    if (!video) return;

    const confirmed = window.confirm(`Delete "${video.title}"? This cannot be undone.`);
    if (!confirmed) return;

    setDeletingId(id);
    setError(null);

    try {
      const response = await fetch(`/api/videos/${id}`, { method: "DELETE" });
      const data = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(data.error ?? "Delete failed");
      }

      if (selectedId === id) {
        setSelectedId(null);
        setUploadPhase("idle");
        setCompletionMessage(null);
      }

      await loadVideos();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleUpload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCompletionMessage(null);
    setUploadProgress(0);
    setUploadLoaded(0);
    setUploadTotal(0);

    const form = event.currentTarget;
    const fileInput = form.elements.namedItem("file") as HTMLInputElement;
    const file = fileInput.files?.[0];

    if (!file) {
      setError("Choose a video file first.");
      return;
    }

    setUploadPhase("uploading");
    setUploadTotal(file.size);
    setSelectedId(null);

    try {
      const result = await uploadVideo(file, (loaded, total) => {
        setUploadLoaded(loaded);
        setUploadTotal(total);
        setUploadProgress(total > 0 ? Math.round((loaded / total) * 100) : 0);
      });

      if (result.error) {
        throw new Error(result.error);
      }

      fileInput.value = "";
      setUploadProgress(100);
      setSelectedId(result.video?.id ?? null);
      setUploadPhase("processing");
      await loadVideos();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
      setUploadPhase("idle");
      setUploadProgress(0);
    }
  }

  const selected = videos.find((video) => video.id === selectedId) ?? null;
  const isUploading = uploadPhase === "uploading";
  const isProcessing =
    uploadPhase === "processing" || selected?.status === "processing";
  const showPlayer =
    !isUploading &&
    !isProcessing &&
    uploadPhase !== "completed" &&
    selected?.status === "ready" &&
    Boolean(selected.hlsUrl);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-6 py-10">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          HLS Video Library
        </h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Upload a video, convert it to HLS with ffmpeg, and stream it from the local
          videos folder.
        </p>
      </header>

      <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
        <form onSubmit={handleUpload} className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <label className="flex flex-1 flex-col gap-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Video file
            <input
              type="file"
              name="file"
              accept="video/*"
              disabled={isUploading || isProcessing}
              className="block w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 file:mr-4 file:rounded-md file:border-0 file:bg-zinc-900 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:file:bg-zinc-100 dark:file:text-zinc-900"
            />
          </label>
          <button
            type="submit"
            disabled={isUploading || isProcessing}
            className="rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            {isUploading ? "Uploading..." : isProcessing ? "Converting..." : "Upload & Convert"}
          </button>
        </form>

        {isUploading ? (
          <div className="mt-4 space-y-2">
            <ProgressBar
              value={uploadProgress}
              label={`Uploading ${formatBytes(uploadLoaded)} / ${formatBytes(uploadTotal)}`}
            />
          </div>
        ) : null}

        {isProcessing && !isUploading ? (
          <div className="mt-4">
            <ConversionProgressPanel video={selected} tick={tick} />
          </div>
        ) : null}

        {completionMessage ? (
          <p className="mt-4 text-sm font-medium text-emerald-700 dark:text-emerald-300">
            {completionMessage}
          </p>
        ) : null}

        {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          {showPlayer && selected?.hlsUrl ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-medium text-zinc-900 dark:text-zinc-100">
                    {selected.title}
                  </h2>
                  {selected.conversionDurationSeconds !== null ? (
                    <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
                      Converted in {formatDuration(selected.conversionDurationSeconds)}
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(selected.id)}
                  disabled={deletingId === selected.id}
                  className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950"
                >
                  {deletingId === selected.id ? "Deleting..." : "Delete"}
                </button>
              </div>
              <VideoPlayer src={selected.hlsUrl} title={selected.title} />
            </div>
          ) : (
            <div className="flex aspect-video flex-col items-center justify-center gap-4 rounded-lg bg-zinc-100 px-6 text-center dark:bg-zinc-900">
              {isUploading ? (
                <div className="w-full max-w-md space-y-2">
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    Uploading video...
                  </p>
                  <ProgressBar
                    value={uploadProgress}
                    label={`${formatBytes(uploadLoaded)} / ${formatBytes(uploadTotal)}`}
                  />
                </div>
              ) : isProcessing ? (
                <ConversionProgressPanel video={selected} tick={tick} />
              ) : uploadPhase === "completed" && completionMessage ? (
                <p className="text-sm font-medium text-emerald-700 dark:text-emerald-300">
                  {completionMessage}
                </p>
              ) : selected?.status === "failed" ? (
                <p className="text-sm text-red-600">
                  {selected.errorMessage ?? "Conversion failed"}
                </p>
              ) : (
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  Upload a video to get started
                </p>
              )}
            </div>
          )}
        </section>

        <aside className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-zinc-500">
            Library
          </h2>
          {videos.length === 0 ? (
            <p className="text-sm text-zinc-500">No videos yet.</p>
          ) : (
            <ul className="space-y-2">
              {videos.map((video) => (
                <li key={video.id} className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedId(video.id)}
                    className={`min-w-0 flex-1 rounded-lg border px-3 py-3 text-left transition ${
                      selectedId === video.id
                        ? "border-zinc-900 bg-zinc-50 dark:border-zinc-100 dark:bg-zinc-900"
                        : "border-transparent hover:border-zinc-200 hover:bg-zinc-50 dark:hover:border-zinc-800 dark:hover:bg-zinc-900"
                    }`}
                  >
                    <div className="font-medium text-zinc-900 dark:text-zinc-100">
                      {video.title}
                    </div>
                    <div className="mt-1 text-xs text-zinc-500">{video.originalFilename}</div>
                    <div className="mt-2 flex items-center gap-2 text-xs capitalize text-zinc-600 dark:text-zinc-400">
                      <span>
                        {video.status === "processing"
                          ? `processing ${video.progressPercent}%`
                          : video.status}
                      </span>
                      {video.status === "processing" ? (
                        <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
                      ) : null}
                    </div>
                    {video.status === "ready" && video.conversionDurationSeconds !== null ? (
                      <div className="mt-1 text-[11px] text-zinc-500">
                        Converted in {formatDuration(video.conversionDurationSeconds)}
                      </div>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(video.id)}
                    disabled={deletingId === video.id}
                    aria-label={`Delete ${video.title}`}
                    className="rounded-lg border border-red-200 px-3 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950"
                  >
                    {deletingId === video.id ? "..." : "Delete"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
