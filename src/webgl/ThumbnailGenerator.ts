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
  private renderWidth = THUMB_WIDTH;
  private renderHeight = THUMB_HEIGHT;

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

    this.renderWidth = THUMB_WIDTH;
    this.renderHeight = THUMB_HEIGHT;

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

  /**
   * Uploads the current HTMLVideoElement frame directly to the GPU WebGL2 texture
   * (bypassing 2D canvas drawImage which can return black frames on WebView2 DXVA).
   */
  public captureVideoFrame(video: HTMLVideoElement): boolean {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return false;
    }

    try {
      const aspect = video.videoWidth / video.videoHeight;
      if (aspect >= 1) {
        this.renderWidth = THUMB_WIDTH;
        this.renderHeight = Math.max(48, Math.min(THUMB_WIDTH, Math.round(THUMB_WIDTH / aspect)));
      } else {
        this.renderHeight = THUMB_HEIGHT;
        this.renderWidth = Math.max(48, Math.min(THUMB_WIDTH, Math.round(THUMB_HEIGHT * aspect)));
      }
      this.renderer.updateSourceFrame(video);
      return true;
    } catch {
      return false;
    }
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
    this.renderer.render(this.renderWidth, this.renderHeight);
    return this.canvas.toDataURL("image/jpeg", 0.72);
  }

  public dispose(): void {
    this.renderer.dispose();
  }
}
