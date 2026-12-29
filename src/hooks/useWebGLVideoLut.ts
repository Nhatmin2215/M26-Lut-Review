import { useEffect, useRef, useCallback } from "react";
import {
  BasicGradingParams,
  CreativeLutLayer,
  ParsedCubeLut,
  PipelineOrder,
  SplitCompareMode,
} from "../types";
import { LutWebGLRenderer } from "../webgl/LutWebGLRenderer";

type VideoWithFrameCallback = Omit<
  HTMLVideoElement,
  "requestVideoFrameCallback" | "cancelVideoFrameCallback"
> & {
  requestVideoFrameCallback?: (callback: (now: number, metadata: unknown) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

interface UseWebGLVideoLutParams {
  videoRef: React.RefObject<HTMLVideoElement>;
  canvasRef: React.RefObject<HTMLCanvasElement>;
  creativeLayers: CreativeLutLayer[];
  delogLut: ParsedCubeLut | null;
  pipelineOrder: PipelineOrder;
  basicGrading: BasicGradingParams;
  splitMode: SplitCompareMode;
  splitX: number; // 0..1
  bypassAll: boolean;
  isPlaying: boolean;
}

export function useWebGLVideoLut({
  videoRef,
  canvasRef,
  creativeLayers,
  delogLut,
  pipelineOrder,
  basicGrading,
  splitMode,
  splitX,
  bypassAll,
  isPlaying,
}: UseWebGLVideoLutParams) {
  const rendererRef = useRef<LutWebGLRenderer | null>(null);
  const rafRef = useRef<number | null>(null);
  const rvfcRef = useRef<number | null>(null);

  const renderSingleFrame = useCallback((uploadFromVideo: boolean) => {
    const renderer = rendererRef.current;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!renderer || !canvas) return;

    let targetW = 1280;
    let targetH = 720;

    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      // Cap internal render resolution to 1920px max edge for locked 60fps performance
      const maxEdge = 1920;
      const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
      targetW = Math.max(2, Math.round(video.videoWidth * scale));
      targetH = Math.max(2, Math.round(video.videoHeight * scale));

      if (uploadFromVideo && video.readyState >= 2) {
        renderer.updateSourceFrame(video);
      }
    }

    renderer.render(targetW, targetH);
  }, [videoRef, canvasRef]);

  // Initialize WebGL2 renderer once on mount
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new LutWebGLRenderer(canvas, false);
    rendererRef.current = renderer;
    renderer.render(1280, 720);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [canvasRef]);

  // Sync Track 2 (Creative Color LUT Stack) — only uploads changed 3D LUT textures
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setCreativeLutLayers(
      creativeLayers.map((layer) => ({
        lut: layer.parsedLut,
        intensity: layer.intensity / 100,
        enabled: layer.enabled,
      }))
    );
    renderSingleFrame(false);
  }, [creativeLayers, renderSingleFrame]);

  // Sync Track 3 (DeLog LUT) — instant GPU texture swap
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setDelogLut(delogLut);
    renderSingleFrame(false);
  }, [delogLut, renderSingleFrame]);

  // Sync Pipeline Order, Pre-LUT Basic Grading, Split-Screen & Bypass
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setPipelineOrder(pipelineOrder);
    renderer.setBasicGrading(basicGrading);
    renderer.setSplitComparison(splitMode, splitX);
    renderer.setBypassAll(bypassAll);
    renderSingleFrame(false);
  }, [
    pipelineOrder,
    basicGrading,
    splitMode,
    splitX,
    bypassAll,
    renderSingleFrame,
  ]);

  // Video frame-synced render loop (prefers requestVideoFrameCallback, falls back to rAF)
  useEffect(() => {
    const video = videoRef.current as VideoWithFrameCallback | null;

    const cancelPending = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (rvfcRef.current !== null && video?.cancelVideoFrameCallback) {
        video.cancelVideoFrameCallback(rvfcRef.current);
        rvfcRef.current = null;
      }
    };

    if (!isPlaying) {
      cancelPending();
      renderSingleFrame(true);
      return;
    }

    let active = true;

    if (video && typeof video.requestVideoFrameCallback === "function") {
      // Render immediately in case a frame is already ready, then sync to decoded frames
      renderSingleFrame(true);
      const onVideoFrame = () => {
        if (!active) return;
        renderSingleFrame(true);
        rvfcRef.current = video.requestVideoFrameCallback!(onVideoFrame);
      };
      rvfcRef.current = video.requestVideoFrameCallback(onVideoFrame);
    } else {
      const tick = () => {
        if (!active) return;
        renderSingleFrame(true);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    }

    return () => {
      active = false;
      cancelPending();
    };
  }, [isPlaying, renderSingleFrame, videoRef]);

  return {
    refreshVideoFrame: () => renderSingleFrame(true),
  };
}
