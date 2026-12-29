import {
  ColorCastReport,
  ColorCastSeverity,
  ZoneCastAnalysis,
} from "../types";

interface ZoneAccumulator {
  rSum: number;
  gSum: number;
  bSum: number;
  count: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function classifyCast(
  warmCool: number,
  tint: number,
  strength: number
): { severity: ColorCastSeverity; castName: string; suggestion: string } {
  if (strength < 6) {
    return {
      severity: "neutral",
      castName: "Trung tính (Cân bằng tốt)",
      suggestion: "Không cần bù màu đáng kể ở vùng này.",
    };
  }

  const severity: ColorCastSeverity =
    strength < 16 ? "mild" : strength < 30 ? "moderate" : "strong";

  const angle = Math.atan2(tint, warmCool) * (180 / Math.PI); // -180..180
  // warmCool > 0 = Warm (Red/Yellow), warmCool < 0 = Cool (Blue/Cyan)
  // tint > 0 = Magenta, tint < 0 = Green
  let castName = "Ám màu nhẹ";
  let suggestion = "";

  if (angle >= -25 && angle < 25) {
    castName = "Ám vàng cam (Ấm)";
    suggestion = "Giảm Temp (kéo về xanh dương) để trung hòa.";
  } else if (angle >= 25 && angle < 70) {
    castName = "Ám đỏ hồng (Ấm + Magenta)";
    suggestion = "Giảm nhẹ Temp và kéo Tint về phía Green (-).";
  } else if (angle >= 70 && angle < 115) {
    castName = "Ám tím hồng (Magenta)";
    suggestion = "Kéo Tint về phía Green (-) để khử ám tím.";
  } else if (angle >= 115 && angle < 155) {
    castName = "Ám xanh tím (Lạnh + Magenta)";
    suggestion = "Tăng Temp (+) và kéo Tint về Green (-).";
  } else if (angle >= 155 || angle < -155) {
    castName = "Ám xanh dương (Lạnh)";
    suggestion = "Tăng Temp (+) về phía ấm để cân bằng.";
  } else if (angle >= -155 && angle < -115) {
    castName = "Ám xanh Cyan (Lạnh + Green)";
    suggestion = "Tăng Temp (+) và kéo Tint về Magenta (+).";
  } else if (angle >= -115 && angle < -70) {
    castName = "Ám xanh lá (Green)";
    suggestion = "Kéo Tint về phía Magenta (+) để khử ám xanh lá.";
  } else {
    castName = "Ám vàng xanh (Ấm + Green)";
    suggestion = "Giảm nhẹ Temp (-) và tăng Tint (+) về Magenta.";
  }

  return { severity, castName, suggestion };
}

function finalizeZone(
  zone: "shadows" | "midtones" | "highlights",
  label: string,
  acc: ZoneAccumulator,
  totalPixels: number
): ZoneCastAnalysis {
  if (acc.count === 0 || totalPixels === 0) {
    return {
      zone,
      label,
      pixelCoveragePct: 0,
      avgRgb: [0, 0, 0],
      warmCoolShift: 0,
      tintShift: 0,
      strength: 0,
      severity: "neutral",
      castName: "Không đủ dữ liệu vùng này",
      swatchHex: "#555a66",
      suggestion: "Frame hiện tại có rất ít pixel thuộc vùng sáng này.",
    };
  }

  const r = acc.rSum / acc.count;
  const g = acc.gSum / acc.count;
  const b = acc.bSum / acc.count;

  // Normalize by zone luminance so shadows/highlights are comparable without blowing up near black
  const luma = Math.max(0.2126 * r + 0.7152 * g + 0.0722 * b, 18);
  const rn = r / luma;
  const gn = g / luma;
  const bn = b / luma;

  // Warm-Cool axis: R vs B; Tint axis: Magenta (R+B)/2 vs Green (G)
  const warmCoolRaw = (rn - bn) * 0.5;
  const tintRaw = ((rn + bn) * 0.5 - gn);

  const warmCoolShift = clamp(Math.round(warmCoolRaw * 160), -100, 100);
  const tintShift = clamp(Math.round(tintRaw * 180), -100, 100);
  const strength = clamp(
    Math.round(Math.hypot(warmCoolShift, tintShift)),
    0,
    100
  );

  const { severity, castName, suggestion } = classifyCast(
    warmCoolShift,
    tintShift,
    strength
  );

  // Amplified swatch around neutral gray (145) so user clearly sees the cast hue
  const swatchR = clamp(145 + (rn - 1) * 140, 35, 255);
  const swatchG = clamp(145 + (gn - 1) * 140, 35, 255);
  const swatchB = clamp(145 + (bn - 1) * 140, 35, 255);

  return {
    zone,
    label,
    pixelCoveragePct: Math.round((acc.count / totalPixels) * 100),
    avgRgb: [Math.round(r), Math.round(g), Math.round(b)],
    warmCoolShift,
    tintShift,
    strength,
    severity,
    castName,
    swatchHex: rgbToHex(swatchR, swatchG, swatchB),
    suggestion,
  };
}

/**
 * Independent, on-demand tonal color cast analyzer.
 * Samples an RGBA pixel buffer (from either the graded WebGL2 canvas or raw <video> frame),
 * separates pixels into Shadows / Midtones / Highlights by Rec.709 luminance, and computes
 * warm/cool & green/magenta cast vectors without running any background loops.
 */
export function analyzeRgbaColorCast(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  source: "graded" | "raw"
): ColorCastReport {
  const shadowsAcc: ZoneAccumulator = { rSum: 0, gSum: 0, bSum: 0, count: 0 };
  const midtonesAcc: ZoneAccumulator = { rSum: 0, gSum: 0, bSum: 0, count: 0 };
  const highlightsAcc: ZoneAccumulator = { rSum: 0, gSum: 0, bSum: 0, count: 0 };

  const totalPixels = Math.max(1, width * height);

  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];

