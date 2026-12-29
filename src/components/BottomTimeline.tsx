import React from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Eye,
  EyeOff,
  Film,
  Layers,
  Lock,
  Palette,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  CreativeLutLayer,
  FileItem,
  MAX_CREATIVE_LUT_LAYERS,
  PipelineOrder,
  TrimInfo,
} from "../types";
import { formatSeconds } from "../utils/timeFormat";
import { getBaseName } from "../utils/cubeParser";

interface BottomTimelineProps {
  activeVideo: FileItem | null;
  creativeLayers: CreativeLutLayer[];
  activeLayerIndex: number;
  activeDelogLut: FileItem | null;
  pipelineOrder: PipelineOrder;
  currentTime: number;
  duration: number;
  trimInfo: TrimInfo | null;
  onTogglePipelineOrder: () => void;
  onSelectActiveLayer: (index: number) => void;
  onAddCreativeLayer: () => void;
  onRemoveCreativeLayer: (index: number) => void;
  onClearCreativeLayerLut: (index: number) => void;
  onToggleCreativeLayerEnabled: (index: number) => void;
  onChangeCreativeLayerIntensity: (index: number, value: number) => void;
  onClearDelogLut: () => void;
  onSeek: (timeSec: number) => void;
}

export const BottomTimeline: React.FC<BottomTimelineProps> = ({
  activeVideo,
  creativeLayers,
  activeLayerIndex,
  activeDelogLut,
  pipelineOrder,
  currentTime,
  duration,
  trimInfo,
  onTogglePipelineOrder,
  onSelectActiveLayer,
  onAddCreativeLayer,
  onRemoveCreativeLayer,
  onClearCreativeLayerLut,
  onToggleCreativeLayerEnabled,
  onChangeCreativeLayerIntensity,
  onClearDelogLut,
  onSeek,
}) => {
  const isDelogFirst = pipelineOrder === "delog-first";
  const playheadPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  const activeCreativeCount = creativeLayers.filter(
    (l) => l.lutItem && l.enabled
  ).length;
  const canAddLayer = creativeLayers.length < MAX_CREATIVE_LUT_LAYERS;

  // Stack highest layer on top (like Premiere/DaVinci tracks: L2 sits above L1 above V1)
  const stackedLayerIndices = creativeLayers
    .map((_, idx) => idx)
    .reverse();

  const handleTrackSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!activeVideo || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  return (
    <section className="flex max-h-60 shrink-0 flex-col border-t border-[#262a35] bg-[#12141a]">
      {/* Pipeline Header Bar + Pass Order Toggle + Add LUT Layer */}
      <div className="flex h-7 shrink-0 items-center justify-between border-b border-[#222630] bg-[#171a22] px-3">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Lock className="h-3 w-3 text-[#8c94a8]" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9ca3b5]">
              Color Pipeline
            </span>
          </div>

          <button
            type="button"
            onClick={onTogglePipelineOrder}
            title={
              isDelogFirst
                ? "Current: DeLog -> Creative Stack (for Rec.709 Creative LUTs). Click to switch to Creative -> DeLog."
                : "Current: Creative Stack -> DeLog (for Log-space Creative LUTs). Click to switch to DeLog -> Creative."
            }
            className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
              isDelogFirst
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                : "border-orange-500/50 bg-orange-500/15 text-orange-200 hover:bg-orange-500/25"
            }`}
          >
            <ArrowLeftRight className="h-3 w-3" />
            <span>
              {isDelogFirst
                ? "Order: DeLog → Creative (Rec.709)"
                : "Order: Creative → DeLog (Log)"}
            </span>
          </button>

          <button
            type="button"
            disabled={!canAddLayer}
            onClick={onAddCreativeLayer}
            title={
              canAddLayer
                ? `Add another Creative LUT layer to stack on top (${creativeLayers.length}/${MAX_CREATIVE_LUT_LAYERS})`
                : `Maximum ${MAX_CREATIVE_LUT_LAYERS} Creative LUT layers reached`
            }
            className="flex items-center gap-1 rounded border border-orange-500/45 bg-orange-500/15 px-2 py-0.5 text-[10px] font-semibold text-orange-200 transition-colors hover:border-orange-400 hover:bg-orange-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            <span>
              Add LUT Layer ({creativeLayers.length}/{MAX_CREATIVE_LUT_LAYERS})
            </span>
          </button>
        </div>

        {/* Visual Shader Order Pill */}
        <div className="hidden items-center gap-1.5 text-[10px] font-medium lg:flex">
          <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-blue-300">
            1. Source + Pre-Grade
          </span>
          <ArrowRight className="h-3 w-3 text-[#5e6577]" />
          {isDelogFirst ? (
            <>
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                2. DeLog (V3)
              </span>
              <ArrowRight className="h-3 w-3 text-[#5e6577]" />
              <span className="rounded bg-orange-500/15 px-1.5 py-0.5 text-orange-300">
                3. Creative Stack ({activeCreativeCount} active)
              </span>
            </>
          ) : (
            <>
              <span className="rounded bg-orange-500/15 px-1.5 py-0.5 text-orange-300">
                2. Creative Stack ({activeCreativeCount} active)
              </span>
              <ArrowRight className="h-3 w-3 text-[#5e6577]" />
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                3. DeLog (V3)
              </span>
            </>
          )}
          <ArrowRight className="h-3 w-3 text-[#5e6577]" />
          <span className="rounded bg-[#252934] px-1.5 py-0.5 text-[#d1d5e0]">
            WebGL2 Output
          </span>
        </div>
      </div>

      {/* Scrollable Stacked Tracks */}
      <div className="flex min-h-0 flex-1 overflow-y-auto">
        {/* Track Headers Column */}
        <div className="flex w-56 shrink-0 flex-col divide-y divide-[#20242e] border-r border-[#242832] bg-[#151820]">
          {/* Track 3 Header (Top): DeLog LUT */}
          <div className="flex h-10 shrink-0 items-center justify-between px-3">
            <div className="flex items-center gap-2">
              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                V3
              </span>
              <div>
                <div className="text-[11px] font-semibold text-[#e2e4e9]">DeLog LUT</div>
                <div className="text-[9px] text-emerald-400/80">
                  {isDelogFirst ? "Pass 1 (First)" : "Pass Last (Output)"}
                </div>
              </div>
            </div>
            <Layers className="h-3.5 w-3.5 text-emerald-400/70" />
          </div>

          {/* Track 2 Headers: Stacked Creative LUT Layers */}
          {stackedLayerIndices.map((layerIdx) => {
            const layer = creativeLayers[layerIdx];
            const isSelected = activeLayerIndex === layerIdx;
            return (
              <div
                key={layer.id}
                onClick={() => onSelectActiveLayer(layerIdx)}
                className={`flex h-10 shrink-0 cursor-pointer items-center justify-between px-3 transition-colors ${
                  isSelected
                    ? "bg-orange-500/12 ring-1 ring-inset ring-orange-500/35"
                    : "hover:bg-[#1a1e28]"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                      isSelected
                        ? "bg-orange-500 text-black"
                        : "bg-orange-500/20 text-orange-300"
                    }`}
                  >
                    L{layerIdx + 1}
                  </span>
                  <div>
                    <div className="flex items-center gap-1 text-[11px] font-semibold text-[#e2e4e9]">
                      <span>Color LUT {layerIdx + 1}</span>
                      {isSelected && (
                        <span className="rounded bg-orange-500/20 px-1 text-[8px] font-bold uppercase text-orange-300">
                          Target
                        </span>
                      )}
                    </div>
                    <div className="text-[9px] text-orange-400/80">
                      {layer.enabled ? `Blend ${layer.intensity}%` : "Bypassed"}
                    </div>
                  </div>
                </div>
                <Palette
                  className={`h-3.5 w-3.5 ${
                    isSelected ? "text-orange-400" : "text-orange-400/50"
                  }`}
                />
              </div>
            );
          })}

          {/* Track 1 Header (Bottom): Source Video */}
          <div className="flex h-10 shrink-0 items-center justify-between px-3">
            <div className="flex items-center gap-2">
              <span className="rounded bg-blue-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-300">
                V1
              </span>
              <div>
                <div className="text-[11px] font-semibold text-[#e2e4e9]">Source Video</div>
                <div className="text-[9px] text-blue-400/80">Base Log / Camera Clip</div>
              </div>
            </div>
            <Film className="h-3.5 w-3.5 text-blue-400/70" />
          </div>
        </div>

        {/* Track Lanes Area + Unified Playhead */}
        <div
          onClick={handleTrackSeek}
          className="relative flex min-w-0 flex-1 cursor-pointer flex-col divide-y divide-[#1d212a] bg-[#0f1116] px-2"
        >
          {/* Playhead Indicator Line */}
          {activeVideo && (
            <div
              style={{ left: `calc(${playheadPct}%)` }}
              className="pointer-events-none absolute bottom-0 top-0 z-20 w-[2px] bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.8)]"
            >
              <div className="-ml-[4px] h-2 w-2.5 rounded-b-sm bg-red-500" />
            </div>
          )}

          {/* Track 3 Lane (Top): DeLog LUT */}
          <div className="flex h-10 shrink-0 items-center py-1">
            {activeDelogLut ? (
              <div
                onClick={(e) => e.stopPropagation()}
                className="flex h-full w-full items-center justify-between rounded border border-emerald-500/50 bg-gradient-to-r from-emerald-950/80 via-emerald-900/45 to-emerald-950/80 px-3"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                  <span className="truncate text-xs font-semibold text-emerald-100">
                    {getBaseName(activeDelogLut.name)}
                  </span>
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.2 text-[10px] text-emerald-300">
                    {isDelogFirst ? "Input Transform (First)" : "Output Transform (Last)"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onClearDelogLut}
                  title="Remove DeLog LUT from Track 3"
                  className="rounded p-0.5 text-emerald-300/70 hover:bg-emerald-500/20 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex h-full w-full items-center justify-center rounded border border-dashed border-[#232834] text-[11px] text-[#565d70]">
                Track 3 Bypassed — Click a DeLog LUT in Left Sidebar to attach
              </div>
            )}
          </div>

          {/* Track 2 Lanes: Stacked Creative LUT Layers */}
          {stackedLayerIndices.map((layerIdx) => {
            const layer = creativeLayers[layerIdx];
            const isSelected = activeLayerIndex === layerIdx;
            const hasLut = Boolean(layer.lutItem);

            return (
              <div
                key={layer.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectActiveLayer(layerIdx);
                }}
                className="flex h-10 shrink-0 items-center py-1"
              >
                {hasLut && layer.lutItem ? (
                  <div
                    className={`flex h-full w-full items-center justify-between gap-2 rounded border px-3 transition-colors ${
                      !layer.enabled
                        ? "border-[#323846] bg-[#161922]/80 opacity-65"
                        : isSelected
                        ? "border-orange-400/80 bg-gradient-to-r from-orange-950/90 via-orange-900/50 to-orange-950/90 ring-1 ring-inset ring-orange-400/30"
                        : "border-orange-500/45 bg-gradient-to-r from-orange-950/65 via-orange-900/35 to-orange-950/65"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          layer.enabled ? "bg-orange-400" : "bg-[#5f677a]"
                        }`}
                      />
                      <span className="truncate text-xs font-semibold text-orange-100">
                        {getBaseName(layer.lutItem.name)}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {/* Per-Layer Intensity Slider */}
                      <div className="flex items-center gap-1.5">
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={layer.intensity}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            onChangeCreativeLayerIntensity(
                              layerIdx,
                              parseInt(e.target.value, 10)
                            )
                          }
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            onChangeCreativeLayerIntensity(layerIdx, 100);
                          }}
                          title={`Layer ${layerIdx + 1} Intensity (Double-click to reset to 100%)`}
                          className="h-1 w-20 cursor-pointer accent-orange-400"
                        />
                        <span className="w-8 text-right font-mono text-[10px] font-semibold text-orange-200">
                          {layer.intensity}%
                        </span>
                      </div>

                      {/* Bypass / Enable Toggle */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleCreativeLayerEnabled(layerIdx);
                        }}
                        title={
                          layer.enabled
                            ? `Disable Layer ${layerIdx + 1}`
                            : `Enable Layer ${layerIdx + 1}`
                        }
                        className={`rounded p-0.5 transition-colors ${
                          layer.enabled
                            ? "text-orange-200 hover:bg-orange-500/20"
                            : "text-[#7a8296] hover:bg-[#252a36] hover:text-white"
                        }`}
                      >
                        {layer.enabled ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {/* Clear LUT from this Layer */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onClearCreativeLayerLut(layerIdx);
                        }}
                        title={`Detach LUT from Layer ${layerIdx + 1}`}
                        className="rounded p-0.5 text-orange-300/75 hover:bg-orange-500/20 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>

                      {/* Delete Extra Layer (only for L2+) */}
                      {layerIdx > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveCreativeLayer(layerIdx);
                          }}
                          title={`Delete Layer ${layerIdx + 1}`}
                          className="rounded p-0.5 text-rose-300/75 hover:bg-rose-500/20 hover:text-rose-200"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div
                    className={`flex h-full w-full items-center justify-between rounded border border-dashed px-3 text-[11px] transition-colors ${
                      isSelected
                        ? "border-orange-500/60 bg-orange-500/5 text-orange-200/80"
                        : "border-[#232834] text-[#565d70] hover:border-[#343b4c]"
                    }`}
                  >
                    <span className="truncate">
                      Layer {layerIdx + 1} Empty —{" "}
                      {isSelected
                        ? "Click a LUT in Color LUT Gallery to attach here"
                        : "Click this row to target Layer " + (layerIdx + 1)}
                    </span>
                    {layerIdx > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveCreativeLayer(layerIdx);
                        }}
                        title={`Delete empty Layer ${layerIdx + 1}`}
                        className="rounded p-0.5 text-[#7a8296] hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Track 1 Lane (Bottom): Source Video */}
          <div className="flex h-10 shrink-0 items-center py-1">
            {activeVideo ? (
              <div className="flex h-full w-full items-center justify-between rounded border border-blue-500/50 bg-gradient-to-r from-blue-950/85 via-blue-900/45 to-blue-950/85 px-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-blue-400" />
                  <span className="truncate text-xs font-semibold text-blue-100">
                    {activeVideo.name}
                  </span>
                </div>
                <div className="shrink-0 font-mono text-[11px] text-blue-200/90">
                  {trimInfo?.isTrimmed
                    ? `Trimmed: ${formatSeconds(trimInfo.startSec)} → ${formatSeconds(
                        trimInfo.endSec
                      )} (${formatSeconds(trimInfo.endSec - trimInfo.startSec)})`
                    : `Full Clip: 00:00.0 → ${formatSeconds(duration)}`}
                </div>
              </div>
            ) : (
              <div className="flex h-full w-full items-center justify-center rounded border border-dashed border-[#232834] text-[11px] text-[#565d70]">
                No Source Video Loaded — Select a video clip from Left Sidebar
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
