import { ParsedCubeLut } from "../types";

/**
 * Parses an Adobe .cube 3D LUT file into a Float32Array (RGBA) ready for WebGL2 TEXTURE_3D.
 * Supports TITLE, LUT_3D_SIZE, DOMAIN_MIN, DOMAIN_MAX, and ignores '#' comments.
 */
export function parseCubeFile(rawText: string, filePath: string): ParsedCubeLut {
  const lines = rawText.split(/\r?\n/);

  let title = getBaseName(filePath);
  let size = 0;
  let domainMin: [number, number, number] = [0.0, 0.0, 0.0];
  let domainMax: [number, number, number] = [1.0, 1.0, 1.0];

  let rgbaData: Float32Array | null = null;
  let writeOffset = 0;
  let expectedTriplets = 0;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    // Strip inline comments if present outside TITLE quotes
    if (!line.toUpperCase().startsWith("TITLE")) {
      const hashIdx = line.indexOf("#");
      if (hashIdx !== -1) {
        line = line.slice(0, hashIdx).trim();
        if (!line) continue;
      }
    }

    const upper = line.toUpperCase();

    if (upper.startsWith("TITLE")) {
      const match = line.match(/^TITLE\s+"?([^"]*)"?$/i);
      if (match && match[1].trim()) {
        title = match[1].trim();
      }
      continue;
    }

    if (upper.startsWith("LUT_1D_SIZE")) {
      throw new Error("1D .cube LUTs are not supported. Please select a 3D .cube LUT.");
    }

    if (upper.startsWith("LUT_3D_SIZE")) {
      const parts = line.split(/\s+/);
      const parsedSize = parseInt(parts[1], 10);
      if (!Number.isFinite(parsedSize) || parsedSize < 2 || parsedSize > 256) {
        throw new Error(`Invalid LUT_3D_SIZE: ${parts[1] ?? "unknown"}`);
      }
      size = parsedSize;
      expectedTriplets = size * size * size;
      rgbaData = new Float32Array(expectedTriplets * 4);
      continue;
    }

    if (upper.startsWith("DOMAIN_MIN")) {
      const parts = line.split(/\s+/);
      if (parts.length >= 4) {
        const r = parseFloat(parts[1]);
        const g = parseFloat(parts[2]);
        const b = parseFloat(parts[3]);
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
          domainMin = [r, g, b];
        }
      }
      continue;
    }

    if (upper.startsWith("DOMAIN_MAX")) {
      const parts = line.split(/\s+/);
      if (parts.length >= 4) {
        const r = parseFloat(parts[1]);
        const g = parseFloat(parts[2]);
        const b = parseFloat(parts[3]);
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
          domainMax = [r, g, b];
        }
      }
      continue;
    }

    if (upper.startsWith("LUT_3D_INPUT_RANGE")) {
      const parts = line.split(/\s+/);
      if (parts.length >= 3) {
        const minVal = parseFloat(parts[1]);
        const maxVal = parseFloat(parts[2]);
        if (Number.isFinite(minVal) && Number.isFinite(maxVal)) {
          domainMin = [minVal, minVal, minVal];
          domainMax = [maxVal, maxVal, maxVal];
        }
      }
      continue;
    }

    // Parse RGB float triplet line
    const firstCode = line.charCodeAt(0);
    const looksNumeric =
      (firstCode >= 48 && firstCode <= 57) || // 0-9
      firstCode === 45 || // '-'
      firstCode === 43 || // '+'
      firstCode === 46; // '.'

    if (!looksNumeric) {
      continue;
    }

    if (!rgbaData) {
      throw new Error("Malformed .cube file: RGB data encountered before LUT_3D_SIZE.");
    }

    if (writeOffset >= expectedTriplets * 4) {
      break;
    }

    const parts = line.split(/\s+/);
    if (parts.length < 3) {
      continue;
    }

    const r = parseFloat(parts[0]);
    const g = parseFloat(parts[1]);
    const b = parseFloat(parts[2]);

    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
      continue;
    }

    rgbaData[writeOffset] = r;
    rgbaData[writeOffset + 1] = g;
    rgbaData[writeOffset + 2] = b;
    rgbaData[writeOffset + 3] = 1.0;
    writeOffset += 4;
  }

  if (!rgbaData || size === 0) {
    throw new Error("Missing LUT_3D_SIZE header in .cube file.");
  }

  const actualTriplets = writeOffset / 4;
  if (actualTriplets < expectedTriplets) {
    throw new Error(
      `Incomplete .cube LUT data: expected ${expectedTriplets} triplets (${size}^3), got ${actualTriplets}.`
    );
  }

  return {
    path: filePath,
    title,
    size,
    domainMin,
    domainMax,
    data: rgbaData,
  };
}

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const UTF8_DECODER = new TextDecoder("utf-8");

/**
 * Decodes the binary `LUT3` buffer returned by Rust `parse_cube_lut` into `ParsedCubeLut`
 * using a zero-copy `Float32Array` view on little-endian architectures (x86_64 & ARM64).
 */