    // Rec.709 luma normalized 0..1
    const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

    // Ignore clipped pure black (< 0.025) and clipped pure white (> 0.975)
    if (luma < 0.025 || luma > 0.975) continue;

    if (luma < 0.28) {
      shadowsAcc.rSum += r;
      shadowsAcc.gSum += g;
      shadowsAcc.bSum += b;
      shadowsAcc.count += 1;
    } else if (luma < 0.72) {
      midtonesAcc.rSum += r;
      midtonesAcc.gSum += g;
      midtonesAcc.bSum += b;
      midtonesAcc.count += 1;
    } else {
      highlightsAcc.rSum += r;
      highlightsAcc.gSum += g;
      highlightsAcc.bSum += b;
      highlightsAcc.count += 1;
    }
  }

  const shadows = finalizeZone("shadows", "Shadows (Vùng tối)", shadowsAcc, totalPixels);
  const midtones = finalizeZone("midtones", "Midtones (Trung tính)", midtonesAcc, totalPixels);
  const highlights = finalizeZone("highlights", "Highlights (Vùng sáng)", highlightsAcc, totalPixels);

  // Weighted neutral correction suggestion (prioritizes midtones + highlights)
  const weightedWarmCool =
    midtones.warmCoolShift * 0.55 +
    highlights.warmCoolShift * 0.3 +
    shadows.warmCoolShift * 0.15;
  const weightedTint =
    midtones.tintShift * 0.55 +
    highlights.tintShift * 0.3 +
    shadows.tintShift * 0.15;

  const suggestedTempDelta = clamp(Math.round(-weightedWarmCool * 0.55), -45, 45);
  const suggestedTintDelta = clamp(Math.round(-weightedTint * 0.55), -45, 45);

  const strongest = [shadows, midtones, highlights].reduce((a, b) =>
    b.strength > a.strength ? b : a
  );

  let overallSummary: string;
  if (strongest.severity === "neutral") {
    overallSummary =
      "Cân bằng màu tổng thể khá tốt trên cả 3 vùng sáng (Shadows, Midtones, Highlights).";
  } else {
    overallSummary = `Ám màu rõ nhất ở ${strongest.label}: ${strongest.castName} (mức ${strongest.strength}%).`;
  }

  return {
    source,
    analyzedAt: Date.now(),
    frameWidth: width,
    frameHeight: height,
    shadows,
    midtones,
    highlights,
    overallSummary,
    suggestedTempDelta,
    suggestedTintDelta,
  };
}

/** Captures a compact 240px-wide frame from an HTMLVideoElement or HTMLCanvasElement for instant analysis */
export function captureFrameForAnalysis(
  sourceEl: HTMLVideoElement | HTMLCanvasElement,
  source: "graded" | "raw"
): ColorCastReport | null {
  const srcW =
    sourceEl instanceof HTMLVideoElement ? sourceEl.videoWidth : sourceEl.width;
  const srcH =
    sourceEl instanceof HTMLVideoElement ? sourceEl.videoHeight : sourceEl.height;

  if (srcW <= 0 || srcH <= 0) return null;

  const maxW = 240;
  const scale = Math.min(1, maxW / srcW);
  const w = Math.max(16, Math.round(srcW * scale));
  const h = Math.max(16, Math.round(srcH * scale));

  const offscreen = document.createElement("canvas");
  offscreen.width = w;
  offscreen.height = h;
  const ctx = offscreen.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(sourceEl, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  return analyzeRgbaColorCast(imageData.data, w, h, source);
}
