import { ParsedCubeLut, PipelineOrder } from "../types";
import { LutWebGLRenderer } from "./LutWebGLRenderer";

const THUMB_WIDTH = 160;
const THUMB_HEIGHT = 90;

/**
 * Generates live 160x90 LUT preview thumbnails from a captured video frame
 * (or a rich color-chart fallback frame if no video is loaded yet),
 * honoring the exact same Track 2 (Creative LUT) -> Track 3 (DeLog LUT) pipeline.
 */
export class ThumbnailGenerator {
  private canvas: HTMLCanvasElement;
  private renderer: LutWebGLRenderer;
  private frameBufferCanvas: HTMLCanvasElement;
  private frameCtx: CanvasRenderingContext2D;
  private currentDelogPath: string | null = null;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = THUMB_WIDTH;
    this.canvas.height = THUMB_HEIGHT;
    this.renderer = new LutWebGLRenderer(this.canvas, true);

    this.frameBufferCanvas = document.createElement("canvas");
    this.frameBufferCanvas.width = THUMB_WIDTH;
    this.frameBufferCanvas.height = THUMB_HEIGHT;
    const ctx = this.frameBufferCanvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to initialize 2D frame capture canvas.");
    }
    this.frameCtx = ctx;
    this.drawTestPattern();
  }

  /** Draws a cinema color-reference test chart when no video frame is loaded yet */
  public drawTestPattern(): void {
    const ctx = this.frameCtx;
    const w = THUMB_WIDTH;
    const h = THUMB_HEIGHT;

    // Smooth sky-to-warm skin-tone gradient top half
    const grad = ctx.createLinearGradient(0, 0, w, h * 0.65);
    grad.addColorStop(0, "#24476e");
    grad.addColorStop(0.45, "#c98b6b");
    grad.addColorStop(1, "#e2b89b");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h * 0.65);

    // Color chips row (shadows, foliage, teal, skin, amber, crimson)
    const swatches = ["#1b1e24", "#3b6e4c", "#2d7d90", "#d39572", "#d99b26", "#a8383b"];
    const swWidth = w / swatches.length;
    swatches.forEach((hex, idx) => {
      ctx.fillStyle = hex;
      ctx.fillRect(idx * swWidth, h * 0.65, swWidth + 0.5, h * 0.22);
    });

    // Grayscale ramp bottom strip
    const lumaGrad = ctx.createLinearGradient(0, 0, w, 0);
    lumaGrad.addColorStop(0, "#080808");
    lumaGrad.addColorStop(0.5, "#7f7f7f");
    lumaGrad.addColorStop(1, "#f5f5f5");
    ctx.fillStyle = lumaGrad;
    ctx.fillRect(0, h * 0.87, w, h * 0.13);

    this.renderer.updateSourceFrame(this.frameBufferCanvas);
  }

  /** Captures the current HTMLVideoElement frame scaled to 160x90 (letterboxed cleanly) */
  public captureVideoFrame(video: HTMLVideoElement): boolean {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return false;
    }

    const ctx = this.frameCtx;
    ctx.fillStyle = "#0a0b0d";
    ctx.fillRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);

    const srcAspect = video.videoWidth / video.videoHeight;
    const dstAspect = THUMB_WIDTH / THUMB_HEIGHT;

    let drawW = THUMB_WIDTH;
    let drawH = THUMB_HEIGHT;
    let offsetX = 0;
    let offsetY = 0;

    if (srcAspect > dstAspect) {
      drawH = THUMB_WIDTH / srcAspect;
      offsetY = (THUMB_HEIGHT - drawH) * 0.5;
    } else {
      drawW = THUMB_HEIGHT * srcAspect;
      offsetX = (THUMB_WIDTH - drawW) * 0.5;
    }

    ctx.drawImage(video, offsetX, offsetY, drawW, drawH);
    this.renderer.updateSourceFrame(this.frameBufferCanvas);
    return true;
  }

  public setDelogLut(delogLut: ParsedCubeLut | null): void {
    const nextPath = delogLut?.path ?? null;
    if (this.currentDelogPath === nextPath) return;
    this.currentDelogPath = nextPath;
    this.renderer.setDelogLut(delogLut);
  }

  public setPipelineOrder(order: PipelineOrder): void {
    this.renderer.setPipelineOrder(order);
  }

  /** Renders a single candidate Creative Color LUT into a compact JPEG data URL */
  public renderThumbnail(creativeLut: ParsedCubeLut, intensity = 1.0): string {
    this.renderer.setCreativeLut(creativeLut);
    this.renderer.setCreativeIntensity(intensity);
    this.renderer.render(THUMB_WIDTH, THUMB_HEIGHT);
    return this.canvas.toDataURL("image/jpeg", 0.82);
  }

  public dispose(): void {
    this.renderer.dispose();
  }
}
