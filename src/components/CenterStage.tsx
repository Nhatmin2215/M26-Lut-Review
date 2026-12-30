import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Repeat,
  Scissors,
  RotateCcw,
  EyeOff,
  Sliders,
  Film,
  Loader2,
  AlertTriangle,
  RefreshCw,
  Columns,
  GripVertical,
  Sun,
  ScanEye,
  Wand2,
  X,
} from "lucide-react";
import {
  BasicGradingParams,
  ColorCastReport,
  DEFAULT_BASIC_GRADING,
  SplitCompareMode,
  TrimInfo,
  ZoneCastAnalysis,
} from "../types";
import { formatSeconds } from "../utils/timeFormat";

interface CenterStageProps {
  videoRef: React.RefObject<HTMLVideoElement>;
  canvasRef: React.RefObject<HTMLCanvasElement>;
  videoAssetUrl: string | null;
  activeVideoName: string | null;
  isPlaying: boolean;
  isMuted: boolean;
  isLooping: boolean;
  currentTime: number;
  duration: number;
  sourceDuration: number;
  creativeIntensity: number;
  activeLayerLabel: string;
  hasCreativeLut: boolean;
  basicGrading: BasicGradingParams;
  splitMode: SplitCompareMode;
  splitX: number;
  bypassAll: boolean;
  colorCastReport: ColorCastReport | null;
  colorCastSource: "graded" | "raw";
  isAnalyzingCast: boolean;
  trimStartInput: number;
  trimEndInput: number;
  isTrimming: boolean;
  trimInfo: TrimInfo | null;
  videoError: string | null;
  isConvertingProxy: boolean;
  ffmpegAvailable: boolean | null;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onToggleLoop: () => void;
  onSeek: (timeSec: number) => void;
  onChangeIntensity: (value: number) => void;
  onChangeBasicGrading: (next: BasicGradingParams) => void;
  onResetBasicGrading: () => void;
  onChangeSplitMode: (mode: SplitCompareMode) => void;
  onChangeSplitX: (x: number) => void;
  onSetBypassAll: (bypass: boolean) => void;
  onAnalyzeColorCast: (source?: "graded" | "raw") => void;
  onCloseColorCastReport: () => void;
  onApplyColorCastFix: (tempDelta: number, tintDelta: number) => void;
  onChangeTrimStart: (val: number) => void;
  onChangeTrimEnd: (val: number) => void;
  onTrimAndPreview: () => void;
  onResetFullVideo: () => void;
  onPickVideoFolder: () => void;
  onVideoLoadedMetadata: () => void;
  onVideoLoadedData: () => void;
  onVideoTimeUpdate: () => void;
  onVideoPlayStateChange: (playing: boolean) => void;
  onVideoSeeked: () => void;
  onVideoError: (message: string) => void;
  onConvertPreviewProxy: () => void;
}

