export interface FileItem {
  path: string;
  name: string;
  relativeLabel: string;
}

export interface ParsedCubeLut {
  path: string;
  title: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** RGBA Float32Array of length size * size * size * 4 for WebGL2 TEXTURE_3D (RGBA16F) */
  data: Float32Array;
}

export interface TrimInfo {
  isTrimmed: boolean;
  originalPath: string;
  activePlaybackPath: string;
  startSec: number;
  endSec: number;
}

export type PipelineOrder = "creative-first" | "delog-first";

export type SplitCompareMode = "off" | "raw" | "delog-only";

export interface BasicGradingParams {
  /** Exposure compensation in EV stops (-2.0 .. +2.0) */
  exposure: number;
  /** Contrast adjustment (-100 .. +100) */
  contrast: number;
  /** White balance temperature: cool <-> warm (-100 .. +100) */
  temperature: number;
  /** White balance tint: green <-> magenta (-100 .. +100) */
  tint: number;
  /** Color saturation (-100 .. +100) */
  saturation: number;
}

export const DEFAULT_BASIC_GRADING: BasicGradingParams = {
  exposure: 0,
  contrast: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
};

export interface ContextMenuState {
  visible: boolean;
  x: number;
  y: number;
  lut: FileItem | null;
}

export const MAX_CREATIVE_LUT_LAYERS = 4;

export interface CreativeLutLayer {
  id: string;
  lutItem: FileItem | null;
  parsedLut: ParsedCubeLut | null;
  /** Blend intensity 0..100 */
  intensity: number;
  enabled: boolean;
}

export type ColorCastSeverity = "neutral" | "mild" | "moderate" | "strong";

export interface ZoneCastAnalysis {
  zone: "shadows" | "midtones" | "highlights";
  label: string;
  pixelCoveragePct: number;
  /** Average RGB (0..255) in this tonal zone */
  avgRgb: [number, number, number];
  /** Warm (+) vs Cool (-) shift normalized -100..+100 */
  warmCoolShift: number;
  /** Magenta (+) vs Green (-) shift normalized -100..+100 */
  tintShift: number;
  /** Cast magnitude 0..100 */
  strength: number;
  severity: ColorCastSeverity;
  /** Human-readable cast description (e.g. "Ám xanh dương (Cool)" / "Trung tính") */
  castName: string;
  /** Hex swatch preview of the detected tint */
  swatchHex: string;
  /** Short correction hint */
  suggestion: string;
}

export interface ColorCastReport {
  source: "graded" | "raw";
  analyzedAt: number;
  frameWidth: number;
  frameHeight: number;
  shadows: ZoneCastAnalysis;
  midtones: ZoneCastAnalysis;
  highlights: ZoneCastAnalysis;
  overallSummary: string;
  /** Suggested Pre-LUT WB delta (Temp/Tint) to neutralize midtone/overall cast */
  suggestedTempDelta: number;
  suggestedTintDelta: number;
}
