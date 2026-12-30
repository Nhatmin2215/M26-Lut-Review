import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Download,
  Loader2,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  BasicGradingParams,
  ColorCastReport,
  ContextMenuState,
  CreativeLutLayer,
  DEFAULT_BASIC_GRADING,
  FileItem,
  MAX_CREATIVE_LUT_LAYERS,
  ParsedCubeLut,
  PipelineOrder,
  SplitCompareMode,
  TrimInfo,
} from "./types";
import { captureFrameForAnalysis } from "./utils/colorCastAnalyzer";
import {
  decodeCubeBinary,
  formatFileItem,
  LutLruCache,
  parseCubeFile,
} from "./utils/cubeParser";
import {
  checkFfmpeg,
  cleanupTempPreviews,
  convertPreviewProxy,
  parseCubeLutBinary,
  pickFolderDialog,
  readTextFile,
  revealInFolder,
  scanFolder,
  toAssetUrl,
  trimVideo,
} from "./services/tauriCommands";
import { useWebGLVideoLut } from "./hooks/useWebGLVideoLut";
import { ThumbnailGenerator } from "./webgl/ThumbnailGenerator";
import { LeftSidebar } from "./components/LeftSidebar";
import { CenterStage } from "./components/CenterStage";
import { RightLutSidebar } from "./components/RightLutSidebar";
import { BottomTimeline } from "./components/BottomTimeline";
import { LutContextMenu } from "./components/LutContextMenu";

const VIDEO_EXTENSIONS = ["mp4", "mov", "mkv"];
const LUT_EXTENSIONS = ["cube"];

const STORAGE_KEYS = {
  videoFolder: "lutStudio.videoFolder",
  colorLutFolder: "lutStudio.colorLutFolder",
  delogLutFolder: "lutStudio.delogLutFolder",
  favoriteLuts: "lutStudio.favoriteLuts",
};

function getFileExtensionLower(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const base = normalized.split("/").pop() ?? "";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return "";
  return base.slice(dotIdx + 1).toLowerCase();
}

function getParentDirectory(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash <= 0) return "";
  return normalized.slice(0, lastSlash);
}

