"use client";

import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";

type VideoPlayerProps = {
  src: string;
  title: string;
};

type SegmentStatus = "idle" | "loading" | "loaded" | "buffered";

type SegmentInfo = {
  sn: number;
  status: SegmentStatus;
};

type ChunkActivity = {
  totalSegments: number;
  currentLoading: number | null;
  loadedCount: number;
  bufferedCount: number;
  bufferAheadSeconds: number;
  segments: SegmentInfo[];
};

type QualityOption = {
  index: number;
  label: string;
  height: number;
};

const INITIAL_ACTIVITY: ChunkActivity = {
  totalSegments: 0,
  currentLoading: null,
  loadedCount: 0,
  bufferedCount: 0,
  bufferAheadSeconds: 0,
  segments: [],
};

const STATUS_RANK: Record<SegmentStatus, number> = {
  idle: 0,
  loading: 1,
  loaded: 2,
  buffered: 3,
};

function formatSeconds(seconds: number) {
  return `${seconds.toFixed(1)}s`;
}

function formatQualityLabel(height: number) {
  return `${height}p`;
}

export function VideoPlayer({ src, title }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [activity, setActivity] = useState<ChunkActivity>(INITIAL_ACTIVITY);
  const [nativePlayback, setNativePlayback] = useState(false);
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [selectedQuality, setSelectedQuality] = useState("-1");

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    setActivity(INITIAL_ACTIVITY);
    setNativePlayback(false);
    setQualities([]);
    setSelectedQuality("-1");
    hlsRef.current = null;

    if (Hls.isSupported()) {
      const hls = new Hls();
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(video);

      const segmentMap = new Map<number, SegmentStatus>();
      let trackedLevel = -1;
      let totalSegments = 0;

      function getPlaybackLevel() {
        return hls.loadLevel >= 0 ? hls.loadLevel : hls.currentLevel;
      }

      function isRangeBuffered(start: number, end: number) {
        if (!video) return false;

        for (let index = 0; index < video.buffered.length; index += 1) {
          const bufferStart = video.buffered.start(index);
          const bufferEnd = video.buffered.end(index);
          if (bufferStart <= start + 0.1 && bufferEnd >= end - 0.1) {
            return true;
          }
        }

        return false;
      }

      function syncBufferedFromMedia() {
        if (trackedLevel < 0) return;

        const fragments = hls.levels[trackedLevel]?.details?.fragments;
        if (!fragments) return;

        for (const fragment of fragments) {
          if (typeof fragment.sn !== "number") continue;

          const end = fragment.start + fragment.duration;
          const current = segmentMap.get(fragment.sn) ?? "idle";
          const inBuffer = isRangeBuffered(fragment.start, end);

          if (inBuffer) {
            segmentMap.set(fragment.sn, "buffered");
          } else if (current === "buffered") {
            segmentMap.set(fragment.sn, "loaded");
          }
        }
      }

      function pushActivity() {
        syncBufferedFromMedia();

        const segments = Array.from({ length: totalSegments }, (_, index) => ({
          sn: index,
          status: segmentMap.get(index) ?? "idle",
        }));

        setActivity({
          totalSegments,
          currentLoading: segments.find((segment) => segment.status === "loading")?.sn ?? null,
          loadedCount: segments.filter((segment) =>
            ["loaded", "buffered"].includes(segment.status),
          ).length,
          bufferedCount: segments.filter((segment) => segment.status === "buffered").length,
          bufferAheadSeconds: getBufferAhead(video),
          segments,
        });
      }

      function resetForLevel(level: number) {
        trackedLevel = level;
        segmentMap.clear();
        totalSegments = hls.levels[level]?.details?.fragments?.length ?? 0;
        syncBufferedFromMedia();
        pushActivity();
      }

      function ensureTrackingLevel(level: number | undefined) {
        if (level === undefined || level < 0) return false;
        if (level !== getPlaybackLevel()) return false;
        if (trackedLevel !== level) {
          resetForLevel(level);
        }
        return true;
      }

      function updateSegment(sn: number, status: SegmentStatus) {
        const current = segmentMap.get(sn) ?? "idle";
        if (STATUS_RANK[status] <= STATUS_RANK[current]) return;

        segmentMap.set(sn, status);
        pushActivity();
      }

      function onManifestParsed() {
        const options = hls.levels
          .map((level, index) => ({
            index,
            label: level.height ? formatQualityLabel(level.height) : `Level ${index + 1}`,
            height: level.height,
          }))
          .sort((a, b) => a.height - b.height);

        setQualities(options);
        setSelectedQuality(hls.currentLevel >= 0 ? String(hls.currentLevel) : "auto");

        const level = getPlaybackLevel();
        if (level >= 0) {
          resetForLevel(level);
        }
      }

      function onLevelSwitched(_event: string, data: { level: number }) {
        setSelectedQuality(String(data.level));
        resetForLevel(data.level);
      }

      function onLevelLoaded(
        _event: string,
        data: { level?: number; details?: { fragments?: unknown[] } },
      ) {
        if (data.level === undefined || !ensureTrackingLevel(data.level)) return;

        const total = data.details?.fragments?.length ?? 0;
        if (total > 0) {
          totalSegments = total;
          pushActivity();
        }
      }

      function getFragmentSn(frag?: { sn?: number | "initSegment"; level?: number }) {
        if (!ensureTrackingLevel(frag?.level)) return null;
        const sn = frag?.sn;
        return typeof sn === "number" ? sn : null;
      }

      function onFragLoading(_event: string, data: { frag?: { sn?: number | "initSegment"; level?: number } }) {
        const sn = getFragmentSn(data.frag);
        if (sn === null) return;
        updateSegment(sn, "loading");
      }

      function onFragLoaded(_event: string, data: { frag?: { sn?: number | "initSegment"; level?: number } }) {
        const sn = getFragmentSn(data.frag);
        if (sn === null) return;
        updateSegment(sn, "loaded");
      }

      function onFragBuffered(_event: string, data: { frag?: { sn?: number | "initSegment"; level?: number } }) {
        const sn = getFragmentSn(data.frag);
        if (sn === null) return;
        updateSegment(sn, "buffered");
      }

      function onTimeUpdate() {
        pushActivity();
      }

      function onSeeking() {
        pushActivity();
      }

      hls.on(Hls.Events.MANIFEST_PARSED, onManifestParsed);
      hls.on(Hls.Events.LEVEL_SWITCHED, onLevelSwitched);
      hls.on(Hls.Events.LEVEL_LOADED, onLevelLoaded);
      hls.on(Hls.Events.FRAG_LOADING, onFragLoading);
      hls.on(Hls.Events.FRAG_LOADED, onFragLoaded);
      hls.on(Hls.Events.FRAG_BUFFERED, onFragBuffered);
      video.addEventListener("timeupdate", onTimeUpdate);
      video.addEventListener("progress", onTimeUpdate);
      video.addEventListener("seeking", onSeeking);

      return () => {
        hls.off(Hls.Events.MANIFEST_PARSED, onManifestParsed);
        hls.off(Hls.Events.LEVEL_SWITCHED, onLevelSwitched);
        hls.off(Hls.Events.LEVEL_LOADED, onLevelLoaded);
        hls.off(Hls.Events.FRAG_LOADING, onFragLoading);
        hls.off(Hls.Events.FRAG_LOADED, onFragLoaded);
        hls.off(Hls.Events.FRAG_BUFFERED, onFragBuffered);
        video.removeEventListener("timeupdate", onTimeUpdate);
        video.removeEventListener("progress", onTimeUpdate);
        video.removeEventListener("seeking", onSeeking);
        hls.destroy();
        hlsRef.current = null;
      };
    }

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
      setNativePlayback(true);
    }
  }, [src]);

  function handleQualityChange(value: string) {
    setSelectedQuality(value);

    const hls = hlsRef.current;
    if (!hls) return;

    hls.currentLevel = value === "auto" ? -1 : Number(value);
  }

  const visibleSegments = activity.segments;
  const currentQualityLabel =
    selectedQuality === "-1" || selectedQuality === "auto"
      ? "Auto"
      : qualities.find((quality) => String(quality.index) === selectedQuality)?.label ?? "Auto";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-zinc-600 dark:text-zinc-400">
          Quality: <span className="font-medium text-zinc-900 dark:text-zinc-100">{currentQualityLabel}</span>
        </div>
        {qualities.length > 0 ? (
          <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <span className="sr-only">Video quality</span>
            <select
              value={selectedQuality === "-1" ? "auto" : selectedQuality}
              onChange={(event) => handleQualityChange(event.target.value)}
              className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            >
              <option value="auto">Auto</option>
              {qualities.map((quality) => (
                <option key={quality.index} value={String(quality.index)}>
                  {quality.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div className="relative overflow-hidden rounded-lg bg-black">
        <video
          ref={videoRef}
          controls
          playsInline
          className="w-full"
          aria-label={title}
        />
      </div>

      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            HLS chunk activity
          </h3>
          {activity.currentLoading !== null ? (
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-200">
              Loading segment {activity.currentLoading + 1}
            </span>
          ) : (
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
              Idle
            </span>
          )}
        </div>

        {nativePlayback ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Native HLS playback is active. Quality selection and per-chunk loading details are
            only available with hls.js in this browser.
          </p>
        ) : activity.totalSegments === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Waiting for playlist and first chunks...
          </p>
        ) : (
          <>
            <div className="mb-3 grid grid-cols-2 gap-3 text-xs text-zinc-600 dark:text-zinc-400 sm:grid-cols-4">
              <div>
                <div className="text-zinc-500">Total chunks</div>
                <div className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                  {activity.totalSegments}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Loaded</div>
                <div className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                  {activity.loadedCount}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Buffered</div>
                <div className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                  {activity.bufferedCount}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Buffer ahead</div>
                <div className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">
                  {formatSeconds(activity.bufferAheadSeconds)}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs text-zinc-500">
                All chunks for {currentQualityLabel} ({activity.totalSegments})
              </div>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-zinc-200 bg-white p-2 dark:border-zinc-700 dark:bg-zinc-950">
                <div className="flex flex-wrap gap-1.5">
                  {visibleSegments.map((segment) => (
                    <div
                      key={segment.sn}
                      title={`Segment ${segment.sn + 1}: ${segment.status}`}
                      className={`flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-[11px] font-medium transition-colors ${segmentClass(segment.status, segment.sn === activity.currentLoading)}`}
                    >
                      {segment.sn + 1}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-zinc-500">
              <Legend color="bg-zinc-300 dark:bg-zinc-700" label="Pending" />
              <Legend color="bg-amber-400 animate-pulse" label="Loading" />
              <Legend color="bg-sky-500" label="Loaded" />
              <Legend color="bg-emerald-500" label="Buffered" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function getBufferAhead(video: HTMLVideoElement | null) {
  if (!video || video.buffered.length === 0) return 0;

  const currentTime = video.currentTime;
  for (let index = 0; index < video.buffered.length; index += 1) {
    const start = video.buffered.start(index);
    const end = video.buffered.end(index);
    if (currentTime >= start && currentTime <= end) {
      return Math.max(0, end - currentTime);
    }
  }

  return 0;
}

function segmentClass(status: SegmentStatus, isCurrent: boolean) {
  if (status === "loading" || isCurrent) {
    return "bg-amber-400 text-amber-950 animate-pulse";
  }

  if (status === "loaded") {
    return "bg-sky-500 text-white";
  }

  if (status === "buffered") {
    return "bg-emerald-500 text-white";
  }

  return "bg-zinc-300 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200";
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-sm ${color}`} />
      {label}
    </span>
  );
}