export const CenterStage: React.FC<CenterStageProps> = ({
  videoRef,
  canvasRef,
  videoAssetUrl,
  activeVideoName,
  isPlaying,
  isMuted,
  isLooping,
  currentTime,
  duration,
  sourceDuration,
  creativeIntensity,
  activeLayerLabel,
  hasCreativeLut,
  basicGrading,
  splitMode,
  splitX,
  bypassAll,
  colorCastReport,
  colorCastSource,
  isAnalyzingCast,
  trimStartInput,
  trimEndInput,
  isTrimming,
  trimInfo,
  videoError,
  isConvertingProxy,
  ffmpegAvailable,
  onTogglePlay,
  onToggleMute,
  onToggleLoop,
  onSeek,
  onChangeIntensity,
  onChangeBasicGrading,
  onResetBasicGrading,
  onChangeSplitMode,
  onChangeSplitX,
  onSetBypassAll,
  onAnalyzeColorCast,
  onCloseColorCastReport,
  onApplyColorCastFix,
  onChangeTrimStart,
  onChangeTrimEnd,
  onTrimAndPreview,
  onResetFullVideo,
  onPickVideoFolder,
  onVideoLoadedMetadata,
  onVideoLoadedData,
  onVideoTimeUpdate,
  onVideoPlayStateChange,
  onVideoSeeked,
  onVideoError,
  onConvertPreviewProxy,
}) => {
  const maxTrimCeiling = Math.max(sourceDuration, duration, trimEndInput, 1);
  const viewportRef = useRef<HTMLDivElement>(null);
  const isDraggingSplitRef = useRef(false);
  const [canvasBox, setCanvasBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  const hasBasicAdjustments =
    basicGrading.exposure !== DEFAULT_BASIC_GRADING.exposure ||
    basicGrading.contrast !== DEFAULT_BASIC_GRADING.contrast ||
    basicGrading.temperature !== DEFAULT_BASIC_GRADING.temperature ||
    basicGrading.tint !== DEFAULT_BASIC_GRADING.tint ||
    basicGrading.saturation !== DEFAULT_BASIC_GRADING.saturation;

  const syncCanvasBox = useCallback(() => {
    const viewport = viewportRef.current;
    const canvas = canvasRef.current;
    if (!viewport || !canvas || !videoAssetUrl || videoError) {
      setCanvasBox(null);
      return;
    }
    const vRect = viewport.getBoundingClientRect();
    const cRect = canvas.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) {
      setCanvasBox(null);
      return;
    }
    setCanvasBox({
      left: cRect.left - vRect.left,
      top: cRect.top - vRect.top,
      width: cRect.width,
      height: cRect.height,
    });
  }, [canvasRef, videoAssetUrl, videoError]);

  useEffect(() => {
    syncCanvasBox();
    const viewport = viewportRef.current;
    const canvas = canvasRef.current;
    if (!viewport) return;

    const ro = new ResizeObserver(() => syncCanvasBox());
    ro.observe(viewport);
    if (canvas) ro.observe(canvas);
    window.addEventListener("resize", syncCanvasBox);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncCanvasBox);
    };
  }, [syncCanvasBox, canvasRef, duration, splitMode]);

  const updateSplitFromClientX = useCallback(
    (clientX: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0.02, Math.min(0.98, (clientX - rect.left) / rect.width));
      onChangeSplitX(ratio);
    },
    [canvasRef, onChangeSplitX]
  );

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!isDraggingSplitRef.current) return;
      updateSplitFromClientX(e.clientX);
    };
    const handlePointerUp = () => {
      isDraggingSplitRef.current = false;
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [updateSplitFromClientX]);

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-[#0e1014]">
      {/* Top Viewer Header */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[#242832] bg-[#161920] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9ca3b5]">
            Color Viewer
          </span>
          {activeVideoName && (
            <span className="truncate rounded bg-[#222631] px-2 py-0.5 text-[11px] text-[#d5d9e4]">
              {activeVideoName}
            </span>
          )}
          {trimInfo?.isTrimmed && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-inset ring-amber-500/40">
              TRIM PREVIEW ({formatSeconds(trimInfo.startSec)} - {formatSeconds(trimInfo.endSec)})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* Split-Screen Wipe Mode Selector */}
          <div className="flex items-center rounded border border-[#2f3441] bg-[#1b1f27] p-0.5 text-[10px] font-medium">
            <span className="flex items-center gap-1 px-1.5 text-[#8c94a8]">
              <Columns className="h-3 w-3 text-sky-400" />
              <span className="hidden sm:inline">Split:</span>
            </span>
            {(
              [
                { id: "off", label: "Off" },
                { id: "raw", label: "Raw | Grade" },
                { id: "delog-only", label: "DeLog | Grade" },
              ] as const
            ).map((opt) => {
              const active = splitMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!videoAssetUrl}
                  onClick={() => onChangeSplitMode(opt.id)}
                  className={`rounded px-1.5 py-0.5 transition-colors disabled:opacity-40 ${
                    active
                      ? "bg-sky-500/25 text-sky-200 ring-1 ring-inset ring-sky-500/50"
                      : "text-[#9ca3b5] hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* On-Demand AI Color Cast Analyzer Trigger */}
          <button
            type="button"
            disabled={!videoAssetUrl || Boolean(videoError) || isAnalyzingCast}
            onClick={() => onAnalyzeColorCast()}
            title="Phân tích màu ám vùng Shadows / Midtones / Highlights trên frame hiện tại (chỉ chạy khi bấm)"
            className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-40 ${
              colorCastReport
                ? "border-violet-400/70 bg-violet-500/25 text-violet-100"
                : "border-[#2f3441] bg-[#1f232c] text-[#c3c9d8] hover:border-violet-400/60 hover:text-white"
            }`}
          >
            {isAnalyzingCast ? (
              <Loader2 className="h-3 w-3 animate-spin text-violet-300" />
            ) : (
              <ScanEye className="h-3 w-3 text-violet-400" />
            )}
            <span>Analyze Cast</span>
          </button>

          <button
            type="button"
            onMouseDown={() => onSetBypassAll(true)}
            onMouseUp={() => onSetBypassAll(false)}
            onMouseLeave={() => onSetBypassAll(false)}
            title="Hold button (or hold \ or B key) to temporarily bypass all grading and view raw source frame"
            className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              bypassAll
                ? "border-amber-400 bg-amber-500/25 text-amber-200"
                : "border-[#2f3441] bg-[#1f232c] text-[#aeb5c6] hover:border-[#434a5c] hover:text-white"
            }`}
          >
            <EyeOff className="h-3 w-3" />
            <span>{bypassAll ? "Bypassing (Raw)" : "Hold (B / \\): Raw"}</span>
          </button>
        </div>
      </div>

      {/* WebGL2 Cinema Canvas Viewport */}
      <div
        ref={viewportRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#08090b] p-3"
      >
        {/* Hidden HTML5 Video Element feeding WebGL2 TEXTURE_2D */}
        <video
          ref={videoRef}
          src={videoAssetUrl ?? undefined}
          crossOrigin="anonymous"
          playsInline
          muted={isMuted}
          loop={isLooping}
          onLoadedMetadata={onVideoLoadedMetadata}
          onLoadedData={onVideoLoadedData}
          onTimeUpdate={onVideoTimeUpdate}
          onPlay={() => onVideoPlayStateChange(true)}
          onPause={() => onVideoPlayStateChange(false)}
          onEnded={() => onVideoPlayStateChange(false)}
          onSeeked={onVideoSeeked}
          onError={(e) => {
            const mediaErr = e.currentTarget.error;
            if (mediaErr?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
              onVideoError(
                "Unsupported video codec or container (e.g. ProRes, 10-bit 4:2:2, or MKV). Convert a fast H.264 preview proxy with FFmpeg to view this clip."
              );
            } else if (mediaErr?.code === MediaError.MEDIA_ERR_DECODE) {
              onVideoError(
                "Video decode error. The file's codec or color subsampling is not natively decodable by the WebView. Try converting a preview proxy with FFmpeg."
              );
            } else {
              onVideoError(
                "Failed to play this video clip in the built-in player. Try converting a compatible H.264 preview proxy with FFmpeg."
              );
            }
          }}
          className="pointer-events-none absolute left-0 top-0 h-2 w-2 opacity-[0.001]"
        />

        <canvas
          ref={canvasRef}
          onClick={videoAssetUrl && !videoError ? onTogglePlay : undefined}
          className={`max-h-full max-w-full rounded-sm shadow-2xl shadow-black ring-1 ring-[#20242d] ${
            videoAssetUrl && !videoError ? "cursor-pointer object-contain" : "hidden"
          }`}
        />

        {/* Interactive Split-Screen Before / After Vertical Wipe Overlay */}
        {videoAssetUrl && !videoError && splitMode !== "off" && canvasBox && (
          <div
            style={{
              left: canvasBox.left,
              top: canvasBox.top,
              width: canvasBox.width,
              height: canvasBox.height,
            }}
            className="pointer-events-none absolute z-10 overflow-hidden"
          >
            {/* Side Badges */}
            <span className="absolute left-2 top-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#cbd2e1] ring-1 ring-white/15">
              {splitMode === "delog-only" ? "DeLog Only" : "Raw Log"}
            </span>
            <span className="absolute right-2 top-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-300 ring-1 ring-sky-400/30">
              Full Grade
            </span>

            {/* Vertical Wipe Line & Drag Handle */}
            <div
              style={{ left: `${splitX * 100}%` }}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                isDraggingSplitRef.current = true;
                updateSplitFromClientX(e.clientX);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onChangeSplitX(0.5);
              }}
              title="Drag to wipe Before / After (Double-click to center)"
              className="pointer-events-auto absolute bottom-0 top-0 -ml-2.5 flex w-5 cursor-ew-resize items-center justify-center"
            >
              <div className="h-full w-[2px] bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.95)]" />
              <div className="absolute flex h-7 w-5 items-center justify-center rounded-full border border-white/80 bg-[#151922]/90 text-white shadow-lg">
                <GripVertical className="h-3.5 w-3.5" />
              </div>
            </div>
          </div>
        )}

        {videoAssetUrl && videoError && (
          <div className="flex max-w-md flex-col items-center rounded-lg border border-rose-500/35 bg-[#151820]/95 px-6 py-6 text-center shadow-2xl">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/15 text-rose-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h2 className="mb-1.5 text-sm font-semibold text-[#f1f3f8]">
              Codec Playback Error
            </h2>
            <p className="mb-4 text-xs leading-relaxed text-[#a6adbf]">{videoError}</p>
            <button
              type="button"
              disabled={isConvertingProxy || ffmpegAvailable === false}
              onClick={onConvertPreviewProxy}
              className="flex items-center gap-1.5 rounded-md bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-[#111317] shadow transition-colors hover:bg-amber-400 disabled:opacity-45"
            >
              {isConvertingProxy ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Converting Preview Proxy...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Convert Preview Proxy</span>
                </>
              )}
            </button>
            {ffmpegAvailable === false && (
              <p className="mt-2.5 text-[11px] text-rose-300/90">
                FFmpeg not detected in PATH. Install FFmpeg to enable proxy conversion.
              </p>
            )}
          </div>
        )}

        {/* On-Demand Floating Color Cast Analysis Panel (Shadows / Midtones / Highlights) */}
        {colorCastReport && videoAssetUrl && !videoError && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute right-3 top-3 z-20 flex max-h-[calc(100%-24px)] w-80 flex-col overflow-hidden rounded-lg border border-violet-500/45 bg-[#12151e]/95 shadow-2xl backdrop-blur-md"
          >
            {/* Panel Header */}
            <div className="flex items-center justify-between border-b border-[#252a38] bg-[#181c28] px-3 py-2">
              <div className="flex items-center gap-1.5">
                <ScanEye className="h-3.5 w-3.5 text-violet-400" />
                <span className="text-[11px] font-semibold text-[#eef1f8]">
                  Color Cast Analysis
                </span>
              </div>
              <div className="flex items-center gap-1">
                <div className="flex rounded border border-[#2c3242] bg-[#10131a] p-0.5 text-[9px]">
                  <button
                    type="button"
                    onClick={() => onAnalyzeColorCast("graded")}
                    className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                      colorCastSource === "graded"
                        ? "bg-violet-500/30 text-violet-200"
                        : "text-[#8890a4] hover:text-white"
                    }`}
                  >
                    Graded
                  </button>
                  <button
                    type="button"
                    onClick={() => onAnalyzeColorCast("raw")}
                    className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                      colorCastSource === "raw"
                        ? "bg-violet-500/30 text-violet-200"
                        : "text-[#8890a4] hover:text-white"
                    }`}
                  >
                    Raw
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onAnalyzeColorCast(colorCastSource)}
                  title="Phân tích lại frame hiện tại"
                  className="rounded p-1 text-[#9ca3b5] hover:bg-[#252a38] hover:text-white"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={onCloseColorCastReport}
                  title="Đóng bảng phân tích"
                  className="rounded p-1 text-[#9ca3b5] hover:bg-[#252a38] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Summary & 3 Tonal Zone Cards */}
            <div className="space-y-2 overflow-y-auto p-2.5">
              <p className="rounded bg-[#1a1f2d] px-2.5 py-1.5 text-[11px] leading-relaxed text-[#cfd5e4]">
                {colorCastReport.overallSummary}
              </p>

              {(
                [
                  colorCastReport.shadows,
                  colorCastReport.midtones,
                  colorCastReport.highlights,
                ] as ZoneCastAnalysis[]
              ).map((z) => {
                const severityStyle =
                  z.severity === "strong"
                    ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                    : z.severity === "moderate"
                    ? "bg-amber-500/20 text-amber-200 border-amber-500/40"
                    : z.severity === "mild"
                    ? "bg-sky-500/20 text-sky-200 border-sky-500/40"
                    : "bg-emerald-500/15 text-emerald-300 border-emerald-500/35";
                const severityLabel =
                  z.severity === "strong"
                    ? "Mạnh"
                    : z.severity === "moderate"
                    ? "Trung bình"
                    : z.severity === "mild"
                    ? "Nhẹ"
                    : "Cân bằng";

                return (
                  <div
                    key={z.zone}
                    className="rounded-md border border-[#252a38] bg-[#161a24] p-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          style={{ backgroundColor: z.swatchHex }}
                          className="h-3 w-3 shrink-0 rounded-sm ring-1 ring-white/25"
                          title={`Avg RGB: ${z.avgRgb.join(", ")}`}
                        />
                        <span className="text-[11px] font-semibold text-[#e6e9f2]">
                          {z.label}
                        </span>
                        <span className="font-mono text-[9px] text-[#7c8499]">
                          {z.pixelCoveragePct}%
                        </span>
                      </div>
                      <span
                        className={`rounded border px-1.5 py-0.2 text-[9px] font-semibold ${severityStyle}`}
                      >
                        {severityLabel} ({z.strength}%)
                      </span>
                    </div>

                    <div className="mt-1 text-[11px] font-medium text-[#d5daea]">
                      {z.castName}
                    </div>

                    {/* Warm-Cool & Green-Magenta Axis Meters */}
                    <div className="mt-1.5 grid grid-cols-2 gap-2 text-[9px] text-[#8d95aa]">
                      <div>
                        <div className="flex justify-between font-mono">
                          <span>Cool</span>
                          <span className="text-[#cbd2e2]">
                            {z.warmCoolShift > 0 ? `+${z.warmCoolShift}` : z.warmCoolShift}
                          </span>
                          <span>Warm</span>
                        </div>
                        <div className="relative mt-0.5 h-1.5 rounded-full bg-gradient-to-r from-sky-500/50 via-[#2a3040] to-amber-500/50">
                          <div
                            style={{
                              left: `${Math.max(4, Math.min(96, 50 + z.warmCoolShift * 0.48))}%`,
                            }}
                            className="absolute top-1/2 h-2.5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between font-mono">
                          <span>Green</span>
                          <span className="text-[#cbd2e2]">
                            {z.tintShift > 0 ? `+${z.tintShift}` : z.tintShift}
                          </span>
                          <span>Mag</span>
                        </div>
                        <div className="relative mt-0.5 h-1.5 rounded-full bg-gradient-to-r from-emerald-500/50 via-[#2a3040] to-fuchsia-500/50">
                          <div
                            style={{
                              left: `${Math.max(4, Math.min(96, 50 + z.tintShift * 0.48))}%`,
                            }}
                            className="absolute top-1/2 h-2.5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                          />
                        </div>
                      </div>
                    </div>

                    <p className="mt-1.5 text-[10px] text-[#8c95ab]">{z.suggestion}</p>
                  </div>
                );
              })}

              {/* Optional One-Click Pre-LUT WB Neutralization */}
              {(colorCastReport.suggestedTempDelta !== 0 ||
                colorCastReport.suggestedTintDelta !== 0) && (
                <button
                  type="button"
                  onClick={() =>
                    onApplyColorCastFix(
                      colorCastReport.suggestedTempDelta,
                      colorCastReport.suggestedTintDelta
                    )
                  }
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-violet-400/50 bg-violet-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-violet-100 transition-colors hover:bg-violet-500/30"
                >
                  <Wand2 className="h-3.5 w-3.5 text-violet-300" />
                  <span>
                    Auto Balance Pre-LUT (Temp{" "}
                    {colorCastReport.suggestedTempDelta > 0 ? "+" : ""}
                    {colorCastReport.suggestedTempDelta}, Tint{" "}
                    {colorCastReport.suggestedTintDelta > 0 ? "+" : ""}
                    {colorCastReport.suggestedTintDelta})
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {!videoAssetUrl && (
          <div className="flex max-w-sm flex-col items-center rounded-lg border border-dashed border-[#2b303d] bg-[#13161d]/80 px-6 py-8 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-blue-500/15 text-blue-400">
              <Film className="h-5 w-5" />
            </div>
            <h2 className="mb-1 text-sm font-semibold text-[#e6e9f0]">No Video Clip Loaded</h2>
            <p className="mb-4 text-xs leading-relaxed text-[#7f879a]">
              Select a Video Folder on the left sidebar and click any{" "}
              <code className="text-[#bac1d1]">.mp4</code>,{" "}
              <code className="text-[#bac1d1]">.mov</code>, or{" "}
              <code className="text-[#bac1d1]">.mkv</code> clip to preview 3D{" "}
              <code className="text-[#bac1d1]">.cube</code> LUTs in real time at 60fps.
            </p>
            <button
              type="button"
              onClick={onPickVideoFolder}
              className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow transition-colors hover:bg-blue-500"
            >
              Open Video Folder
            </button>
          </div>
        )}
      </div>

      {/* Bottom Transport + Intensity + Quick Lossless Trim Deck */}
      <div className="shrink-0 border-t border-[#242832] bg-[#15181f] px-3 py-2">
        {/* Row 1: Playback Scrubber + Transport + Track 2 Color LUT Intensity */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Play / Mute / Loop Controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!videoAssetUrl}
              onClick={onTogglePlay}
              title="Play / Pause (Space)"
              className="flex h-7 w-7 items-center justify-center rounded bg-[#242935] text-white transition-colors hover:bg-[#313848] disabled:opacity-40"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              disabled={!videoAssetUrl}
              onClick={onToggleMute}
              title={isMuted ? "Unmute Audio" : "Mute Audio"}
              className={`flex h-7 w-7 items-center justify-center rounded border transition-colors disabled:opacity-40 ${
                isMuted
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                  : "border-[#2c313f] bg-[#1e222b] text-[#c2c7d4] hover:text-white"
              }`}
            >
              {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={onToggleLoop}
              title="Loop Playback"
              className={`flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors ${
                isLooping
                  ? "border-blue-500/50 bg-blue-500/20 text-blue-200"
                  : "border-[#2c313f] bg-[#1e222b] text-[#8d95a7] hover:text-white"
              }`}
            >
              <Repeat className="h-3 w-3" />
              <span>Loop</span>
            </button>
          </div>

          {/* Timeline Scrubber */}
          <div className="flex min-w-[180px] flex-1 items-center gap-2">
            <span className="w-12 text-right font-mono text-[11px] text-[#cbd0dc]">
              {formatSeconds(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(duration, 0.1)}
              step={0.02}
              disabled={!videoAssetUrl}
              value={Math.min(currentTime, Math.max(duration, 0.1))}
              onChange={(e) => onSeek(parseFloat(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer accent-blue-500 disabled:opacity-40"
            />
            <span className="w-12 font-mono text-[11px] text-[#7e8699]">
              {formatSeconds(duration)}
            </span>
          </div>

          {/* Creative Color LUT Intensity Slider (0% - 100%) for active layer */}
          <div className="flex items-center gap-2 rounded border border-[#2a2f3c] bg-[#1b1f28] px-2.5 py-1">
            <Sliders className="h-3.5 w-3.5 text-orange-400" />
            <span className="text-[11px] font-medium text-[#c8cdd9]">
              {activeLayerLabel} Intensity
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={creativeIntensity}
              onChange={(e) => onChangeIntensity(parseInt(e.target.value, 10))}
              onDoubleClick={() => onChangeIntensity(100)}
              title={
                hasCreativeLut
                  ? `Blend ${activeLayerLabel} Creative Color LUT (Double-click to reset to 100%)`
                  : `Attach a Creative Color LUT on ${activeLayerLabel} to see intensity blending`
              }
              className="h-1.5 w-24 cursor-pointer accent-orange-500"
            />
            <span className="w-9 text-right font-mono text-[11px] font-semibold text-orange-300">
              {creativeIntensity}%
            </span>
          </div>
        </div>

        {/* Row 1.5: Pre-LUT Basic GPU Grading (Exposure, Contrast, Temp, Tint, Saturation) */}
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded border border-[#252a35] bg-[#12151c] px-2.5 py-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#9ca3b5]">
            <Sun className="h-3.5 w-3.5 text-sky-400" />
            <span>Pre-LUT</span>
          </div>

          <div className="flex flex-1 flex-wrap items-center justify-around gap-x-3 gap-y-1">
            {/* Exposure (-2.0 .. +2.0 EV) */}
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-medium text-[#8d95a8]">Exp</span>
              <input
                type="range"
                min={-2}
                max={2}
                step={0.05}
                value={basicGrading.exposure}
                onChange={(e) =>
                  onChangeBasicGrading({
                    ...basicGrading,
                    exposure: parseFloat(e.target.value),
                  })
                }
                onDoubleClick={() =>
                  onChangeBasicGrading({ ...basicGrading, exposure: 0 })
                }
                title="Pre-LUT Exposure in EV stops (Double-click to reset)"
                className="h-1 w-20 cursor-pointer accent-sky-400"
              />
              <span className="w-10 text-right font-mono text-[10px] text-[#cbd2e1]">
                {basicGrading.exposure > 0 ? "+" : ""}
                {basicGrading.exposure.toFixed(2)}
              </span>
            </div>

            {/* Contrast (-100 .. +100) */}
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-medium text-[#8d95a8]">Cont</span>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={basicGrading.contrast}
                onChange={(e) =>
                  onChangeBasicGrading({
                    ...basicGrading,
                    contrast: parseInt(e.target.value, 10),
                  })
                }
                onDoubleClick={() =>
                  onChangeBasicGrading({ ...basicGrading, contrast: 0 })
                }
                title="Pre-LUT Contrast (Double-click to reset)"
                className="h-1 w-20 cursor-pointer accent-sky-400"
              />
              <span className="w-7 text-right font-mono text-[10px] text-[#cbd2e1]">
                {basicGrading.contrast > 0 ? `+${basicGrading.contrast}` : basicGrading.contrast}
              </span>
            </div>

            {/* White Balance Temperature (-100 .. +100) */}
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-medium text-[#8d95a8]">Temp</span>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={basicGrading.temperature}
                onChange={(e) =>
                  onChangeBasicGrading({
                    ...basicGrading,
                    temperature: parseInt(e.target.value, 10),
                  })
                }
                onDoubleClick={() =>
                  onChangeBasicGrading({ ...basicGrading, temperature: 0 })
                }
                title="White Balance Temperature: Cool <-> Warm (Double-click to reset)"
                className="h-1 w-20 cursor-pointer accent-amber-400"
              />
              <span className="w-7 text-right font-mono text-[10px] text-[#cbd2e1]">
                {basicGrading.temperature > 0
                  ? `+${basicGrading.temperature}`
                  : basicGrading.temperature}
              </span>
            </div>

            {/* White Balance Tint (-100 .. +100) */}
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-medium text-[#8d95a8]">Tint</span>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={basicGrading.tint}
                onChange={(e) =>
                  onChangeBasicGrading({
                    ...basicGrading,
                    tint: parseInt(e.target.value, 10),
                  })
                }
                onDoubleClick={() =>
                  onChangeBasicGrading({ ...basicGrading, tint: 0 })
                }
                title="White Balance Tint: Green <-> Magenta (Double-click to reset)"
                className="h-1 w-20 cursor-pointer accent-pink-400"
              />
              <span className="w-7 text-right font-mono text-[10px] text-[#cbd2e1]">
                {basicGrading.tint > 0 ? `+${basicGrading.tint}` : basicGrading.tint}
              </span>
            </div>

            {/* Saturation (-100 .. +100) */}
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-medium text-[#8d95a8]">Sat</span>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={basicGrading.saturation}
                onChange={(e) =>
                  onChangeBasicGrading({
                    ...basicGrading,
                    saturation: parseInt(e.target.value, 10),
                  })
                }
                onDoubleClick={() =>
                  onChangeBasicGrading({ ...basicGrading, saturation: 0 })
                }
                title="Pre-LUT Saturation (Double-click to reset)"
                className="h-1 w-20 cursor-pointer accent-emerald-400"
              />
              <span className="w-7 text-right font-mono text-[10px] text-[#cbd2e1]">
                {basicGrading.saturation > 0
                  ? `+${basicGrading.saturation}`
                  : basicGrading.saturation}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={!hasBasicAdjustments}
            onClick={onResetBasicGrading}
            title="Reset all Pre-LUT Basic Grading sliders to 0"
            className="flex items-center gap-1 rounded border border-[#2f3543] bg-[#1d212b] px-2 py-0.5 text-[10px] font-medium text-[#c5cbd8] transition-colors hover:border-sky-500/50 hover:text-white disabled:opacity-35"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            <span>Reset</span>
          </button>
        </div>

        {/* Row 2: Quick Lossless FFmpeg Trim Controls */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-[#252a35] bg-[#111319] px-2.5 py-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#9ca3b5]">
              <Scissors className="h-3.5 w-3.5 text-amber-400" />
              <span>Quick Lossless Trim</span>
            </div>

            {/* Start Time Input + Set In */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] text-[#7c8497]">Start (s)</label>
              <input
                type="number"
                min={0}
                max={Math.max(0, trimEndInput - 0.1)}
                step={0.1}
                disabled={!videoAssetUrl}
                value={Number.isFinite(trimStartInput) ? Number(trimStartInput.toFixed(2)) : 0}
                onChange={(e) => {
                  const val = Math.max(0, parseFloat(e.target.value) || 0);
                  onChangeTrimStart(val);
                }}
                className="w-16 rounded border border-[#2c313f] bg-[#1a1e27] px-1.5 py-0.5 font-mono text-[11px] text-[#e2e4e9] focus:border-amber-500 focus:outline-none disabled:opacity-40"
              />
              <button
                type="button"
                disabled={!videoAssetUrl || Boolean(trimInfo?.isTrimmed)}
                onClick={() => onChangeTrimStart(Number(currentTime.toFixed(2)))}
                title="Set Start to current playhead"
                className="rounded border border-[#2c313f] bg-[#1d212b] px-1.5 py-0.5 text-[10px] font-medium text-[#aeb5c6] hover:border-amber-500/50 hover:text-white disabled:opacity-40"
              >
                In
              </button>
            </div>

            {/* End Time Input + Set Out */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] text-[#7c8497]">End (s)</label>
              <input
                type="number"
                min={Math.min(maxTrimCeiling, trimStartInput + 0.1)}
                max={maxTrimCeiling}
                step={0.1}
                disabled={!videoAssetUrl}
                value={Number.isFinite(trimEndInput) ? Number(trimEndInput.toFixed(2)) : 0}
                onChange={(e) => {
                  const val = Math.max(0.1, parseFloat(e.target.value) || 0.1);
                  onChangeTrimEnd(val);
                }}
                className="w-16 rounded border border-[#2c313f] bg-[#1a1e27] px-1.5 py-0.5 font-mono text-[11px] text-[#e2e4e9] focus:border-amber-500 focus:outline-none disabled:opacity-40"
              />
              <button
                type="button"
                disabled={!videoAssetUrl || Boolean(trimInfo?.isTrimmed)}
                onClick={() =>
                  onChangeTrimEnd(Math.max(trimStartInput + 0.2, Number(currentTime.toFixed(2))))
                }
                title="Set End to current playhead"
                className="rounded border border-[#2c313f] bg-[#1d212b] px-1.5 py-0.5 text-[10px] font-medium text-[#aeb5c6] hover:border-amber-500/50 hover:text-white disabled:opacity-40"
              >
                Out
              </button>
            </div>

            <span className="text-[11px] text-[#6d7487]">
              Dur:{" "}
              <strong className="font-mono text-[#aeb5c6]">
                {Math.max(0, trimEndInput - trimStartInput).toFixed(1)}s
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {trimInfo?.isTrimmed && (
              <button
                type="button"
                onClick={onResetFullVideo}
                className="flex items-center gap-1 rounded border border-[#343a49] bg-[#20242f] px-2.5 py-1 text-[11px] font-medium text-[#d0d5e1] transition-colors hover:bg-[#2a2f3d] hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Full Clip</span>
              </button>
            )}

            <button
              type="button"
              disabled={!videoAssetUrl || isTrimming || trimEndInput <= trimStartInput + 0.05}
              onClick={onTrimAndPreview}
              title="Run lossless `ffmpeg -c copy` trim into a fast looping temp clip"
              className="flex items-center gap-1.5 rounded bg-amber-500 px-3 py-1 text-[11px] font-semibold text-[#111317] shadow transition-colors hover:bg-amber-400 disabled:opacity-40"
            >
              {isTrimming ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Trimming...</span>
                </>
              ) : (
                <>
                  <Scissors className="h-3 w-3" />
                  <span>Trim &amp; Preview</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
};