export function decodeCubeBinary(
  payload: ArrayBuffer | Uint8Array,
  filePath: string
): ParsedCubeLut {
  let buffer: ArrayBuffer;
  let baseOffset = 0;
  let byteLength = 0;

  if (payload instanceof Uint8Array) {
    if (payload.byteOffset % 4 === 0) {
      buffer = payload.buffer as ArrayBuffer;
      baseOffset = payload.byteOffset;
      byteLength = payload.byteLength;
    } else {
      buffer = payload.buffer.slice(
        payload.byteOffset,
        payload.byteOffset + payload.byteLength
      ) as ArrayBuffer;
      baseOffset = 0;
      byteLength = buffer.byteLength;
    }
  } else {
    buffer = payload;
    baseOffset = 0;
    byteLength = payload.byteLength;
  }

  if (byteLength < 36) {
    throw new Error("Invalid binary LUT response: header too short.");
  }

  const view = new DataView(buffer, baseOffset, byteLength);
  const m0 = view.getUint8(0);
  const m1 = view.getUint8(1);
  const m2 = view.getUint8(2);
  const m3 = view.getUint8(3);
  // "LUT3" = 0x4C, 0x55, 0x54, 0x33
  if (m0 !== 0x4c || m1 !== 0x55 || m2 !== 0x54 || m3 !== 0x33) {
    throw new Error("Invalid binary LUT magic header.");
  }

  const size = view.getUint32(4, true);
  const domainMin: [number, number, number] = [
    view.getFloat32(8, true),
    view.getFloat32(12, true),
    view.getFloat32(16, true),
  ];
  const domainMax: [number, number, number] = [
    view.getFloat32(20, true),
    view.getFloat32(24, true),
    view.getFloat32(28, true),
  ];

  const titleLen = view.getUint32(32, true);
  const paddedTitleLen = (titleLen + 3) & ~3;
  const headerSize = 36 + paddedTitleLen;
  const floatCount = size * size * size * 4;
  const expectedPayloadBytes = floatCount * 4;

  if (byteLength < headerSize + expectedPayloadBytes) {
    throw new Error("Truncated binary LUT data buffer.");
  }

  const titleBytes = new Uint8Array(buffer, baseOffset + 36, titleLen);
  const decodedTitle = UTF8_DECODER.decode(titleBytes).trim();
  const title = decodedTitle || getBaseName(filePath);

  let data: Float32Array;
  if (IS_LITTLE_ENDIAN) {
    data = new Float32Array(buffer, baseOffset + headerSize, floatCount);
  } else {
    data = new Float32Array(floatCount);
    let offset = headerSize;
    for (let i = 0; i < floatCount; i++) {
      data[i] = view.getFloat32(offset, true);
      offset += 4;
    }
  }

  return {
    path: filePath,
    title,
    size,
    domainMin,
    domainMax,
    data,
  };
}

/**
 * Memory-bounded LRU cache for parsed 3D LUTs.
 * Evicts least-recently-used LUTs when exceeding either `maxEntries` or `maxBytes`.
 */
export class LutLruCache {
  private map = new Map<string, ParsedCubeLut>();
  private totalBytes = 0;
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  constructor(maxEntries = 45, maxBytes = 150 * 1024 * 1024) {
    this.maxEntries = Math.max(2, maxEntries);
    this.maxBytes = Math.max(16 * 1024 * 1024, maxBytes);
  }

  public get(filePath: string): ParsedCubeLut | undefined {
    const existing = this.map.get(filePath);
    if (!existing) return undefined;
    // Promote to most-recently-used
    this.map.delete(filePath);
    this.map.set(filePath, existing);
    return existing;
  }

  public set(filePath: string, lut: ParsedCubeLut): void {
    const prev = this.map.get(filePath);
    if (prev) {
      this.totalBytes -= prev.data.byteLength;
      this.map.delete(filePath);
    }

    const entryBytes = lut.data.byteLength;

    while (
      this.map.size > 0 &&
      (this.map.size >= this.maxEntries || this.totalBytes + entryBytes > this.maxBytes)
    ) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      if (oldest) {
        this.totalBytes -= oldest.data.byteLength;
      }
      this.map.delete(oldestKey);
    }

    this.map.set(filePath, lut);
    this.totalBytes += entryBytes;
  }

  /**
   * Evicts cached LUTs belonging to `folderPath` (except any paths in `keepPaths`),
   * used when switching LUT folders to immediately reclaim RAM.
   */
  public evictFolder(folderPath: string | null, keepPaths?: Set<string>): void {
    if (!folderPath) return;
    const normRoot = folderPath.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() + "/";
    for (const [key, lut] of Array.from(this.map.entries())) {
      if (keepPaths?.has(key)) continue;
      const normKey = key.replace(/\\/g, "/").toLowerCase();
      if (normKey.startsWith(normRoot)) {
        this.totalBytes -= lut.data.byteLength;
        this.map.delete(key);
      }
    }
  }

  public clear(): void {
    this.map.clear();
    this.totalBytes = 0;
  }
}

export function getBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const last = normalized.split("/").pop() || filePath;
  return last.replace(/\.cube$/i, "");
}

export function formatFileItem(fullPath: string, rootDir: string) {
  const normFull = fullPath.replace(/\\/g, "/");
  const normRoot = rootDir.replace(/\\/g, "/").replace(/\/+$/, "");
  const name = normFull.split("/").pop() || normFull;
  let relativeLabel = name;
  if (normFull.startsWith(normRoot + "/")) {
    relativeLabel = normFull.slice(normRoot.length + 1);
  }
  return {
    path: fullPath,
    name,
    relativeLabel,
  };
}
