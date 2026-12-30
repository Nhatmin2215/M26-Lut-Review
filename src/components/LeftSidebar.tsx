import React, { useCallback, useEffect, useRef, useState } from "react";
import { Film, Layers, FolderSearch, X, List, LayoutGrid } from "lucide-react";
import { FileItem } from "../types";
import { getFolderShortName } from "../utils/timeFormat";
import { getVideoThumbnail, toAssetUrl } from "../services/tauriCommands";

type VideoViewMode = "list" | "grid";

const VIDEO_VIEW_MODE_KEY = "lutStudio.videoViewMode";
const MAX_VIDEO_THUMB_CACHE = 80;
const MAX_VIDEO_THUMB_WORKERS = 3;

function detectImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return "image/jpeg";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  return "image/png";
}

/** Fallback: captures 1 compact 160x90 JPEG frame via an offscreen <video> when OS thumbnail is unavailable */
function captureVideoFrameFallback(filePath: string): Promise<string | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.crossOrigin = "anonymous";

    let settled = false;
    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onloadeddata = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute("src");
      video.load();
      resolve(result);
    };

    const timer = window.setTimeout(() => finish(null), 1500);

    const drawFrame = () => {
      if (video.videoWidth === 0 || video.videoHeight === 0) {
        finish(null);
        return;
      }
      const canvas = document.createElement("canvas");
      const targetW = 160;
      const targetH = 90;
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        finish(null);
        return;
      }
      ctx.fillStyle = "#0a0b0e";
      ctx.fillRect(0, 0, targetW, targetH);

      const srcAspect = video.videoWidth / video.videoHeight;
      const dstAspect = targetW / targetH;
      let drawW = targetW;
      let drawH = targetH;
      let ox = 0;
      let oy = 0;
      if (srcAspect > dstAspect) {
        drawH = targetW / srcAspect;
        oy = (targetH - drawH) * 0.5;
      } else {
        drawW = targetH * srcAspect;
        ox = (targetW - drawW) * 0.5;
      }
      ctx.drawImage(video, ox, oy, drawW, drawH);
      canvas.toBlob(
        (blob) => {
          if (blob) {
            finish(URL.createObjectURL(blob));
          } else {
            finish(null);
          }
        },
        "image/jpeg",
        0.72
      );
    };

    video.onerror = () => finish(null);
    video.onloadedmetadata = () => {
      const targetTime =
        Number.isFinite(video.duration) && video.duration > 0.2
          ? Math.min(1.0, video.duration * 0.1)
          : 0;
      if (targetTime > 0) {
        video.onseeked = drawFrame;
        try {
          video.currentTime = targetTime;
        } catch {
          drawFrame();
        }
      } else {
        video.onloadeddata = drawFrame;
      }
    };

    video.src = toAssetUrl(filePath);
  });
}

