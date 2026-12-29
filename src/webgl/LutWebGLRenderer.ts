import {
  BasicGradingParams,
  DEFAULT_BASIC_GRADING,
  MAX_CREATIVE_LUT_LAYERS,
  ParsedCubeLut,
  PipelineOrder,
  SplitCompareMode,
} from "../types";

export interface RendererCreativeLayerInput {
  lut: ParsedCubeLut | null;
  /** 0..1 */
  intensity: number;
  enabled: boolean;
}

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

out vec2 v_uv;

void main() {
  // Fullscreen triangle strip: (-1,-1), (1,-1), (-1,1), (1,1)
  vec2 pos = vec2(
    (gl_VertexID & 1) == 0 ? -1.0 : 1.0,
    (gl_VertexID & 2) == 0 ? -1.0 : 1.0
  );
  // Flip Y in UV space so HTML5 <video> and <canvas> sources render upright
  // without mutating UNPACK_FLIP_Y_WEBGL state (which affects 3D textures).
  v_uv = vec2(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_videoTex;

// Track 2: Up to 4 stacked Creative Color LUT layers
uniform sampler3D u_creativeLut0;
uniform sampler3D u_creativeLut1;
uniform sampler3D u_creativeLut2;
uniform sampler3D u_creativeLut3;
uniform int u_creativeEnabled[4];
uniform float u_creativeSize[4];
uniform vec3 u_creativeDomainMin[4];
uniform vec3 u_creativeDomainMax[4];
uniform float u_creativeIntensity[4];

// Track 3: DeLog LUT
uniform bool u_hasDelogLut;
uniform sampler3D u_delogLut;
uniform float u_delogSize;
uniform vec3 u_delogDomainMin;
uniform vec3 u_delogDomainMax;

// Pipeline pass order: false = Creative Stack -> DeLog, true = DeLog -> Creative Stack
uniform bool u_delogFirst;

// Pre-LUT Basic Grading uniforms
uniform float u_exposure;    // EV stops (-2..+2)
uniform float u_contrast;    // -1..+1
uniform float u_temp;        // -1..+1
uniform float u_tint;        // -1..+1
uniform float u_saturation;  // -1..+1

// Split-screen comparison: 0 = off, 1 = Raw | Full Grade, 2 = DeLog-only | Full Grade
uniform int u_splitMode;
uniform float u_splitX;

// Temporary A/B bypass toggle
uniform bool u_bypassAll;

vec3 sampleLut3D(
  sampler3D lutTex,
  vec3 rgb,
  float lutSize,
  vec3 domainMin,
  vec3 domainMax
) {
  vec3 range = max(domainMax - domainMin, vec3(1e-5));
  vec3 normalized = clamp((rgb - domainMin) / range, 0.0, 1.0);
  float scale = (lutSize - 1.0) / lutSize;
  float offset = 0.5 / lutSize;
  return texture(lutTex, normalized * scale + offset).rgb;
}

vec3 applyBasicGrade(vec3 c) {
  // 1. Exposure (EV stops)
  c *= exp2(u_exposure);

  // 2. White Balance (Temperature & Tint) with Rec.709 luminance preservation
  vec3 wbGain = vec3(
    1.0 + u_temp * 0.22 + u_tint * 0.10,
    1.0 - u_tint * 0.16,
    1.0 - u_temp * 0.22 + u_tint * 0.10
  );
  float wbLuma = dot(wbGain, vec3(0.2126, 0.7152, 0.0722));
  c *= wbGain / max(wbLuma, 1e-4);

  // 3. Contrast around mid-gray pivot (0.42)
  float contrastFactor = u_contrast >= 0.0
    ? (1.0 + u_contrast * 1.2)
    : (1.0 / (1.0 - u_contrast * 0.85));
  c = (c - 0.42) * contrastFactor + 0.42;

  // 4. Saturation (Rec.709 luma)
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, 1.0 + u_saturation);

  return max(c, vec3(0.0));
}

vec3 applyCreativeStack(vec3 c) {
  if (u_creativeEnabled[0] != 0) {
    vec3 g0 = sampleLut3D(u_creativeLut0, c, u_creativeSize[0], u_creativeDomainMin[0], u_creativeDomainMax[0]);
    c = mix(c, g0, clamp(u_creativeIntensity[0], 0.0, 1.0));
  }
  if (u_creativeEnabled[1] != 0) {
    vec3 g1 = sampleLut3D(u_creativeLut1, c, u_creativeSize[1], u_creativeDomainMin[1], u_creativeDomainMax[1]);
    c = mix(c, g1, clamp(u_creativeIntensity[1], 0.0, 1.0));
  }
  if (u_creativeEnabled[2] != 0) {
    vec3 g2 = sampleLut3D(u_creativeLut2, c, u_creativeSize[2], u_creativeDomainMin[2], u_creativeDomainMax[2]);
    c = mix(c, g2, clamp(u_creativeIntensity[2], 0.0, 1.0));
  }
  if (u_creativeEnabled[3] != 0) {
    vec3 g3 = sampleLut3D(u_creativeLut3, c, u_creativeSize[3], u_creativeDomainMin[3], u_creativeDomainMax[3]);
    c = mix(c, g3, clamp(u_creativeIntensity[3], 0.0, 1.0));
  }
  return c;
}

vec3 applyDelogPass(vec3 c) {
  if (!u_hasDelogLut) return c;
  return sampleLut3D(
    u_delogLut,
    c,
    u_delogSize,
    u_delogDomainMin,
    u_delogDomainMax
  );
}

void main() {
  vec4 src = texture(u_videoTex, v_uv);
  vec3 rawColor = src.rgb;
  vec3 color = rawColor;

  if (!u_bypassAll) {
    if (u_splitMode != 0 && v_uv.x < u_splitX) {
      // Left side of split-screen wipe: Raw (1) or DeLog-only baseline (2)
      color = (u_splitMode == 2) ? applyDelogPass(rawColor) : rawColor;
    } else {
      // Full Grade: Pre-LUT Basic Grade -> configurable 3D LUT stack + DeLog order
      color = applyBasicGrade(rawColor);
      if (u_delogFirst) {
        color = applyDelogPass(color);
        color = applyCreativeStack(color);
      } else {
        color = applyCreativeStack(color);
        color = applyDelogPass(color);
      }
    }
  }

  outColor = vec4(clamp(color, 0.0, 1.0), src.a);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error("Failed to allocate WebGL2 shader.");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile error: ${info}`);
  }
  return shader;
}

interface CreativeSlotState {
  tex: WebGLTexture | null;
  sourceRef: ParsedCubeLut | null;
  enabled: boolean;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  intensity: number;
}

/**
 * High-performance WebGL2 3D LUT renderer supporting up to 4 stacked Creative LUT layers
 * plus a dedicated DeLog LUT pass with configurable pipeline order.
 */
export class LutWebGLRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;

  private videoTex: WebGLTexture;
  private fallbackLut3D: WebGLTexture;
  private creativeSlots: CreativeSlotState[];
  private delogLutTex: WebGLTexture | null = null;
  private delogSourceRef: ParsedCubeLut | null = null;

  private hasDelog = false;
  private delogSize = 2;
  private delogDomainMin: [number, number, number] = [0, 0, 0];
  private delogDomainMax: [number, number, number] = [1, 1, 1];

  private delogFirst = false;
  private basicGrading: BasicGradingParams = { ...DEFAULT_BASIC_GRADING };
  private splitModeInt = 0;
  private splitX = 0.5;
  private bypassAll = false;

  private uniforms: {
    u_videoTex: WebGLUniformLocation | null;
    u_creativeLut0: WebGLUniformLocation | null;
    u_creativeLut1: WebGLUniformLocation | null;
    u_creativeLut2: WebGLUniformLocation | null;
    u_creativeLut3: WebGLUniformLocation | null;
    u_creativeEnabled: WebGLUniformLocation | null;
    u_creativeSize: WebGLUniformLocation | null;
    u_creativeDomainMin: WebGLUniformLocation | null;
    u_creativeDomainMax: WebGLUniformLocation | null;
    u_creativeIntensity: WebGLUniformLocation | null;
    u_hasDelogLut: WebGLUniformLocation | null;
    u_delogLut: WebGLUniformLocation | null;
    u_delogSize: WebGLUniformLocation | null;
    u_delogDomainMin: WebGLUniformLocation | null;
    u_delogDomainMax: WebGLUniformLocation | null;
    u_delogFirst: WebGLUniformLocation | null;
    u_exposure: WebGLUniformLocation | null;
    u_contrast: WebGLUniformLocation | null;
    u_temp: WebGLUniformLocation | null;
    u_tint: WebGLUniformLocation | null;
    u_saturation: WebGLUniformLocation | null;
    u_splitMode: WebGLUniformLocation | null;
    u_splitX: WebGLUniformLocation | null;
    u_bypassAll: WebGLUniformLocation | null;
  };

  constructor(canvas: HTMLCanvasElement, preserveDrawingBuffer = false) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer,
      powerPreference: "high-performance",
    });

    if (!gl) {
      throw new Error("WebGL2 is not supported on this device/webview.");
    }
    this.gl = gl;

    this.creativeSlots = Array.from({ length: MAX_CREATIVE_LUT_LAYERS }, () => ({
      tex: null,
      sourceRef: null,
      enabled: false,
      size: 2,
      domainMin: [0, 0, 0],
      domainMax: [1, 1, 1],
      intensity: 1.0,
    }));

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);

    const program = gl.createProgram();
    if (!program) {
      throw new Error("Failed to create WebGL2 shader program.");
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`WebGL2 program link error: ${info}`);
    }

    this.program = program;

    const vao = gl.createVertexArray();
    if (!vao) {
      throw new Error("Failed to create WebGL2 VAO.");
    }
    this.vao = vao;

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    // Source 2D texture (Texture Unit 0)
    const videoTex = gl.createTexture();
    if (!videoTex) {
      throw new Error("Failed to create 2D video texture.");
    }
    this.videoTex = videoTex;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([14, 15, 18, 255])
    );

    // Identity 2x2x2 fallback TEXTURE_3D so units 1..5 always have a valid 3D texture bound
    this.fallbackLut3D = this.createIdentityLut3D();

    this.uniforms = {
      u_videoTex: gl.getUniformLocation(program, "u_videoTex"),
      u_creativeLut0: gl.getUniformLocation(program, "u_creativeLut0"),
      u_creativeLut1: gl.getUniformLocation(program, "u_creativeLut1"),
      u_creativeLut2: gl.getUniformLocation(program, "u_creativeLut2"),
      u_creativeLut3: gl.getUniformLocation(program, "u_creativeLut3"),
      u_creativeEnabled: gl.getUniformLocation(program, "u_creativeEnabled"),
      u_creativeSize: gl.getUniformLocation(program, "u_creativeSize"),
      u_creativeDomainMin: gl.getUniformLocation(program, "u_creativeDomainMin"),
      u_creativeDomainMax: gl.getUniformLocation(program, "u_creativeDomainMax"),
      u_creativeIntensity: gl.getUniformLocation(program, "u_creativeIntensity"),
      u_hasDelogLut: gl.getUniformLocation(program, "u_hasDelogLut"),
      u_delogLut: gl.getUniformLocation(program, "u_delogLut"),
      u_delogSize: gl.getUniformLocation(program, "u_delogSize"),
      u_delogDomainMin: gl.getUniformLocation(program, "u_delogDomainMin"),
      u_delogDomainMax: gl.getUniformLocation(program, "u_delogDomainMax"),
      u_delogFirst: gl.getUniformLocation(program, "u_delogFirst"),
      u_exposure: gl.getUniformLocation(program, "u_exposure"),
      u_contrast: gl.getUniformLocation(program, "u_contrast"),
      u_temp: gl.getUniformLocation(program, "u_temp"),
      u_tint: gl.getUniformLocation(program, "u_tint"),
      u_saturation: gl.getUniformLocation(program, "u_saturation"),
      u_splitMode: gl.getUniformLocation(program, "u_splitMode"),
      u_splitX: gl.getUniformLocation(program, "u_splitX"),
      u_bypassAll: gl.getUniformLocation(program, "u_bypassAll"),
    };

    gl.useProgram(this.program);
    gl.uniform1i(this.uniforms.u_videoTex, 0);
    gl.uniform1i(this.uniforms.u_creativeLut0, 1);
    gl.uniform1i(this.uniforms.u_creativeLut1, 2);
    gl.uniform1i(this.uniforms.u_creativeLut2, 3);
    gl.uniform1i(this.uniforms.u_creativeLut3, 4);
    gl.uniform1i(this.uniforms.u_delogLut, 5);
  }

  private createIdentityLut3D(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) {
      throw new Error("Failed to create fallback 3D LUT texture.");
    }
    const identity = new Float32Array(2 * 2 * 2 * 4);
    let idx = 0;
    for (let b = 0; b < 2; b++) {
      for (let g = 0; g < 2; g++) {
        for (let r = 0; r < 2; r++) {
          identity[idx++] = r;
          identity[idx++] = g;
          identity[idx++] = b;
          identity[idx++] = 1.0;
        }
      }
    }
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, 2, 2, 2, 0, gl.RGBA, gl.FLOAT, identity);
    return tex;
  }

  private buildLutTexture(lut: ParsedCubeLut): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) {
      throw new Error("Failed to allocate 3D LUT texture.");
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGBA16F,
      lut.size,
      lut.size,
      lut.size,
      0,
      gl.RGBA,
      gl.FLOAT,
      lut.data
    );
    return tex;
  }

  /** Sync up to 4 stacked Creative LUT layers; re-uploads 3D textures only when LUT reference changes */
  public setCreativeLutLayers(layers: RendererCreativeLayerInput[]): void {
    const gl = this.gl;
    for (let i = 0; i < MAX_CREATIVE_LUT_LAYERS; i++) {
      const slot = this.creativeSlots[i];
      const input = layers[i];
      const nextLut = input?.lut ?? null;

      if (slot.sourceRef !== nextLut) {
        if (slot.tex) {
          gl.deleteTexture(slot.tex);
          slot.tex = null;
        }
        slot.sourceRef = nextLut;
        if (nextLut) {
          slot.tex = this.buildLutTexture(nextLut);
          slot.size = nextLut.size;
          slot.domainMin = nextLut.domainMin;
          slot.domainMax = nextLut.domainMax;
        } else {
          slot.size = 2;
          slot.domainMin = [0, 0, 0];
          slot.domainMax = [1, 1, 1];
        }
      }

      slot.enabled = Boolean(nextLut && (input?.enabled ?? true));
      slot.intensity = Math.max(0, Math.min(1, input?.intensity ?? 1.0));
    }
  }

  /** Single-LUT helper (used by ThumbnailGenerator) */
  public setCreativeLut(lut: ParsedCubeLut | null): void {
    const currentIntensity = this.creativeSlots[0].intensity;
    this.setCreativeLutLayers([{ lut, intensity: currentIntensity, enabled: true }]);
  }

  public setCreativeIntensity(intensityZeroToOne: number): void {
    this.creativeSlots[0].intensity = Math.max(0, Math.min(1, intensityZeroToOne));
  }

  /** Attach or clear Track 3 (DeLog LUT) */
  public setDelogLut(lut: ParsedCubeLut | null): void {
    const gl = this.gl;
    if (this.delogSourceRef === lut) return;

    if (this.delogLutTex) {
      gl.deleteTexture(this.delogLutTex);
      this.delogLutTex = null;
    }
    this.delogSourceRef = lut;

    if (!lut) {
      this.hasDelog = false;
      return;
    }

    this.delogLutTex = this.buildLutTexture(lut);
    this.hasDelog = true;
    this.delogSize = lut.size;
    this.delogDomainMin = lut.domainMin;
    this.delogDomainMax = lut.domainMax;
  }

  public setPipelineOrder(order: PipelineOrder): void {
    this.delogFirst = order === "delog-first";
  }

  public setBasicGrading(params: BasicGradingParams): void {
    this.basicGrading = params;
  }

  public setSplitComparison(mode: SplitCompareMode, splitX: number): void {
    this.splitModeInt = mode === "raw" ? 1 : mode === "delog-only" ? 2 : 0;
    this.splitX = Math.max(0, Math.min(1, splitX));
  }

  public setBypassAll(bypass: boolean): void {
    this.bypassAll = bypass;
  }

  /** Uploads a video frame or 2D canvas source into Texture Unit 0 */
  public updateSourceFrame(source: TexImageSource): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  /** Renders the current frame through the multi-layer shader pipeline */
  public render(width: number, height: number): void {
    const gl = this.gl;
    if (gl.canvas.width !== width || gl.canvas.height !== height) {
      gl.canvas.width = width;
      gl.canvas.height = height;
    }

    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);

    // Unit 0: Source Video
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);

    // Units 1..4: Track 2 Creative Color LUT stack
    const enabledArr = new Int32Array(MAX_CREATIVE_LUT_LAYERS);
    const sizeArr = new Float32Array(MAX_CREATIVE_LUT_LAYERS);
    const domainMinArr = new Float32Array(MAX_CREATIVE_LUT_LAYERS * 3);
    const domainMaxArr = new Float32Array(MAX_CREATIVE_LUT_LAYERS * 3);
    const intensityArr = new Float32Array(MAX_CREATIVE_LUT_LAYERS);

    for (let i = 0; i < MAX_CREATIVE_LUT_LAYERS; i++) {
      const slot = this.creativeSlots[i];
      gl.activeTexture(gl.TEXTURE1 + i);
      gl.bindTexture(gl.TEXTURE_3D, slot.tex ?? this.fallbackLut3D);

      enabledArr[i] = slot.enabled ? 1 : 0;
      sizeArr[i] = slot.size;
      domainMinArr[i * 3] = slot.domainMin[0];
      domainMinArr[i * 3 + 1] = slot.domainMin[1];
      domainMinArr[i * 3 + 2] = slot.domainMin[2];
      domainMaxArr[i * 3] = slot.domainMax[0];
      domainMaxArr[i * 3 + 1] = slot.domainMax[1];
      domainMaxArr[i * 3 + 2] = slot.domainMax[2];
      intensityArr[i] = slot.intensity;
    }

    // Unit 5: Track 3 DeLog LUT
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_3D, this.delogLutTex ?? this.fallbackLut3D);

    gl.uniform1iv(this.uniforms.u_creativeEnabled, enabledArr);
    gl.uniform1fv(this.uniforms.u_creativeSize, sizeArr);
    gl.uniform3fv(this.uniforms.u_creativeDomainMin, domainMinArr);
    gl.uniform3fv(this.uniforms.u_creativeDomainMax, domainMaxArr);
    gl.uniform1fv(this.uniforms.u_creativeIntensity, intensityArr);

    gl.uniform1i(this.uniforms.u_hasDelogLut, this.hasDelog ? 1 : 0);
    gl.uniform1f(this.uniforms.u_delogSize, this.delogSize);
    gl.uniform3fv(this.uniforms.u_delogDomainMin, this.delogDomainMin);
    gl.uniform3fv(this.uniforms.u_delogDomainMax, this.delogDomainMax);

    gl.uniform1i(this.uniforms.u_delogFirst, this.delogFirst ? 1 : 0);

    gl.uniform1f(
      this.uniforms.u_exposure,
      Math.max(-2, Math.min(2, this.basicGrading.exposure))
    );
    gl.uniform1f(
      this.uniforms.u_contrast,
      Math.max(-1, Math.min(1, this.basicGrading.contrast / 100))
    );
    gl.uniform1f(
      this.uniforms.u_temp,
      Math.max(-1, Math.min(1, this.basicGrading.temperature / 100))
    );
    gl.uniform1f(
      this.uniforms.u_tint,
      Math.max(-1, Math.min(1, this.basicGrading.tint / 100))
    );
    gl.uniform1f(
      this.uniforms.u_saturation,
      Math.max(-1, Math.min(1, this.basicGrading.saturation / 100))
    );

    gl.uniform1i(this.uniforms.u_splitMode, this.splitModeInt);
    gl.uniform1f(this.uniforms.u_splitX, this.splitX);

    gl.uniform1i(this.uniforms.u_bypassAll, this.bypassAll ? 1 : 0);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  public dispose(): void {
    const gl = this.gl;
    for (const slot of this.creativeSlots) {
      if (slot.tex) gl.deleteTexture(slot.tex);
      slot.tex = null;
      slot.sourceRef = null;
    }
    if (this.delogLutTex) gl.deleteTexture(this.delogLutTex);
    gl.deleteTexture(this.fallbackLut3D);
    gl.deleteTexture(this.videoTex);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }
}