export const App: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Bounded LRU cache: max 45 LUTs or ~150 MB RAM
  const lutCacheRef = useRef<LutLruCache>(new LutLruCache(45, 150 * 1024 * 1024));
  const inFlightLutsRef = useRef<Map<string, Promise<ParsedCubeLut>>>(new Map());
  const creativeLayerReqIdsRef = useRef<Map<string, number>>(new Map());
  const nextLayerSeqRef = useRef<number>(2);
  const delogReqIdRef = useRef<number>(0);
  const thumbGenRef = useRef<ThumbnailGenerator | null>(null);
  const thumbJobIdRef = useRef<number>(0);
  const pendingThumbQueueRef = useRef<FileItem[]>([]);
  const queuedThumbPathsRef = useRef<Set<string>>(new Set());
  const isProcessingThumbQueueRef = useRef<boolean>(false);
  const needsVideoFrameCaptureRef = useRef<boolean>(false);
  const autoPlayNextLoadRef = useRef<boolean>(false);

  // Resource Folders & Discovered Files
  const [videoFolder, setVideoFolder] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_KEYS.videoFolder)
  );
  const [colorLutFolder, setColorLutFolder] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_KEYS.colorLutFolder)
  );
  const [delogLutFolder, setDelogLutFolder] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_KEYS.delogLutFolder)
  );

  const [videos, setVideos] = useState<FileItem[]>([]);
  const [colorLuts, setColorLuts] = useState<FileItem[]>([]);
  const [delogLuts, setDelogLuts] = useState<FileItem[]>([]);
  const [favoriteLutPaths, setFavoriteLutPaths] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.favoriteLuts);
      if (!raw) return new Set<string>();
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((v): v is string => typeof v === "string"));
      }
    } catch {
      // Ignore malformed storage data
    }
    return new Set<string>();
  });
  const [isDragOver, setIsDragOver] = useState(false);

  // Active Tracks: Video (V1), Stacked Creative LUT Layers (V2), DeLog LUT (V3)
  const [activeVideo, setActiveVideo] = useState<FileItem | null>(null);
  const [creativeLayers, setCreativeLayers] = useState<CreativeLutLayer[]>([
    { id: "layer-1", lutItem: null, parsedLut: null, intensity: 100, enabled: true },
  ]);
  const [activeLayerIndex, setActiveLayerIndex] = useState<number>(0);
  const [activeDelogLutItem, setActiveDelogLutItem] = useState<FileItem | null>(null);
  const [delogLutParsed, setDelogLutParsed] = useState<ParsedCubeLut | null>(null);

  const activeCreativeLayer = creativeLayers[activeLayerIndex] ?? creativeLayers[0];
  const activeCreativeLutItem = activeCreativeLayer?.lutItem ?? null;

  // On-demand Color Cast Analysis (only runs when user clicks "Analyze Cast")
  const [colorCastReport, setColorCastReport] = useState<ColorCastReport | null>(null);
  const [colorCastSource, setColorCastSource] = useState<"graded" | "raw">("graded");
  const [isAnalyzingCast, setIsAnalyzingCast] = useState(false);

  // Playback & Shader State
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [sourceDuration, setSourceDuration] = useState(0);
  const [pipelineOrder, setPipelineOrder] = useState<PipelineOrder>("creative-first");
  const [basicGrading, setBasicGrading] = useState<BasicGradingParams>({
    ...DEFAULT_BASIC_GRADING,
  });
  const [splitMode, setSplitMode] = useState<SplitCompareMode>("off");
  const [splitX, setSplitX] = useState<number>(0.5);
  const [bypassAll, setBypassAll] = useState(false);
  const keyBypassActiveRef = useRef<boolean>(false);

  // Trim & Proxy State
  const [trimInfo, setTrimInfo] = useState<TrimInfo | null>(null);
  const [trimStartInput, setTrimStartInput] = useState(0);
  const [trimEndInput, setTrimEndInput] = useState(5);
  const [isTrimming, setIsTrimming] = useState(false);
  const [ffmpegAvailable, setFfmpegAvailable] = useState<boolean | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [isConvertingProxy, setIsConvertingProxy] = useState(false);

  // Right Sidebar Live Thumbnails & Context Menu
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [lutSizes, setLutSizes] = useState<Record<string, number>>({});
  const [isGeneratingThumbs, setIsGeneratingThumbs] = useState(false);
  const [thumbEpoch, setThumbEpoch] = useState(0);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    visible: false,
    x: 0,
    y: 0,
    lut: null,
  });

  // Status / Toast Banner
  const [statusBanner, setStatusBanner] = useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);

  // Auto-Updater state (Tauri v2 plugin-updater)
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [updateProgressPct, setUpdateProgressPct] = useState<number | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const notify = useCallback((type: "error" | "info", message: string) => {
    setStatusBanner({ type, message });
  }, []);

  useEffect(() => {
    if (!statusBanner) return;
    const timer = window.setTimeout(() => setStatusBanner(null), 4500);
    return () => window.clearTimeout(timer);
  }, [statusBanner]);

  // Check for app updates silently on startup; shows popup modal first if a new version is found
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const update = await check();
        if (!cancelled && update) {
          setAvailableUpdate(update);
        }
      } catch {
        // Silent ignore when offline or update server is not configured yet
      }
    }, 800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    if (!availableUpdate || isInstallingUpdate) return;
    setIsInstallingUpdate(true);
    setUpdateError(null);
    setUpdateProgressPct(0);

    let downloadedBytes = 0;
    let totalBytes = 0;

    try {
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          setUpdateProgressPct(0);
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes > 0) {
            setUpdateProgressPct(
              Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
            );
          }
        } else if (event.event === "Finished") {
          setUpdateProgressPct(100);
        }
      });
      await relaunch();
    } catch (err) {
      setUpdateError(`Cập nhật thất bại: ${String(err)}`);
      setIsInstallingUpdate(false);
    }
  }, [availableUpdate, isInstallingUpdate]);

  // Defer FFmpeg availability check until after initial UI paint so startup stays snappy
  useEffect(() => {
    const timer = window.setTimeout(() => {
      checkFfmpeg()
        .then((status) => setFfmpegAvailable(status.available))
        .catch(() => setFfmpegAvailable(false));
    }, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  // Dispose lazily created offscreen WebGL2 ThumbnailGenerator on unmount
  useEffect(() => {
    return () => {
      thumbGenRef.current?.dispose();
      thumbGenRef.current = null;
    };
  }, []);

  const ensureThumbGenerator = useCallback((): ThumbnailGenerator | null => {
    if (thumbGenRef.current) return thumbGenRef.current;
    try {
      const gen = new ThumbnailGenerator();
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        gen.captureVideoFrame(video);
      }
      gen.setDelogLut(delogLutParsed);
      gen.setPipelineOrder(pipelineOrder);
      thumbGenRef.current = gen;
      return gen;
    } catch (err) {
      console.error("Thumbnail WebGL2 init error:", err);
      return null;
    }
  }, [delogLutParsed, pipelineOrder]);

  // Main 60fps WebGL2 Video LUT Hook
  const { refreshVideoFrame } = useWebGLVideoLut({
    videoRef,
    canvasRef,
    creativeLayers,
    delogLut: delogLutParsed,
    pipelineOrder,
    basicGrading,
    splitMode,
    splitX,
    bypassAll,
    isPlaying,
  });

  // Helper: Load and parse .cube file via Rust binary IPC with bounded LRU caching
  const loadCubeLut = useCallback(async (filePath: string): Promise<ParsedCubeLut> => {
    const cached = lutCacheRef.current.get(filePath);
    if (cached) return cached;

    const existingPromise = inFlightLutsRef.current.get(filePath);
    if (existingPromise) return existingPromise;

    const loadPromise = (async () => {
      let parsed: ParsedCubeLut;
      try {
        const binaryBuf = await parseCubeLutBinary(filePath);
        parsed = decodeCubeBinary(binaryBuf, filePath);
      } catch (binaryErr) {
        // Fallback to JS parser only if binary IPC transport fails unexpectedly
        if (String(binaryErr).includes("LUT")) {
          throw binaryErr;
        }
        const rawText = await readTextFile(filePath);
        parsed = parseCubeFile(rawText, filePath);
      }

      lutCacheRef.current.set(filePath, parsed);
      setLutSizes((prev) =>
        prev[filePath] === parsed.size ? prev : { ...prev, [filePath]: parsed.size }
      );
      return parsed;
    })();

    inFlightLutsRef.current.set(filePath, loadPromise);
    try {
      return await loadPromise;
    } finally {
      inFlightLutsRef.current.delete(filePath);
    }
  }, []);

  // Drain lazy thumbnail queue in small non-blocking batches
  const drainThumbnailQueue = useCallback(async () => {
    if (isProcessingThumbQueueRef.current) return;
    const thumbGen = ensureThumbGenerator();
    if (!thumbGen) return;

    isProcessingThumbQueueRef.current = true;
    const jobId = thumbJobIdRef.current;
    setIsGeneratingThumbs(true);

    try {
      const batchSize = 5;
      while (pendingThumbQueueRef.current.length > 0) {
        if (thumbJobIdRef.current !== jobId) return;

        const slice = pendingThumbQueueRef.current.splice(0, batchSize);
        const batchUpdates: Record<string, string> = {};

        // Parse .cube LUTs in parallel across Rust's worker threadpool
        const loadedResults = await Promise.allSettled(
          slice.map(async (item) => ({
            item,
            parsed: await loadCubeLut(item.path),
          }))
        );

        if (thumbJobIdRef.current !== jobId) return;

        for (const result of loadedResults) {
          if (thumbJobIdRef.current !== jobId) return;
          if (result.status === "fulfilled") {
            const { item, parsed } = result.value;
            try {
              batchUpdates[item.path] = thumbGen.renderThumbnail(parsed, 1.0);
            } catch (err) {
              console.warn(`Skipping failed thumbnail render (${item.name}):`, err);
            }
          } else {
            console.warn("Skipping invalid .cube thumbnail:", result.reason);
          }
        }

        if (thumbJobIdRef.current !== jobId) return;
        if (Object.keys(batchUpdates).length > 0) {
          setThumbnails((prev) => ({ ...prev, ...batchUpdates }));
        }

        // Yield briefly so video playback never drops a frame
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
    } finally {
      if (thumbJobIdRef.current === jobId) {
        isProcessingThumbQueueRef.current = false;
        setIsGeneratingThumbs(false);
      }
    }
  }, [ensureThumbGenerator, loadCubeLut]);

  // Reset thumbnail cache & capture source frame; visible cards re-render lazily via IntersectionObserver
  const resetThumbnailsForRefresh = useCallback(
    (
      activeDelog: ParsedCubeLut | null,
      order: PipelineOrder,
      captureCurrentVideo: boolean
    ) => {
      thumbJobIdRef.current += 1;
      pendingThumbQueueRef.current = [];
      queuedThumbPathsRef.current.clear();
      isProcessingThumbQueueRef.current = false;
      setIsGeneratingThumbs(false);

      const video = videoRef.current;
      const thumbGen =
        captureCurrentVideo && video && video.readyState >= 2 && video.videoWidth > 0
          ? ensureThumbGenerator()
          : thumbGenRef.current;
      if (thumbGen) {
        if (captureCurrentVideo && video && video.readyState >= 2 && video.videoWidth > 0) {
          thumbGen.captureVideoFrame(video);
        } else if (!video || video.readyState < 2) {
          thumbGen.drawTestPattern();
        }
        thumbGen.setDelogLut(activeDelog);
        thumbGen.setPipelineOrder(order);
      }

      setThumbnails({});
      setThumbEpoch((epoch) => epoch + 1);
    },
    [ensureThumbGenerator]
  );

  // Enqueue only visible LUTs requested by RightLutSidebar's IntersectionObserver
  const handleRequestThumbnails = useCallback(
    (items: FileItem[]) => {
      if (items.length === 0) return;
      let added = false;
      for (const item of items) {
        if (!queuedThumbPathsRef.current.has(item.path)) {
          queuedThumbPathsRef.current.add(item.path);
          pendingThumbQueueRef.current.push(item);
          added = true;
        }
      }
      if (added) {
        void drainThumbnailQueue();
      }
    },
    [drainThumbnailQueue]
  );

  // Scan saved folders on startup
  useEffect(() => {
    if (videoFolder) {
      scanFolder(videoFolder, VIDEO_EXTENSIONS)
        .then((paths) => setVideos(paths.map((p) => formatFileItem(p, videoFolder))))
        .catch(() => setVideos([]));
    }
    if (colorLutFolder) {
      scanFolder(colorLutFolder, LUT_EXTENSIONS)
        .then((paths) => setColorLuts(paths.map((p) => formatFileItem(p, colorLutFolder))))
        .catch(() => setColorLuts([]));
    }
    if (delogLutFolder) {
      scanFolder(delogLutFolder, LUT_EXTENSIONS)
        .then((paths) => setDelogLuts(paths.map((p) => formatFileItem(p, delogLutFolder))))
        .catch(() => setDelogLuts([]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reset visible thumbnails whenever Color LUT list, Track 3 DeLog LUT, or Pipeline Order changes
  useEffect(() => {
    resetThumbnailsForRefresh(delogLutParsed, pipelineOrder, true);
  }, [colorLuts, delogLutParsed, pipelineOrder, resetThumbnailsForRefresh]);

  // Folder Pickers
  const handlePickVideoFolder = useCallback(async () => {
    try {
      const folder = await pickFolderDialog("Select Video Folder (.mp4, .mov, .mkv)");
      if (!folder) return;
      setVideoFolder(folder);
      localStorage.setItem(STORAGE_KEYS.videoFolder, folder);
      const discovered = await scanFolder(folder, VIDEO_EXTENSIONS);
      const items = discovered.map((p) => formatFileItem(p, folder));
      setVideos(items);
      if (items.length > 0 && !activeVideo) {
        handleSelectVideo(items[0]);
      }
    } catch (err) {
      notify("error", `Failed to scan video folder: ${String(err)}`);
    }
  }, [activeVideo, notify]);

  const handlePickColorLutFolder = useCallback(async () => {
    try {
      const folder = await pickFolderDialog("Select Creative Color LUT Folder (.cube)");
      if (!folder) return;
      // Flush cached LUTs from the previous Color LUT folder (preserve active LUTs)
      const keep = new Set<string>();
      if (activeDelogLutItem) keep.add(activeDelogLutItem.path);
      for (const layer of creativeLayers) {
        if (layer.lutItem) keep.add(layer.lutItem.path);
      }
      lutCacheRef.current.evictFolder(colorLutFolder, keep);

      setColorLutFolder(folder);
      localStorage.setItem(STORAGE_KEYS.colorLutFolder, folder);
      const discovered = await scanFolder(folder, LUT_EXTENSIONS);
      setThumbnails({});
      setColorLuts(discovered.map((p) => formatFileItem(p, folder)));
    } catch (err) {
      notify("error", `Failed to scan Color LUT folder: ${String(err)}`);
    }
  }, [colorLutFolder, activeDelogLutItem, creativeLayers, notify]);

  const handlePickDelogLutFolder = useCallback(async () => {
    try {
      const folder = await pickFolderDialog("Select DeLog LUT Folder (.cube)");
      if (!folder) return;
      // Flush cached LUTs from the previous DeLog LUT folder (preserve active LUTs)
      const keep = new Set<string>();
      for (const layer of creativeLayers) {
        if (layer.lutItem) keep.add(layer.lutItem.path);
      }
      if (activeDelogLutItem) keep.add(activeDelogLutItem.path);
      lutCacheRef.current.evictFolder(delogLutFolder, keep);

      setDelogLutFolder(folder);
      localStorage.setItem(STORAGE_KEYS.delogLutFolder, folder);
      const discovered = await scanFolder(folder, LUT_EXTENSIONS);
      setDelogLuts(discovered.map((p) => formatFileItem(p, folder)));
    } catch (err) {
      notify("error", `Failed to scan DeLog LUT folder: ${String(err)}`);
    }
  }, [delogLutFolder, creativeLayers, activeDelogLutItem, notify]);

  // Track 1: Select Video
  const handleSelectVideo = useCallback((item: FileItem) => {
    autoPlayNextLoadRef.current = true;
    needsVideoFrameCaptureRef.current = true;
    setVideoError(null);
    setColorCastReport(null);
    setActiveVideo(item);
    setCurrentTime(0);
    setTrimInfo({
      isTrimmed: false,
      originalPath: item.path,
      activePlaybackPath: item.path,
      startSec: 0,
      endSec: 0,
    });
    // Clean up previous temporary trim/proxy files when switching videos
    void cleanupTempPreviews().catch(() => {});
  }, []);

  // Track 2: Assign or clear a Creative Color LUT on a specific layer index
  const handleSetCreativeLutForLayer = useCallback(
    async (layerIndex: number, item: FileItem | null) => {
      const targetLayer = creativeLayers[layerIndex];
      if (!targetLayer) return;
      const layerId = targetLayer.id;
      const nextReqId = (creativeLayerReqIdsRef.current.get(layerId) ?? 0) + 1;
      creativeLayerReqIdsRef.current.set(layerId, nextReqId);

      if (!item) {
        setCreativeLayers((prev) =>
          prev.map((layer) =>
            layer.id === layerId ? { ...layer, lutItem: null, parsedLut: null } : layer
          )
        );
        return;
      }

      setCreativeLayers((prev) =>
        prev.map((layer) => (layer.id === layerId ? { ...layer, lutItem: item } : layer))
      );

      try {
        const parsed = await loadCubeLut(item.path);
        if (creativeLayerReqIdsRef.current.get(layerId) !== nextReqId) return;
        setCreativeLayers((prev) =>
          prev.map((layer) =>
            layer.id === layerId ? { ...layer, lutItem: item, parsedLut: parsed } : layer
          )
        );
      } catch (err) {
        if (creativeLayerReqIdsRef.current.get(layerId) !== nextReqId) return;
        setCreativeLayers((prev) =>
          prev.map((layer) =>
            layer.id === layerId ? { ...layer, lutItem: null, parsedLut: null } : layer
          )
        );
        notify("error", `Could not parse Color LUT "${item.name}": ${String(err)}`);
      }
    },
    [creativeLayers, loadCubeLut, notify]
  );

  // Assign LUT to currently active layer
  const handleSelectCreativeLut = useCallback(
    async (item: FileItem | null) => {
      await handleSetCreativeLutForLayer(activeLayerIndex, item);
    },
    [activeLayerIndex, handleSetCreativeLutForLayer]
  );

  const handleAddCreativeLayer = useCallback(() => {
    setCreativeLayers((prev) => {
      if (prev.length >= MAX_CREATIVE_LUT_LAYERS) return prev;
      const id = `layer-${nextLayerSeqRef.current++}`;
      const next = [
        ...prev,
        { id, lutItem: null, parsedLut: null, intensity: 100, enabled: true },
      ];
      setActiveLayerIndex(next.length - 1);
      return next;
    });
  }, []);

  const handleRemoveCreativeLayer = useCallback((layerIndex: number) => {
    if (layerIndex <= 0) return;
    setCreativeLayers((prev) => {
      if (layerIndex >= prev.length) return prev;
      const next = prev.filter((_, i) => i !== layerIndex);
      setActiveLayerIndex((curr) =>
        curr >= next.length ? Math.max(0, next.length - 1) : curr > layerIndex ? curr - 1 : curr
      );
      return next;
    });
  }, []);

  const handleToggleCreativeLayerEnabled = useCallback((layerIndex: number) => {
    setCreativeLayers((prev) =>
      prev.map((layer, idx) =>
        idx === layerIndex ? { ...layer, enabled: !layer.enabled } : layer
      )
    );
  }, []);

  const handleChangeCreativeLayerIntensity = useCallback(
    (layerIndex: number, value: number) => {
      const clamped = Math.max(0, Math.min(100, value));
      setCreativeLayers((prev) =>
        prev.map((layer, idx) =>
          idx === layerIndex ? { ...layer, intensity: clamped } : layer
        )
      );
    },
    []
  );

  // On-demand Color Cast Analysis (Shadows / Midtones / Highlights)
  const handleAnalyzeColorCast = useCallback(
    (sourceOverride?: "graded" | "raw") => {
      const targetSource = sourceOverride ?? colorCastSource;
      setColorCastSource(targetSource);
      setIsAnalyzingCast(true);

      try {
        let report: ColorCastReport | null = null;
        if (targetSource === "raw") {
          const video = videoRef.current;
          if (video && video.readyState >= 2 && video.videoWidth > 0) {
            report = captureFrameForAnalysis(video, "raw");
          }
        } else {
          // Render immediately in this JS turn so WebGL drawing buffer is populated before readback
          refreshVideoFrame();
          const canvas = canvasRef.current;
          if (canvas && canvas.width > 0 && canvas.height > 0) {
            report = captureFrameForAnalysis(canvas, "graded");
          }
        }

        if (!report) {
          notify("error", "Không thể chụp frame để phân tích màu ám (video chưa sẵn sàng).");
          return;
        }
        setColorCastReport(report);
      } catch (err) {
        notify("error", `Lỗi phân tích màu ám: ${String(err)}`);
      } finally {
        setIsAnalyzingCast(false);
      }
    },
    [colorCastSource, refreshVideoFrame, notify]
  );

  const handleApplyColorCastFix = useCallback(
    (tempDelta: number, tintDelta: number) => {
      setBasicGrading((prev) => ({
        ...prev,
        temperature: Math.max(-100, Math.min(100, prev.temperature + tempDelta)),
        tint: Math.max(-100, Math.min(100, prev.tint + tintDelta)),
      }));
      notify("info", `Đã áp bù cân bằng trắng (Temp ${tempDelta > 0 ? "+" : ""}${tempDelta}, Tint ${tintDelta > 0 ? "+" : ""}${tintDelta}) vào Pre-LUT.`);
    },
    [notify]
  );

  // Track 3: Select DeLog LUT
  const handleSelectDelogLut = useCallback(
    async (item: FileItem | null) => {
      const reqId = ++delogReqIdRef.current;
      if (!item) {
        setActiveDelogLutItem(null);
        setDelogLutParsed(null);
        return;
      }
      setActiveDelogLutItem(item);
      try {
        const parsed = await loadCubeLut(item.path);
        if (delogReqIdRef.current !== reqId) return;
        setDelogLutParsed(parsed);
      } catch (err) {
        if (delogReqIdRef.current !== reqId) return;
        setActiveDelogLutItem(null);
        setDelogLutParsed(null);
        notify("error", `Could not parse DeLog LUT "${item.name}": ${String(err)}`);
      }
    },
    [loadCubeLut, notify]
  );

  // Active video asset URL via Tauri convertFileSrc
  const videoAssetUrl = useMemo(() => {
    if (!trimInfo?.activePlaybackPath) return null;
    return toAssetUrl(trimInfo.activePlaybackPath);
  }, [trimInfo?.activePlaybackPath]);

  // Playback Controls
  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || !videoAssetUrl) return;
    if (video.paused) {
      video.play().catch((err) => {
        notify("error", `Playback error: ${String(err)}`);
      });
    } else {
      video.pause();
    }
  }, [videoAssetUrl, notify]);

  const handleSeek = useCallback((timeSec: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(video.duration || 0, timeSec));
    video.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const handleVideoLoadedMetadata = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const dur = Number.isFinite(video.duration) ? video.duration : 0;
    setDuration(dur);

    if (!trimInfo?.isTrimmed) {
      setSourceDuration(dur);
      setTrimStartInput(0);
      setTrimEndInput(Number(Math.min(dur, Math.max(0.5, Math.min(10, dur))).toFixed(2)));
    }

    if (autoPlayNextLoadRef.current) {
      autoPlayNextLoadRef.current = false;
      video.play().catch(() => {
        setIsPlaying(false);
      });
    }
  }, [trimInfo?.isTrimmed]);

  const handleVideoLoadedData = useCallback(() => {
    setVideoError(null);
    refreshVideoFrame();
    // Wait for the first truly decoded/presented video frame before capturing LUT thumbnails
    if (needsVideoFrameCaptureRef.current && colorLuts.length > 0) {
      needsVideoFrameCaptureRef.current = false;
      const video = videoRef.current;
      if (!video) return;

      let captured = false;
      const triggerCapture = () => {
        if (captured || videoRef.current !== video) return;
        captured = true;
        refreshVideoFrame();
        resetThumbnailsForRefresh(delogLutParsed, pipelineOrder, true);
      };

      const vWithCallback = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      };
      if (typeof vWithCallback.requestVideoFrameCallback === "function") {
        vWithCallback.requestVideoFrameCallback(() => {
          triggerCapture();
        });
      }
      // Fallback timer in case the clip is paused or WebView doesn't fire rVFC immediately
      window.setTimeout(triggerCapture, 220);
    }
  }, [
    refreshVideoFrame,
    colorLuts.length,
    delogLutParsed,
    pipelineOrder,
    resetThumbnailsForRefresh,
  ]);

  const handleVideoSeeked = useCallback(() => {
    refreshVideoFrame();
  }, [refreshVideoFrame]);

  const handleConvertPreviewProxy = useCallback(async () => {
    if (!trimInfo) return;
    setIsConvertingProxy(true);
    try {
      const proxyPath = await convertPreviewProxy(trimInfo.originalPath);
      setVideoError(null);
      autoPlayNextLoadRef.current = true;
      needsVideoFrameCaptureRef.current = true;
      setCurrentTime(0);
      setTrimInfo({
        isTrimmed: false,
        originalPath: trimInfo.originalPath,
        activePlaybackPath: proxyPath,
        startSec: 0,
        endSec: 0,
      });
      notify("info", "Preview proxy ready (H.264/AAC via FFmpeg).");
    } catch (err) {
      notify("error", String(err));
    } finally {
      setIsConvertingProxy(false);
    }
  }, [trimInfo, notify]);

  // Lossless FFmpeg Trim & Preview
  const handleTrimAndPreview = useCallback(async () => {
    if (!activeVideo || !trimInfo) return;
    const startSec = Math.max(0, trimStartInput);
    const durationSec = trimEndInput - startSec;
    if (durationSec <= 0.05) {
      notify("error", "End time must be greater than Start time.");
      return;
    }

    setIsTrimming(true);
    try {
      const tempClipPath = await trimVideo(trimInfo.originalPath, startSec, durationSec);
      autoPlayNextLoadRef.current = true;
      setIsLooping(true);
      setCurrentTime(0);
      setTrimInfo({
        isTrimmed: true,
        originalPath: trimInfo.originalPath,
        activePlaybackPath: tempClipPath,
        startSec,
        endSec: trimEndInput,
      });
      notify(
        "info",
        `Lossless trim ready (${durationSec.toFixed(1)}s loop via ffmpeg -c copy).`
      );
    } catch (err) {
      notify("error", String(err));
    } finally {
      setIsTrimming(false);
    }
  }, [activeVideo, trimInfo, trimStartInput, trimEndInput, notify]);

  const handleResetFullVideo = useCallback(() => {
    if (!trimInfo) return;
    autoPlayNextLoadRef.current = true;
    setCurrentTime(0);
    setTrimInfo({
      isTrimmed: false,
      originalPath: trimInfo.originalPath,
      activePlaybackPath: trimInfo.originalPath,
      startSec: 0,
      endSec: sourceDuration,
    });
  }, [trimInfo, sourceDuration]);

  // Context Menu: Reveal in Folder
  const handleOpenLutContextMenu = useCallback((e: React.MouseEvent, item: FileItem) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      visible: true,
      x: e.clientX,
      y: e.clientY,
      lut: item,
    });
  }, []);

  const handleRevealInFolder = useCallback(
    async (filePath: string) => {
      try {
        await revealInFolder(filePath);
      } catch (err) {
        notify("error", `Failed to reveal file: ${String(err)}`);
      }
    },
    [notify]
  );

  // Toggle Favorite ★ for a LUT and persist in localStorage
  const handleToggleFavoriteLut = useCallback((lutPath: string) => {
    setFavoriteLutPaths((prev) => {
      const next = new Set(prev);
      if (next.has(lutPath)) {
        next.delete(lutPath);
      } else {
        next.add(lutPath);
      }
      try {
        localStorage.setItem(STORAGE_KEYS.favoriteLuts, JSON.stringify(Array.from(next)));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  // Native Tauri Drag & Drop handler (files or folders, Windows & macOS safe)
  const handleDroppedPaths = useCallback(
    async (paths: string[]) => {
      if (!paths || paths.length === 0) return;

      const droppedVideos: string[] = [];
      const droppedLuts: string[] = [];
      const droppedDirs: string[] = [];

      for (const rawPath of paths) {
        const ext = getFileExtensionLower(rawPath);
        if (VIDEO_EXTENSIONS.includes(ext)) {
          droppedVideos.push(rawPath);
        } else if (LUT_EXTENSIONS.includes(ext)) {
          droppedLuts.push(rawPath);
        } else {
          droppedDirs.push(rawPath);
        }
      }

      if (droppedVideos.length > 0) {
        const newItems = droppedVideos.map((p) =>
          formatFileItem(p, videoFolder ?? getParentDirectory(p))
        );
        setVideos((prev) => {
          const existing = new Set(prev.map((v) => v.path));
          const additions = newItems.filter((item) => !existing.has(item.path));
          return additions.length > 0 ? [...additions, ...prev] : prev;
        });
        handleSelectVideo(newItems[0]);
        notify("info", `Loaded video: ${newItems[0].name}`);
      }

      if (droppedLuts.length > 0) {
        const newLuts = droppedLuts.map((p) =>
          formatFileItem(p, colorLutFolder ?? getParentDirectory(p))
        );
        setColorLuts((prev) => {
          const existing = new Set(prev.map((l) => l.path));
          const additions = newLuts.filter((item) => !existing.has(item.path));
          return additions.length > 0 ? [...additions, ...prev] : prev;
        });
        void handleSelectCreativeLut(newLuts[0]);
        notify("info", `Applied Color LUT: ${newLuts[0].name}`);
      }

      if (droppedDirs.length > 0) {
        const dir = droppedDirs[0];
        try {
          const [foundVideos, foundLuts] = await Promise.all([
            scanFolder(dir, VIDEO_EXTENSIONS),
            scanFolder(dir, LUT_EXTENSIONS),
          ]);

          if (foundVideos.length === 0 && foundLuts.length === 0) {
            notify(
              "error",
              "No supported video (.mp4, .mov, .mkv) or .cube LUT files found in dropped folder."
            );
            return;
          }

          if (foundVideos.length > 0) {
            const vidItems = foundVideos.map((p) => formatFileItem(p, dir));
            setVideoFolder(dir);
            localStorage.setItem(STORAGE_KEYS.videoFolder, dir);
            setVideos(vidItems);
            if (droppedVideos.length === 0) {
              handleSelectVideo(vidItems[0]);
            }
          }

          if (foundLuts.length > 0) {
            const keep = new Set<string>();
            if (activeDelogLutItem) keep.add(activeDelogLutItem.path);
            if (activeCreativeLutItem) keep.add(activeCreativeLutItem.path);
            lutCacheRef.current.evictFolder(colorLutFolder, keep);

            setColorLutFolder(dir);
            localStorage.setItem(STORAGE_KEYS.colorLutFolder, dir);
            setThumbnails({});
            setColorLuts(foundLuts.map((p) => formatFileItem(p, dir)));
          }

          const summaryParts: string[] = [];
          if (foundVideos.length > 0) summaryParts.push(`${foundVideos.length} video(s)`);
          if (foundLuts.length > 0) summaryParts.push(`${foundLuts.length} LUT(s)`);
          notify("info", `Loaded folder: ${summaryParts.join(" & ")}.`);
        } catch (err) {
          notify("error", `Failed to inspect dropped folder: ${String(err)}`);
        }
      }
    },
    [
      videoFolder,
      colorLutFolder,
      activeCreativeLutItem,
      activeDelogLutItem,
      handleSelectVideo,
      handleSelectCreativeLut,
      notify,
    ]
  );

  const handleDroppedPathsRef = useRef(handleDroppedPaths);
  handleDroppedPathsRef.current = handleDroppedPaths;

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setIsDragOver(true);
        } else if (payload.type === "leave") {
          setIsDragOver(false);
        } else if (payload.type === "drop") {
          setIsDragOver(false);
          void handleDroppedPathsRef.current(payload.paths);
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Ignore when running outside Tauri webview (e.g. plain browser preview)
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // Global Keyboard Shortcuts (Space = Play/Pause, Up/Down = Surf LUTs, Hold \ or B = Raw Bypass, Ctrl/Cmd+D = Favorite)
  useEffect(() => {
    const isBypassKey = (e: KeyboardEvent) =>
      e.code === "Backslash" || e.key === "\\" || e.code === "KeyB" || e.key === "b" || e.key === "B";

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }

      // Cross-platform Ctrl+D (Windows) / Cmd+D (macOS) to toggle favorite on active Creative LUT
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === "KeyD" || e.key.toLowerCase() === "d")) {
        if (activeCreativeLutItem) {
          e.preventDefault();
          handleToggleFavoriteLut(activeCreativeLutItem.path);
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (isBypassKey(e)) {
        e.preventDefault();
        if (!e.repeat && !keyBypassActiveRef.current) {
          keyBypassActiveRef.current = true;
          setBypassAll(true);
        }
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        handleTogglePlay();
        return;
      }

      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && colorLuts.length > 0) {
        e.preventDefault();
        const currentIndex = colorLuts.findIndex(
          (item) => item.path === activeCreativeLutItem?.path
        );
        let nextIndex = 0;
        if (currentIndex === -1) {
          nextIndex = e.key === "ArrowDown" ? 0 : colorLuts.length - 1;
        } else if (e.key === "ArrowDown") {
          nextIndex = (currentIndex + 1) % colorLuts.length;
        } else {
          nextIndex = (currentIndex - 1 + colorLuts.length) % colorLuts.length;
        }
        void handleSelectCreativeLut(colorLuts[nextIndex]);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (keyBypassActiveRef.current && isBypassKey(e)) {
        keyBypassActiveRef.current = false;
        setBypassAll(false);
      }
    };

    const onWindowBlur = () => {
      if (keyBypassActiveRef.current) {
        keyBypassActiveRef.current = false;
        setBypassAll(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [
    handleTogglePlay,
    colorLuts,
    activeCreativeLutItem,
    handleSelectCreativeLut,
    handleToggleFavoriteLut,
  ]);

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#0e0f12] text-[#e2e4e9]">
      {/* Studio Top Bar */}
      <header className="flex h-9 shrink-0 items-center justify-between border-b border-[#242832] bg-[#13151b] px-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-2">
            <img
              src="/logo.png"
              alt="M26 Lut Review"
              className="h-5 w-5 rounded object-contain"
              draggable={false}
            />
            <span className="text-xs font-bold tracking-wide text-white">
              M26 LUT REVIEW
            </span>
          </div>
          <span className="rounded border border-[#2a2f3d] bg-[#1b1f28] px-1.5 py-0.5 font-mono text-[10px] text-[#8f97aa]">
            WebGL2 · 3D RGBA16F · 60fps
          </span>
        </div>

        {/* Status Toast or Pipeline Summary */}
        {statusBanner ? (
          <div
            className={`flex max-w-xl items-center gap-1.5 truncate rounded px-2.5 py-0.5 text-xs ${
              statusBanner.type === "error"
                ? "bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/40"
                : "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40"
            }`}
          >
            {statusBanner.type === "error" ? (
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            )}
            <span className="truncate">{statusBanner.message}</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[11px] text-[#7c8498]">
            <Cpu className="h-3.5 w-3.5 text-emerald-400" />
            <span>
              Space: Play/Pause · ↑/↓: Audition LUTs · Hold B or \: Raw Bypass · Right-Click: Reveal
            </span>
          </div>
        )}
      </header>

      {/* Upper 3-Column Workspace: Left Sidebar | Center Preview | Right LUT Gallery */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <LeftSidebar
          videoFolder={videoFolder}
          delogLutFolder={delogLutFolder}
          videos={videos}
          delogLuts={delogLuts}
          activeVideoPath={activeVideo?.path ?? null}
          activeDelogLutPath={activeDelogLutItem?.path ?? null}
          onPickVideoFolder={handlePickVideoFolder}
          onPickDelogLutFolder={handlePickDelogLutFolder}
          onSelectVideo={handleSelectVideo}
          onSelectDelogLut={handleSelectDelogLut}
          onOpenLutContextMenu={handleOpenLutContextMenu}
        />

        <CenterStage
          videoRef={videoRef}
          canvasRef={canvasRef}
          videoAssetUrl={videoAssetUrl}
          activeVideoName={activeVideo?.name ?? null}
          isPlaying={isPlaying}
          isMuted={isMuted}
          isLooping={isLooping}
          currentTime={currentTime}
          duration={duration}
          sourceDuration={sourceDuration}
          creativeIntensity={activeCreativeLayer?.intensity ?? 100}
          activeLayerLabel={`L${activeLayerIndex + 1}`}
          hasCreativeLut={Boolean(activeCreativeLayer?.parsedLut)}
          basicGrading={basicGrading}
          splitMode={splitMode}
          splitX={splitX}
          bypassAll={bypassAll}
          colorCastReport={colorCastReport}
          colorCastSource={colorCastSource}
          isAnalyzingCast={isAnalyzingCast}
          trimStartInput={trimStartInput}
          trimEndInput={trimEndInput}
          isTrimming={isTrimming}
          trimInfo={trimInfo}
          videoError={videoError}
          isConvertingProxy={isConvertingProxy}
          ffmpegAvailable={ffmpegAvailable}
          onTogglePlay={handleTogglePlay}
          onToggleMute={() => setIsMuted((m) => !m)}
          onToggleLoop={() => setIsLooping((l) => !l)}
          onSeek={handleSeek}
          onChangeIntensity={(val) =>
            handleChangeCreativeLayerIntensity(activeLayerIndex, val)
          }
          onChangeBasicGrading={setBasicGrading}
          onResetBasicGrading={() => setBasicGrading({ ...DEFAULT_BASIC_GRADING })}
          onChangeSplitMode={setSplitMode}
          onChangeSplitX={setSplitX}
          onSetBypassAll={setBypassAll}
          onAnalyzeColorCast={handleAnalyzeColorCast}
          onCloseColorCastReport={() => setColorCastReport(null)}
          onApplyColorCastFix={handleApplyColorCastFix}
          onChangeTrimStart={setTrimStartInput}
          onChangeTrimEnd={setTrimEndInput}
          onTrimAndPreview={handleTrimAndPreview}
          onResetFullVideo={handleResetFullVideo}
          onPickVideoFolder={handlePickVideoFolder}
          onVideoLoadedMetadata={handleVideoLoadedMetadata}
          onVideoLoadedData={handleVideoLoadedData}
          onVideoTimeUpdate={() => {
            if (videoRef.current) {
              setCurrentTime(videoRef.current.currentTime);
            }
          }}
          onVideoPlayStateChange={(playing) => {
            setIsPlaying(playing);
          }}
          onVideoSeeked={handleVideoSeeked}
          onVideoError={(msg) => {
            setIsPlaying(false);
            setVideoError(msg);
          }}
          onConvertPreviewProxy={() => void handleConvertPreviewProxy()}
        />

        <RightLutSidebar
          colorLutFolder={colorLutFolder}
          colorLuts={colorLuts}
          creativeLayers={creativeLayers}
          activeLayerIndex={activeLayerIndex}
          thumbnails={thumbnails}
          lutSizes={lutSizes}
          isGeneratingThumbs={isGeneratingThumbs}
          thumbEpoch={thumbEpoch}
          favoriteLutPaths={favoriteLutPaths}
          onPickColorLutFolder={handlePickColorLutFolder}
          onSelectCreativeLut={handleSelectCreativeLut}
          onToggleFavoriteLut={handleToggleFavoriteLut}
          onRefreshThumbnails={() =>
            resetThumbnailsForRefresh(delogLutParsed, pipelineOrder, true)
          }
          onRequestThumbnails={handleRequestThumbnails}
          onOpenLutContextMenu={handleOpenLutContextMenu}
        />
      </div>

      {/* Region 4: Bottom Multi-Layer Mini Timeline */}
      <BottomTimeline
        activeVideo={activeVideo}
        creativeLayers={creativeLayers}
        activeLayerIndex={activeLayerIndex}
        activeDelogLut={activeDelogLutItem}
        pipelineOrder={pipelineOrder}
        currentTime={currentTime}
        duration={duration}
        trimInfo={trimInfo}
        onTogglePipelineOrder={() =>
          setPipelineOrder((prev) =>
            prev === "creative-first" ? "delog-first" : "creative-first"
          )
        }
        onSelectActiveLayer={setActiveLayerIndex}
        onAddCreativeLayer={handleAddCreativeLayer}
        onRemoveCreativeLayer={handleRemoveCreativeLayer}
        onClearCreativeLayerLut={(idx) => void handleSetCreativeLutForLayer(idx, null)}
        onToggleCreativeLayerEnabled={handleToggleCreativeLayerEnabled}
        onChangeCreativeLayerIntensity={handleChangeCreativeLayerIntensity}
        onClearDelogLut={() => void handleSelectDelogLut(null)}
        onSeek={handleSeek}
      />

      {/* Custom Right-Click Context Menu */}
      <LutContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu((prev) => ({ ...prev, visible: false }))}
        onRevealInFolder={(filePath) => void handleRevealInFolder(filePath)}
      />

      {/* Startup Auto-Update Notification Modal */}
      {availableUpdate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-orange-500/40 bg-[#151821] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#242936] bg-[#1a1e29] px-4 py-3">
              <div className="flex items-center gap-2">
                <img
                  src="/logo.png"
                  alt="M26 Lut Review"
                  className="h-5 w-5 rounded object-contain"
                />
                <Sparkles className="h-4 w-4 text-orange-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-white">
                  Có bản cập nhật mới
                </span>
              </div>
              {!isInstallingUpdate && (
                <button
                  type="button"
                  onClick={() => setAvailableUpdate(null)}
                  className="rounded p-1 text-[#8c94a8] hover:bg-[#252a38] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between rounded-md border border-[#262c3a] bg-[#11141c] px-3 py-2 text-xs">
                <span className="text-[#9ca3b5]">Phiên bản mới:</span>
                <span className="rounded bg-orange-500/20 px-2 py-0.5 font-mono font-bold text-orange-300">
                  v{availableUpdate.version}
                </span>
              </div>

              {availableUpdate.body && (
                <div className="max-h-36 overflow-y-auto rounded-md border border-[#232835] bg-[#10131a] p-2.5 text-xs leading-relaxed text-[#c6ccd9] whitespace-pre-wrap">
                  {availableUpdate.body}
                </div>
              )}

              {isInstallingUpdate && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#aeb5c6]">
                    <span>Đang tải và cài đặt bản cập nhật...</span>
                    <span className="font-mono text-orange-300">
                      {updateProgressPct !== null ? `${updateProgressPct}%` : "..."}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#242936]">
                    <div
                      style={{ width: `${updateProgressPct ?? 25}%` }}
                      className="h-full bg-orange-500 transition-all duration-150"
                    />
                  </div>
                </div>
              )}

              {updateError && (
                <p className="rounded bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-300">
                  {updateError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isInstallingUpdate}
                  onClick={() => setAvailableUpdate(null)}
                  className="rounded border border-[#2f3545] bg-[#1d212c] px-3 py-1.5 text-xs font-medium text-[#c5cbd9] transition-colors hover:bg-[#262b38] hover:text-white disabled:opacity-40"
                >
                  Để sau
                </button>
                <button
                  type="button"
                  disabled={isInstallingUpdate}
                  onClick={() => void handleInstallUpdate()}
                  className="flex items-center gap-1.5 rounded bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-[#111317] shadow transition-colors hover:bg-orange-400 disabled:opacity-50"
                >
                  {isInstallingUpdate ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Đang cập nhật...</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5" />
                      <span>Cập nhật ngay</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Native Drag & Drop Visual Overlay */}
      {isDragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px]">
          <div className="flex flex-col items-center rounded-xl border-2 border-dashed border-orange-400/80 bg-[#14171f]/95 px-10 py-8 text-center shadow-2xl">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-orange-500/20 text-orange-400">
              <Upload className="h-6 w-6" />
            </div>
            <p className="text-sm font-semibold text-white">Drop Video, .cube LUT, or Folder</p>
            <p className="mt-1 text-xs text-[#9ca3b5]">
              Supports .mp4, .mov, .mkv clips, .cube LUTs, or folders
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
