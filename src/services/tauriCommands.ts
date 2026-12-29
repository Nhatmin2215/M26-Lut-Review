import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { tempDir, join } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";

export async function pickFolderDialog(title: string): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  if (typeof selected === "string" && selected.trim().length > 0) {
    return selected;
  }
  return null;
}

export async function scanFolder(dirPath: string, extensions: string[]): Promise<string[]> {
  return invoke<string[]>("scan_folder", {
    dirPath,
    extensions,
  });
}

export async function trimVideo(
  inputPath: string,
  startSec: number,
  durationSec: number,
  outputPath?: string
): Promise<string> {
  let targetOutput = outputPath ?? "";
  if (!targetOutput) {
    try {
      const osTemp = await tempDir();
      const extMatch = inputPath.match(/\.([a-zA-Z0-9]+)$/);
      const ext = extMatch ? extMatch[1] : "mp4";
      targetOutput = await join(
        osTemp,
        "lut_studio_previews",
        `lut_studio_trim_${Date.now()}.${ext}`
      );
    } catch {
      // Fallback: Rust backend generates a temp path if outputPath is empty
      targetOutput = "";
    }
  }

  return invoke<string>("trim_video", {
    inputPath,
    startSec,
    durationSec,
    outputPath: targetOutput,
  });
}

export interface FfmpegStatus {
  available: boolean;
  path: string | null;
}

export async function checkFfmpeg(): Promise<FfmpegStatus> {
  return invoke<FfmpegStatus>("check_ffmpeg");
}

export async function cleanupTempPreviews(): Promise<void> {
  return invoke<void>("cleanup_temp_previews");
}

export async function convertPreviewProxy(inputPath: string): Promise<string> {
  return invoke<string>("convert_preview_proxy", {
    inputPath,
  });
}

export async function revealInFolder(filePath: string): Promise<void> {
  return invoke<void>("reveal_in_folder", {
    filePath,
  });
}

export async function readTextFile(filePath: string): Promise<string> {
  return invoke<string>("read_text_file", {
    filePath,
  });
}

export async function parseCubeLutBinary(filePath: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("parse_cube_lut", {
    filePath,
  });
}

export async function getVideoThumbnail(filePath: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("get_video_thumbnail", {
    filePath,
  });
}

export function toAssetUrl(localPath: string): string {
  return convertFileSrc(localPath);
}