interface LeftSidebarProps {
  videoFolder: string | null;
  delogLutFolder: string | null;
  videos: FileItem[];
  delogLuts: FileItem[];
  activeVideoPath: string | null;
  activeDelogLutPath: string | null;
  onPickVideoFolder: () => void;
  onPickDelogLutFolder: () => void;
  onSelectVideo: (item: FileItem) => void;
  onSelectDelogLut: (item: FileItem | null) => void;
  onOpenLutContextMenu: (e: React.MouseEvent, item: FileItem) => void;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  videoFolder,
  delogLutFolder,
  videos,
  delogLuts,
  activeVideoPath,
  activeDelogLutPath,
  onPickVideoFolder,
  onPickDelogLutFolder,
  onSelectVideo,
  onSelectDelogLut,
  onOpenLutContextMenu,
}) => {
  const [videoViewMode, setVideoViewMode] = useState<VideoViewMode>(() => {
    try {
      return localStorage.getItem(VIDEO_VIEW_MODE_KEY) === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  const [videoThumbs, setVideoThumbs] = useState<Record<string, string | "failed">>({});

  const videoScrollRef = useRef<HTMLDivElement>(null);
  const videoItemNodesRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const visibleVideoPathsRef = useRef<Set<string>>(new Set());
  const thumbUrlCacheRef = useRef<Map<string, string>>(new Map());
  const thumbRequestedRef = useRef<Set<string>>(new Set());
  const thumbQueueRef = useRef<string[]>([]);
  const activeWorkersRef = useRef<number>(0);
  const thumbJobEpochRef = useRef<number>(0);

  const handleChangeViewMode = useCallback((mode: VideoViewMode) => {
    setVideoViewMode(mode);
    try {
      localStorage.setItem(VIDEO_VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const revokeAllThumbUrls = useCallback(() => {
    for (const url of thumbUrlCacheRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    thumbUrlCacheRef.current.clear();
  }, []);

  // Flush video thumbnail cache & abort pending jobs when switching Video Folder or unmounting
  useEffect(() => {
    thumbJobEpochRef.current += 1;
    thumbQueueRef.current = [];
    thumbRequestedRef.current.clear();
    visibleVideoPathsRef.current.clear();
    activeWorkersRef.current = 0;
    revokeAllThumbUrls();
    setVideoThumbs({});
  }, [videoFolder, revokeAllThumbUrls]);

  useEffect(() => {
    return () => {
      thumbJobEpochRef.current += 1;
      revokeAllThumbUrls();
    };
  }, [revokeAllThumbUrls]);

  const storeBoundedThumbUrl = useCallback((path: string, objectUrl: string) => {
    const cache = thumbUrlCacheRef.current;
    const existing = cache.get(path);
    if (existing && existing !== objectUrl) {
      URL.revokeObjectURL(existing);
      cache.delete(path);
    }
    const evictedPaths: string[] = [];
    while (cache.size >= MAX_VIDEO_THUMB_CACHE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestUrl = cache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      cache.delete(oldestKey);
      thumbRequestedRef.current.delete(oldestKey);
      evictedPaths.push(oldestKey);
    }
    cache.set(path, objectUrl);

    setVideoThumbs((prev) => {
      const next = { ...prev, [path]: objectUrl };
      for (const evicted of evictedPaths) {
        delete next[evicted];
      }
      return next;
    });
  }, []);

  const popNextVisibleVideoPath = useCallback((): string | undefined => {
    const queue = thumbQueueRef.current;
    const visible = visibleVideoPathsRef.current;

    // Pick the first item that is still visible in the viewport; drop scrolled-away items
    while (queue.length > 0) {
      const candidate = queue.shift();
      if (!candidate) return undefined;
      if (visible.has(candidate)) {
        return candidate;
      }
      // Scrolled out of view before processing — allow re-queuing if user scrolls back
      thumbRequestedRef.current.delete(candidate);
    }
    return undefined;
  }, []);

  const drainVideoThumbQueue = useCallback(() => {
    const epoch = thumbJobEpochRef.current;

    const spawnWorker = async () => {
      activeWorkersRef.current += 1;
      try {
        while (thumbJobEpochRef.current === epoch) {
          const filePath = popNextVisibleVideoPath();
          if (!filePath) break;

          let thumbUrl: string | null = null;
          try {
            // 1. Primary: Rust OS shell thumbnail -> bundled FFmpeg fast-seek JPEG fallback
            const rawBuf = await getVideoThumbnail(filePath);
            if (thumbJobEpochRef.current !== epoch) return;
            const bytes = new Uint8Array(rawBuf);
            if (bytes.byteLength > 0) {
              const blob = new Blob([bytes], { type: detectImageMime(bytes) });
              thumbUrl = URL.createObjectURL(blob);
            }
          } catch {
            // 2. Last-resort fallback: Offscreen <video> frame capture
            if (thumbJobEpochRef.current !== epoch) return;
            thumbUrl = await captureVideoFrameFallback(filePath);
          }

          if (thumbJobEpochRef.current !== epoch) {
            if (thumbUrl) URL.revokeObjectURL(thumbUrl);
            return;
          }

          if (thumbUrl) {
            storeBoundedThumbUrl(filePath, thumbUrl);
          } else {
            setVideoThumbs((prev) => ({ ...prev, [filePath]: "failed" }));
          }
        }
      } finally {
        if (thumbJobEpochRef.current === epoch) {
          activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
        }
      }
    };

    while (
      activeWorkersRef.current < MAX_VIDEO_THUMB_WORKERS &&
      thumbQueueRef.current.length > 0
    ) {
      void spawnWorker();
    }
  }, [popNextVisibleVideoPath, storeBoundedThumbUrl]);

  // Lazy-load video thumbnails ONLY when in Grid mode and card is within viewport
  useEffect(() => {
    if (videoViewMode !== "grid" || videos.length === 0) {
      visibleVideoPathsRef.current.clear();
      return;
    }
    const root = videoScrollRef.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let added = false;
        for (const entry of entries) {
          const path = (entry.target as HTMLElement).dataset.videoPath;
          if (!path) continue;
          if (entry.isIntersecting) {
            visibleVideoPathsRef.current.add(path);
            if (!thumbRequestedRef.current.has(path)) {
              thumbRequestedRef.current.add(path);
              thumbQueueRef.current.push(path);
              added = true;
            }
          } else {
            visibleVideoPathsRef.current.delete(path);
          }
        }
        if (added) {
          drainVideoThumbQueue();
        }
      },
      {
        root,
        rootMargin: "120px 0px",
        threshold: 0.01,
      }
    );

    visibleVideoPathsRef.current.clear();
    for (const vid of videos) {
      const node = videoItemNodesRef.current.get(vid.path);
      if (node) observer.observe(node);
    }

    return () => observer.disconnect();
  }, [videoViewMode, videos, drainVideoThumbQueue]);

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-[#242832] bg-[#14161b]">
      <div className="flex h-8 items-center justify-between border-b border-[#242832] bg-[#181b22] px-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9ca3b5]">
          Media &amp; LUT Pools
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col divide-y divide-[#242832]">
        {/* Section 1: Video Folder -> Track 1 */}
        <section className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between bg-[#171a21] px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Film className="h-3.5 w-3.5 shrink-0 text-blue-400" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-[#e2e4e9]">Video Folder</span>
                  <span className="rounded bg-blue-500/15 px-1.5 py-0.2 text-[10px] font-medium text-blue-300">
                    {videos.length}
                  </span>
                </div>
                <p
                  className="truncate text-[10px] text-[#788094]"
                  title={videoFolder ?? "No folder selected"}
                >
                  {getFolderShortName(videoFolder)}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <div className="flex items-center rounded border border-[#2f3543] bg-[#181b23] p-0.5">
                <button
                  type="button"
                  onClick={() => handleChangeViewMode("list")}
                  title="List view (File names)"
                  className={`rounded p-0.5 transition-colors ${
                    videoViewMode === "list"
                      ? "bg-blue-500/25 text-blue-300"
                      : "text-[#7c8498] hover:text-white"
                  }`}
                >
                  <List className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeViewMode("grid")}
                  title="Grid view (Video thumbnails)"
                  className={`rounded p-0.5 transition-colors ${
                    videoViewMode === "grid"
                      ? "bg-blue-500/25 text-blue-300"
                      : "text-[#7c8498] hover:text-white"
                  }`}
                >
                  <LayoutGrid className="h-3 w-3" />
                </button>
              </div>
              <button
                type="button"
                onClick={onPickVideoFolder}
                title="Select Video Folder (.mp4, .mov, .mkv)"
                className="flex shrink-0 items-center gap-1 rounded border border-[#2f3543] bg-[#20242e] px-2 py-1 text-[11px] font-medium text-[#d1d5df] transition-colors hover:border-blue-500/60 hover:bg-[#272c38] hover:text-white"
              >
                <FolderSearch className="h-3 w-3 text-blue-400" />
                <span>Browse</span>
              </button>
            </div>
          </div>

          <div ref={videoScrollRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1">
            {videos.length === 0 ? (
              <div className="flex h-full items-center justify-center px-3 text-center text-[11px] text-[#5e6577]">
                Pick a folder containing .mp4, .mov, or .mkv clips
              </div>
            ) : videoViewMode === "list" ? (
              videos.map((vid) => {
                const isActive = activeVideoPath === vid.path;
                return (
                  <button
                    key={vid.path}
                    type="button"
                    onClick={() => onSelectVideo(vid)}
                    onContextMenu={(e) => onOpenLutContextMenu(e, vid)}
                    title={vid.relativeLabel}
                    className={`mb-0.5 flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                      isActive
                        ? "bg-blue-500/20 text-blue-200 ring-1 ring-inset ring-blue-500/50"
                        : "text-[#c4c9d6] hover:bg-[#1e222b] hover:text-white"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        isActive ? "bg-blue-400" : "bg-[#495062]"
                      }`}
                    />
                    <span className="truncate">{vid.relativeLabel}</span>
                  </button>
                );
              })
            ) : (
              <div className="grid grid-cols-2 gap-1.5 py-0.5">
                {videos.map((vid) => {
                  const isActive = activeVideoPath === vid.path;
                  const thumbState = videoThumbs[vid.path];
                  const hasImage = Boolean(thumbState && thumbState !== "failed");

                  return (
                    <button
                      key={vid.path}
                      ref={(el) => {
                        if (el) {
                          videoItemNodesRef.current.set(vid.path, el);
                        } else {
                          videoItemNodesRef.current.delete(vid.path);
                        }
                      }}
                      data-video-path={vid.path}
                      type="button"
                      onClick={() => onSelectVideo(vid)}
                      onContextMenu={(e) => onOpenLutContextMenu(e, vid)}
                      title={vid.relativeLabel}
                      className={`group flex flex-col overflow-hidden rounded border text-left transition-all ${
                        isActive
                          ? "border-blue-500/80 bg-blue-500/15 ring-1 ring-inset ring-blue-500/40"
                          : "border-[#232732] bg-[#181b22] hover:border-[#394052] hover:bg-[#1e222b]"
                      }`}
                    >
                      <div className="relative aspect-video w-full overflow-hidden bg-[#0b0d11]">
                        {hasImage ? (
                          <img
                            src={thumbState}
                            alt={vid.name}
                            className="h-full w-full object-cover"
                            draggable={false}
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-[#5a6275]">
                            <Film className="h-3.5 w-3.5" />
                            <span className="text-[8px] uppercase">
                              {thumbState === "failed" ? "No preview" : "..."}
                            </span>
                          </div>
                        )}
                        {isActive && (
                          <span className="absolute bottom-0.5 right-0.5 rounded bg-blue-500 px-1 text-[8px] font-bold uppercase text-white">
                            T1
                          </span>
                        )}
                      </div>
                      <div
                        className={`truncate px-1.5 py-1 text-[10px] font-medium ${
                          isActive ? "text-blue-200" : "text-[#c4c9d6] group-hover:text-white"
                        }`}
                      >
                        {vid.name}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Section 2: DeLog LUT Folder -> Track 3 */}
        <section className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between bg-[#171a21] px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-[#e2e4e9]">DeLog LUT Folder</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 text-[10px] font-medium text-emerald-300">
                    {delogLuts.length}
                  </span>
                </div>
                <p
                  className="truncate text-[10px] text-[#788094]"
                  title={delogLutFolder ?? "No folder selected"}
                >
                  {getFolderShortName(delogLutFolder)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {activeDelogLutPath && (
                <button
                  type="button"
                  onClick={() => onSelectDelogLut(null)}
                  title="Detach DeLog LUT from Track 3"
                  className="rounded border border-[#2f3543] bg-[#20242e] p-1 text-[#9ca3b5] hover:border-emerald-500/50 hover:text-emerald-300"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                onClick={onPickDelogLutFolder}
                title="Select DeLog Conversion LUT Folder (.cube)"
                className="flex shrink-0 items-center gap-1 rounded border border-[#2f3543] bg-[#20242e] px-2 py-1 text-[11px] font-medium text-[#d1d5df] transition-colors hover:border-emerald-500/60 hover:bg-[#272c38] hover:text-white"
              >
                <FolderSearch className="h-3 w-3 text-emerald-400" />
                <span>Browse</span>
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1">
            {delogLuts.length === 0 ? (
              <div className="flex h-full items-center justify-center px-3 text-center text-[11px] text-[#5e6577]">
                Pick a DeLog .cube folder (S-Log3, C-Log, V-Log, D-Log &rarr; Rec.709)
              </div>
            ) : (
              delogLuts.map((lut) => {
                const isActive = activeDelogLutPath === lut.path;
                return (
                  <button
                    key={lut.path}
                    type="button"
                    onClick={() => onSelectDelogLut(isActive ? null : lut)}
                    onContextMenu={(e) => onOpenLutContextMenu(e, lut)}
                    title={`${lut.relativeLabel} (Attaches to Track 3 · Processed LAST)`}
                    className={`mb-0.5 flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs transition-colors ${
                      isActive
                        ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-inset ring-emerald-500/50"
                        : "text-[#c4c9d6] hover:bg-[#1e222b] hover:text-white"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        isActive ? "bg-emerald-400" : "bg-[#495062]"
                      }`}
                    />
                    <span className="truncate">{lut.relativeLabel}</span>
                  </button>
                );
              })
            )}
          </div>
        </section>
      </div>
    </aside>
  );
};
