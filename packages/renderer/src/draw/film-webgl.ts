/** @layout Browser WebGL2 film-stock grade: glow, weave, depth of field, shutter, vignette, distortion, CA, grain */

import type { Vec2 } from '../core/camera.ts';
import {
  type CoCModel,
  cocModel,
  type DepthField,
  type MapShutter,
  type SceneShutter,
  SHUTTER_SAMPLE_COUNT,
  type ShutterField,
  type ShutterTaps,
  shutterTaps,
  signedCoC,
} from '../core/photo.ts';
import { type FilmFrame, type FilmLook, filmLook } from './film.ts';

const DOF_SAMPLE_COUNT = 25;

let cachedPattern: Float32Array | undefined;

function bokehPattern(): Float32Array {
  if (cachedPattern !== undefined) {
    return cachedPattern;
  }
  const pattern = new Float32Array(DOF_SAMPLE_COUNT * 2);
  const spokes = DOF_SAMPLE_COUNT - 1;
  for (let i = 0; i < spokes; i++) {
    const radius = Math.sqrt((i + 0.5) / spokes);
    const angle = (i + 1) * 2.399963229728653;
    pattern[(i + 1) * 2] = radius * Math.cos(angle);
    pattern[(i + 1) * 2 + 1] = radius * Math.sin(angle);
  }
  cachedPattern = pattern;
  return pattern;
}

let cachedDirs: Float32Array | undefined;

function dofLocalDirs(): Float32Array {
  if (cachedDirs !== undefined) {
    return cachedDirs;
  }
  const dirs = new Float32Array(16);
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    dirs[i * 2] = Math.cos(angle);
    dirs[i * 2 + 1] = Math.sin(angle);
  }
  cachedDirs = dirs;
  return dirs;
}

interface DofPlan {
  model: CoCModel;
  depth: DepthField;
  radius: number;
}

type ShutterPlan =
  { kind: 'field'; shutter: ShutterField } | { kind: 'motion'; motion: Vec2; taps: ShutterTaps };

function planForModel(model: CoCModel, depth: DepthField, maxBlur: number): DofPlan | undefined {
  let maxCoc = 0;
  const field = depth.field;
  for (let i = 0; i < field.length; i++) {
    const magnitude = Math.abs(signedCoC(model, field[i]!));
    if (magnitude > maxCoc) {
      maxCoc = magnitude;
    }
  }
  if (!(maxCoc > 0.35)) {
    return undefined;
  }
  return { model, depth, radius: Math.min(maxBlur, maxCoc) };
}

interface DofInputs {
  lens: NonNullable<FilmLook['lens']>;
  focus: number;
  maxBlur: number;
  height: number;
}

function validFocus(focus: number | undefined): focus is number {
  return focus !== undefined && focus > 0 && Number.isFinite(focus);
}

function dofInputs(
  look: FilmLook,
  depth: DepthField | undefined,
  targetDepth: number | undefined,
  scale: number,
): DofInputs | undefined {
  const lens = look.lens;
  if (!lens || !depth || !(lens.stop > 0)) {
    return undefined;
  }
  const focus = lens.focus ?? targetDepth;
  if (!validFocus(focus)) {
    return undefined;
  }
  const maxBlur = (lens.maxBlur ?? 10) * scale;
  if (!(maxBlur > 0.2)) {
    return undefined;
  }
  return { lens, focus, maxBlur, height: 1080 * scale };
}

function dofPlanFor(
  look: FilmLook,
  depth: DepthField | undefined,
  targetDepth: number | undefined,
  scale: number,
): DofPlan | undefined {
  const inputs = dofInputs(look, depth, targetDepth, scale);
  if (!inputs || !depth) {
    return undefined;
  }
  const metric = cocModel(inputs.lens, inputs.focus, inputs.maxBlur, { heightPx: inputs.height });
  const planned = metric ? planForModel(metric, depth, inputs.maxBlur) : undefined;
  if (planned || !depth.relative) {
    return planned;
  }
  const relative = cocModel(inputs.lens, inputs.focus, inputs.maxBlur, {
    heightPx: inputs.height,
    relative: true,
  });
  return relative ? planForModel(relative, depth, inputs.maxBlur) : undefined;
}

function shutterPlanFor(
  shutter: ShutterField | undefined,
  motion: Vec2 | undefined,
): ShutterPlan | undefined {
  if (shutter !== undefined) {
    return { kind: 'field', shutter };
  }
  if (motion === undefined || !Number.isFinite(motion[0]) || !Number.isFinite(motion[1])) {
    return undefined;
  }
  if (!(Math.hypot(motion[0], motion[1]) >= 0.5)) {
    return undefined;
  }
  return { kind: 'motion', motion, taps: shutterTaps() };
}

export type FilmGradeRequest = Pick<FilmFrame, 'depth' | 'targetDepth' | 'motion' | 'shutter'> & {
  look?: FilmLook;
};

export interface FilmGrader {
  grade(
    source: TexImageSource,
    seed: number,
    frame: FilmGradeRequest,
    overlay?: TexImageSource,
  ): void;
  dispose(): void;
}

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

interface ShutterBuffers {
  shutterA: Float32Array;
  shutterT: Float32Array;
  centerFwd: Float32Array;
  centerRight: Float32Array;
  centerUp: Float32Array;
  centerTarget: Float32Array;
  sampFwd: Float32Array;
  sampRight: Float32Array;
  sampUp: Float32Array;
  sampTarget: Float32Array;
  pattern: Float32Array;
  dirs: Float32Array;
}

interface GraderState extends ShutterBuffers {
  gl: WebGL2RenderingContext;
  width: number;
  height: number;
  programs: {
    shutter: WebGLProgram;
    dofGather: WebGLProgram;
    dofComposite: WebGLProgram;
    glow: WebGLProgram;
    mid: WebGLProgram;
    optics: WebGLProgram;
    pixels: WebGLProgram;
    overlay: WebGLProgram;
  };
  vao: WebGLVertexArrayObject;
  source: WebGLTexture;
  overlay?: WebGLTexture;
  plate: Target;
  plate2: Target;
  dofSmall: Target;
  depth: WebGLTexture;
  depthWidth: number;
  depthHeight: number;
  depthScale: number;
  depthData: Float32Array;
  glow: Target;
  mid: Target;
  optics: Target;
  programKeys: Map<WebGLProgram, string>;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const SHUTTER_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uSrc;
uniform highp sampler2D uDepth;
uniform vec2 uSize;
uniform vec2 uWeave;
uniform float uDepthScale;
uniform float uMode;
uniform vec4 uMapA[${SHUTTER_SAMPLE_COUNT}];
uniform vec4 uMapT[${SHUTTER_SAMPLE_COUNT}];
uniform vec4 uCenterFwd;
uniform vec4 uCenterRight;
uniform vec4 uCenterUp;
uniform vec4 uCenterTarget;
uniform vec4 uSampFwd[${SHUTTER_SAMPLE_COUNT}];
uniform vec4 uSampRight[${SHUTTER_SAMPLE_COUNT}];
uniform vec4 uSampUp[${SHUTTER_SAMPLE_COUNT}];
uniform vec4 uSampTarget[${SHUTTER_SAMPLE_COUNT}];
out vec4 o;

float depthAt(vec2 p) {
  return min(texture(uDepth, p / uSize).r * uDepthScale, 1e9);
}

vec3 sampleSrc(vec2 p) {
  return texture(uSrc, (p - uWeave) / uSize).rgb;
}

void main() {
  vec2 q = gl_FragCoord.xy;
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  if (uMode < 0.5) {
    for (int i = 0; i < ${SHUTTER_SAMPLE_COUNT}; i++) {
      vec4 a = uMapA[i];
      vec4 t = uMapT[i];
      vec2 ps = vec2(a.x * q.x + a.y * q.y + t.x, a.z * q.x + a.w * q.y + t.y);
      sum += sampleSrc(ps) * t.z;
      wsum += t.z;
    }
  } else {
    float d = clamp(depthAt(q), 0.0, 1e9);
    float ux = (q.x - uSize.x * 0.5) / uCenterFwd.w;
    float uy = (uSize.y * 0.5 - q.y) / uCenterFwd.w;
    vec3 dir = uCenterFwd.xyz + uCenterRight.xyz * ux + uCenterUp.xyz * uy;
    vec3 camPos = uCenterTarget.xyz - uCenterFwd.xyz * uCenterRight.w;
    vec3 P = camPos + (d * uCenterUp.w) * dir;
    for (int i = 0; i < ${SHUTTER_SAMPLE_COUNT}; i++) {
      vec3 rx = P - uSampTarget[i].xyz;
      float depth = dot(rx, uSampFwd[i].xyz) + uSampRight[i].w;
      float weight = uSampUp[i].w;
      if (depth > 1e-4 && weight > 0.0) {
        float cx = dot(rx, uSampRight[i].xyz);
        float cy = dot(rx, uSampUp[i].xyz);
        float focal = uSampFwd[i].w;
        vec2 ps = vec2(uSize.x * 0.5 + focal * cx / depth, uSize.y * 0.5 - focal * cy / depth);
        sum += sampleSrc(ps) * weight;
        wsum += weight;
      }
    }
  }
  o = vec4(sum / max(wsum, 1e-4), 1.0);
}`;

const DOF_GATHER_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uSrc;
uniform highp sampler2D uDepth;
uniform vec2 uFull;
uniform vec2 uWeave;
uniform float uFocus;
uniform float uMaxBlur;
uniform float uTerm;
uniform float uMaxRadius;
uniform vec2 uPattern[${DOF_SAMPLE_COUNT}];
uniform vec2 uDirs[8];
out vec4 o;

float depthAt(vec2 p) {
  return texture(uDepth, p / uFull).r * uFocus;
}

float signedCoc(float d) {
  float dd = clamp(d, 0.0, 1e9);
  float rel = abs(dd - uFocus) / max(dd, 1e-6);
  float mag = min(uMaxBlur, uTerm * rel);
  return dd < uFocus ? -mag : mag;
}

vec3 srcAt(vec2 p) {
  return texture(uSrc, (p - uWeave) / uFull).rgb;
}

void main() {
  vec2 p = clamp(gl_FragCoord.xy * 2.0, vec2(0.5), uFull - 0.5);
  float d0 = depthAt(p);
  float c0 = signedCoc(d0);
  float maxAbs = abs(c0);
  float minNear = min(c0, 0.0);
  for (int i = 0; i < 8; i++) {
    float c = signedCoc(depthAt(p + uDirs[i] * uMaxRadius));
    maxAbs = max(maxAbs, abs(c));
    minNear = min(minNear, c);
  }
  float radius = min(uMaxRadius, maxAbs);
  float blend = clamp(max(abs(c0), -minNear), 0.0, 1.0);
  if (radius < 0.5) {
    o = vec4(srcAt(p), blend);
    return;
  }
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < ${DOF_SAMPLE_COUNT}; i++) {
    vec2 off = uPattern[i] * radius;
    vec2 q = p + off;
    float r = length(off);
    float ds = depthAt(q);
    float cs = signedCoc(ds);
    float w = clamp(abs(cs) + 0.5 - r, 0.0, 1.0);
    if (ds > d0 && r > abs(c0) + 0.5) w = 0.0;
    if (w > 0.0) {
      sum += srcAt(q) * w;
      wsum += w;
    }
  }
  vec3 col = wsum > 1e-5 ? sum / wsum : srcAt(p);
  o = vec4(col, blend);
}`;

const DOF_COMPOSITE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform sampler2D uBokeh;
uniform vec2 uFull;
uniform vec2 uWeave;
out vec4 o;
void main() {
  vec2 q = gl_FragCoord.xy;
  vec3 sharp = texture(uSrc, (q - uWeave) / uFull).rgb;
  vec4 soft = texture(uBokeh, q / uFull);
  o = vec4(mix(sharp, soft.rgb, soft.a), 1.0);
}`;

const GLOW_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSrcSize;
uniform vec2 uSmall;
uniform vec2 uWeave;
uniform float uBloomThreshold;
uniform float uBloomAmt;
uniform float uHalationThreshold;
uniform float uHalationAmt;
uniform float uDiffusion;
out vec4 o;

float weight(float v, float t) {
  if (!(v > t)) return 0.0;
  float x = (v - t) / max(1e-6, 1.0 - t);
  return x * x;
}

void main() {
  vec2 cell = uSrcSize / uSmall;
  vec2 base = floor((gl_FragCoord.xy - 0.5) * cell);
  vec3 c = vec3(0.0);
  for (int j = 0; j < 8; j++) {
    for (int i = 0; i < 8; i++) {
      vec2 offset = (vec2(float(i), float(j)) + 0.5) * cell / 8.0;
      vec2 sp = min(base + offset - uWeave, uSrcSize - 0.5);
      c += texture(uSrc, max(sp, vec2(0.5)) / uSrcSize).rgb;
    }
  }
  c /= 64.0;
  float peak = max(c.r, max(c.g, c.b));
  float bw = weight(peak, uBloomThreshold) * uBloomAmt;
  float hw = weight(peak, uHalationThreshold) * uHalationAmt;
  vec3 halo = vec3(1.0, 104.0 / 255.0, 52.0 / 255.0);
  o = vec4(min(vec3(1.0), c * (bw + uDiffusion) + halo * hw), 1.0);
}`;

const MID_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uGlow;
uniform vec2 uMid;
out vec4 o;
void main() {
  o = vec4(texture(uGlow, gl_FragCoord.xy / uMid).rgb, 1.0);
}`;

const OPTICS_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform sampler2D uGlow;
uniform vec2 uSize;
uniform vec2 uMid;
uniform vec2 uWeave;
uniform float uContrastAmt;
uniform float uVignette;
uniform float uLift;
uniform vec3 uTint;
out vec4 o;

void main() {
  vec3 c = texture(uSrc, (gl_FragCoord.xy - uWeave) / uSize).rgb;
  vec2 mp = floor(gl_FragCoord.xy * uMid / uSize);
  c = min(vec3(1.0), c + texture(uGlow, (mp + 0.5) / uMid).rgb);
  float a = min(1.0, uContrastAmt);
  vec3 ov = mix(2.0 * c * c, 1.0 - 2.0 * (1.0 - c) * (1.0 - c), step(0.5, c));
  c = mix(c, ov, a);
  vec2 h = uSize * 0.5;
  vec2 d = gl_FragCoord.xy - h;
  float falloff = min(1.0, dot(d, d) / dot(h, h));
  float alpha = min(1.0, clamp(uVignette * falloff * falloff, 0.0, 1.0) + uLift);
  o = vec4(c * (1.0 - alpha) + uTint * uLift, 1.0);
}`;

const PIXELS_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform float uDistortion;
uniform float uCA;
uniform float uSoft;
uniform float uCornerOn;
uniform float uSat;
uniform float uGrain;
uniform float uChroma;
uniform float uFlicker;
uniform float uScale;
uniform float uFlipY;
uniform uint uSeed;
out vec4 o;

uint hashU(uint x) {
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x;
}
float rnd(uint x, uint y, uint s) {
  return float(hashU(x + y * 8192u + s * 2654435761u)) / 4294967295.0;
}

void main() {
  vec2 ip = floor(gl_FragCoord.xy);
  if (uFlipY > 0.5) ip.y = uSize.y - 1.0 - ip.y;
  vec2 uvc = ip / uSize * 2.0 - 1.0;
  float factor = 1.0 + uDistortion * dot(uvc, uvc);
  vec2 s = clamp(floor(((uvc * factor + 1.0) * 0.5) * uSize), vec2(0.0), uSize - 1.0);
  vec3 p = texture(uSrc, (s + 0.5) / uSize).rgb * 255.0;
  vec2 qs = s + vec2(1.0, 0.0);
  if (qs.x >= uSize.x) {
    qs = s.y < uSize.y - 1.0 ? vec2(0.0, s.y + 1.0) : s;
  }
  vec3 q = texture(uSrc, (qs + 0.5) / uSize).rgb * 255.0;
  float halfDiag = length(uSize * 0.5);
  vec2 d2 = (ip - uSize * 0.5) / halfDiag;
  float r2 = dot(d2, d2);
  float w = uSoft;
  if (uCornerOn > 0.5 && r2 > 0.3) {
    w = max(w, round(min(1.0, (r2 - 0.3) * 2.4) * 255.0) / 256.0);
  }
  vec3 c = p + (q - p) * w;
  float shift = round(uCA * uScale * ((ip.x - uSize.x * 0.5) / halfDiag) * 256.0) / 256.0;
  c.r += (q.r - c.r) * shift;
  c.b += (q.b - c.b) * -shift;
  float luma = floor((c.r * 54.0 + c.g * 183.0 + c.b * 19.0) / 256.0);
  c += (vec3(luma) - c) * uSat;
  float n = (rnd(uint(ip.x), uint(ip.y), uSeed) - 0.5) * 2.0 * uGrain;
  float cc = (rnd(uint(ip.x) + 7919u, uint(ip.y) + 104729u, uSeed) - 0.5) * 2.0 * uChroma;
  float gain = 1.0 + uFlicker;
  c.r = c.r * gain + n + cc;
  c.g = c.g * gain + n - floor(cc * 0.5);
  c.b = c.b * gain + n - cc;
  o = vec4(clamp(c / 255.0, 0.0, 1.0), 1.0);
}`;

const OVERLAY_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
out vec4 o;
void main() {
  vec2 uv = vec2(gl_FragCoord.x / uSize.x, 1.0 - gl_FragCoord.y / uSize.y);
  o = texture(uSrc, uv);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('WebGL film grader: could not create shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`WebGL film grader shader error: ${gl.getShaderInfoLog(shader)}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  if (!program) {
    throw new Error('WebGL film grader: could not create program');
  }
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const pixel = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vertex);
  gl.attachShader(program, pixel);
  gl.linkProgram(program);
  const linked = gl.getProgramParameter(program, gl.LINK_STATUS);
  gl.deleteShader(vertex);
  gl.deleteShader(pixel);
  if (!linked) {
    throw new Error(`WebGL film grader link error: ${gl.getProgramInfoLog(program)}`);
  }
  return program;
}

function createTexture(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  filter: number,
): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('WebGL film grader: could not create texture');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

function createTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  filter: number,
): Target {
  const texture = createTexture(gl, width, height, filter);
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) {
    throw new Error('WebGL film grader: could not create framebuffer');
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return { texture, framebuffer, width, height };
}

function freeTarget(gl: WebGL2RenderingContext, target: Target): void {
  gl.deleteTexture(target.texture);
  gl.deleteFramebuffer(target.framebuffer);
}

function createDepthTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('WebGL film grader: could not create depth texture');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 1, 1, 0, gl.RED, gl.FLOAT, new Float32Array([1e9]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

function createPrograms(gl: WebGL2RenderingContext): GraderState['programs'] {
  return {
    shutter: link(gl, SHUTTER_FRAGMENT),
    dofGather: link(gl, DOF_GATHER_FRAGMENT),
    dofComposite: link(gl, DOF_COMPOSITE_FRAGMENT),
    glow: link(gl, GLOW_FRAGMENT),
    mid: link(gl, MID_FRAGMENT),
    optics: link(gl, OPTICS_FRAGMENT),
    pixels: link(gl, PIXELS_FRAGMENT),
    overlay: link(gl, OVERLAY_FRAGMENT),
  };
}

interface TargetSet {
  plate: Target;
  plate2: Target;
  dofSmall: Target;
  glow: Target;
  mid: Target;
  optics: Target;
}

function createTargets(gl: WebGL2RenderingContext, width: number, height: number): TargetSet {
  const glowW = Math.max(8, Math.ceil(width / 8));
  const glowH = Math.max(8, Math.ceil(height / 8));
  const midW = Math.max(4, Math.ceil(width / 2));
  const midH = Math.max(4, Math.ceil(height / 2));
  return {
    plate: createTarget(gl, width, height, gl.LINEAR),
    plate2: createTarget(gl, width, height, gl.LINEAR),
    dofSmall: createTarget(gl, 1, 1, gl.LINEAR),
    glow: createTarget(gl, glowW, glowH, gl.LINEAR),
    mid: createTarget(gl, midW, midH, gl.LINEAR),
    optics: createTarget(gl, width, height, gl.NEAREST),
  };
}

function createShutterBuffers(): ShutterBuffers {
  const count = SHUTTER_SAMPLE_COUNT * 4;
  return {
    shutterA: new Float32Array(count),
    shutterT: new Float32Array(count),
    centerFwd: new Float32Array(4),
    centerRight: new Float32Array(4),
    centerUp: new Float32Array(4),
    centerTarget: new Float32Array(4),
    sampFwd: new Float32Array(count),
    sampRight: new Float32Array(count),
    sampUp: new Float32Array(count),
    sampTarget: new Float32Array(count),
    pattern: bokehPattern(),
    dirs: dofLocalDirs(),
  };
}

function createState(gl: WebGL2RenderingContext, width: number, height: number): GraderState {
  const source = createTexture(gl, 1, 1, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const vao = gl.createVertexArray();
  if (!vao) {
    throw new Error('WebGL film grader: could not create vertex array');
  }
  gl.bindVertexArray(vao);
  const programs = createPrograms(gl);
  const programKeys = new Map<WebGLProgram, string>();
  for (const [key, program] of Object.entries(programs)) {
    programKeys.set(program, key);
  }
  return {
    gl,
    width,
    height,
    vao,
    source,
    ...createTargets(gl, width, height),
    depth: createDepthTexture(gl),
    depthWidth: 1,
    depthHeight: 1,
    depthScale: 1,
    depthData: new Float32Array(1),
    ...createShutterBuffers(),
    programs,
    programKeys,
    uniforms: new Map(),
  };
}

function uniform(
  state: GraderState,
  program: WebGLProgram,
  name: string,
): WebGLUniformLocation | null {
  const key = `${state.programKeys.get(program) ?? '?'}:${name}`;
  if (!state.uniforms.has(key)) {
    state.uniforms.set(key, state.gl.getUniformLocation(program, name));
  }
  return state.uniforms.get(key) ?? null;
}

function bindUnit(
  gl: WebGL2RenderingContext,
  unit: number,
  texture: WebGLTexture,
  location: WebGLUniformLocation | null,
): void {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.uniform1i(location, unit);
}

function draw(state: GraderState, target: Target | null, program: WebGLProgram): void {
  const { gl } = state;
  gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
  gl.viewport(0, 0, target ? target.width : state.width, target ? target.height : state.height);
  gl.useProgram(program);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function noise(seed: number, salt: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967295;
}

function seedHash(seed: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h >>> 0;
}

interface Weave {
  x: number;
  y: number;
  flicker: number;
}

function weaveOf(look: FilmLook, seed: number, scale: number): Weave {
  const gate = look.gateWeave > 0 ? look.gateWeave * scale : 0;
  const flicker =
    look.exposureFlicker > 0.0001 ? look.exposureFlicker * (noise(seed, 3) * 2 - 1) : 0;
  const x = (noise(seed, 1) * 2 - 1) * gate;
  const y = (noise(seed, 2) * 2 - 1) * gate;
  const active = Math.abs(x) > 0.01 || Math.abs(y) > 0.01;
  return { x: active ? x : 0, y: active ? y : 0, flicker };
}

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

function ensureDofSmall(state: GraderState, width: number, height: number): Target {
  if (state.dofSmall.width !== width || state.dofSmall.height !== height) {
    freeTarget(state.gl, state.dofSmall);
    state.dofSmall = createTarget(state.gl, width, height, state.gl.LINEAR);
  }
  return state.dofSmall;
}

function depthRatio(value: number | undefined, scale: number): number {
  const finite = value === undefined || !Number.isFinite(value) ? 1e9 : clamp(value, 1e-6, 1e9);
  return clamp(finite / scale, 1e-5, 60000);
}

function fillDepthRatios(data: Float32Array, field: Float32Array, scale: number): void {
  const count = Math.min(data.length, field.length);
  for (let i = 0; i < count; i++) {
    data[i] = depthRatio(field[i], scale);
  }
  for (let i = count; i < data.length; i++) {
    data[i] = depthRatio(undefined, scale);
  }
}

function uploadDepth(state: GraderState, depth: DepthField | undefined, scale: number): void {
  if (!depth || !(scale > 0) || !Number.isFinite(scale)) {
    return;
  }
  const cols = Math.max(1, Math.floor(depth.cols));
  const rows = Math.max(1, Math.floor(depth.rows));
  const count = cols * rows;
  if (state.depthData.length !== count) {
    state.depthData = new Float32Array(count);
  }
  fillDepthRatios(state.depthData, depth.field, scale);
  state.depthScale = scale;
  const { gl } = state;
  gl.activeTexture(gl.TEXTURE0 + 2);
  gl.bindTexture(gl.TEXTURE_2D, state.depth);
  if (state.depthWidth !== cols || state.depthHeight !== rows) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, cols, rows, 0, gl.RED, gl.FLOAT, state.depthData);
    state.depthWidth = cols;
    state.depthHeight = rows;
    return;
  }
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RED, gl.FLOAT, state.depthData);
}

function setVec4(array: Float32Array, index: number, v: readonly number[], w: number): void {
  const o = index * 4;
  array[o] = v[0]!;
  array[o + 1] = v[1]!;
  array[o + 2] = v[2]!;
  array[o + 3] = w;
}

function packMapShutter(state: GraderState, shutter: MapShutter): void {
  const n = Math.min(shutter.count, SHUTTER_SAMPLE_COUNT);
  state.shutterA.fill(0);
  state.shutterT.fill(0);
  for (let i = 0; i < n; i++) {
    state.shutterA[i * 4] = shutter.a[i * 4]!;
    state.shutterA[i * 4 + 1] = shutter.a[i * 4 + 1]!;
    state.shutterA[i * 4 + 2] = shutter.a[i * 4 + 2]!;
    state.shutterA[i * 4 + 3] = shutter.a[i * 4 + 3]!;
    state.shutterT[i * 4] = shutter.b[i * 3]!;
    state.shutterT[i * 4 + 1] = shutter.b[i * 3 + 1]!;
    state.shutterT[i * 4 + 2] = shutter.b[i * 3 + 2]!;
  }
}

function packMotionShutter(state: GraderState, motion: Vec2): void {
  const taps = shutterTaps();
  const n = Math.min(taps.u.length, SHUTTER_SAMPLE_COUNT);
  state.shutterA.fill(0);
  state.shutterT.fill(0);
  for (let i = 0; i < n; i++) {
    state.shutterA[i * 4] = 1;
    state.shutterA[i * 4 + 3] = 1;
    state.shutterT[i * 4] = taps.u[i]! * motion[0] * 0.5;
    state.shutterT[i * 4 + 1] = taps.u[i]! * motion[1] * 0.5;
    state.shutterT[i * 4 + 2] = taps.weights[i]!;
  }
}

function packSceneShutter(state: GraderState, shutter: SceneShutter): void {
  const center = shutter.center;
  setVec4(state.centerFwd, 0, center.forward, center.focal);
  setVec4(state.centerRight, 0, center.right, center.distance);
  setVec4(state.centerUp, 0, center.up, shutter.upm);
  setVec4(state.centerTarget, 0, center.target, 0);
  state.sampFwd.fill(0);
  state.sampRight.fill(0);
  state.sampUp.fill(0);
  state.sampTarget.fill(0);
  const n = Math.min(shutter.samples.length, SHUTTER_SAMPLE_COUNT);
  for (let i = 0; i < n; i++) {
    const sample = shutter.samples[i]!;
    setVec4(state.sampFwd, i, sample.forward, sample.focal);
    setVec4(state.sampRight, i, sample.right, sample.distance);
    setVec4(state.sampUp, i, sample.up, shutter.weights[i]!);
    setVec4(state.sampTarget, i, sample.target, 0);
  }
}

function drawShutterScene(state: GraderState, p: WebGLProgram, scene: SceneShutter): void {
  const { gl } = state;
  packSceneShutter(state, scene);
  gl.uniform4fv(uniform(state, p, 'uCenterFwd'), state.centerFwd);
  gl.uniform4fv(uniform(state, p, 'uCenterRight'), state.centerRight);
  gl.uniform4fv(uniform(state, p, 'uCenterUp'), state.centerUp);
  gl.uniform4fv(uniform(state, p, 'uCenterTarget'), state.centerTarget);
  gl.uniform4fv(uniform(state, p, 'uSampFwd[0]'), state.sampFwd);
  gl.uniform4fv(uniform(state, p, 'uSampRight[0]'), state.sampRight);
  gl.uniform4fv(uniform(state, p, 'uSampUp[0]'), state.sampUp);
  gl.uniform4fv(uniform(state, p, 'uSampTarget[0]'), state.sampTarget);
}

function drawShutterAffine(state: GraderState, p: WebGLProgram, plan: ShutterPlan): void {
  const { gl } = state;
  if (plan.kind === 'field' && plan.shutter.kind === 'map') {
    packMapShutter(state, plan.shutter);
  } else if (plan.kind === 'motion') {
    packMotionShutter(state, plan.motion);
  }
  gl.uniform4fv(uniform(state, p, 'uMapA[0]'), state.shutterA);
  gl.uniform4fv(uniform(state, p, 'uMapT[0]'), state.shutterT);
}

function drawShutter(state: GraderState, weave: Weave, plan: ShutterPlan): void {
  const { gl, programs } = state;
  const p = programs.shutter;
  const scene = plan.kind === 'field' && plan.shutter.kind === 'scene' ? plan.shutter : undefined;
  gl.useProgram(p);
  bindUnit(gl, 0, state.source, uniform(state, p, 'uSrc'));
  bindUnit(gl, 1, state.depth, uniform(state, p, 'uDepth'));
  gl.uniform2f(uniform(state, p, 'uSize'), state.width, state.height);
  gl.uniform2f(uniform(state, p, 'uWeave'), weave.x, weave.y);
  gl.uniform1f(uniform(state, p, 'uDepthScale'), state.depthScale);
  gl.uniform1f(uniform(state, p, 'uMode'), scene ? 1 : 0);
  if (scene) {
    drawShutterScene(state, p, scene);
  } else {
    drawShutterAffine(state, p, plan);
  }
  draw(state, state.plate, p);
}

function drawDofGather(state: GraderState, weave: Vec2, plan: DofPlan, source: WebGLTexture): void {
  const { gl, programs } = state;
  const width = Math.max(1, Math.ceil(state.width / 2));
  const height = Math.max(1, Math.ceil(state.height / 2));
  const small = ensureDofSmall(state, width, height);
  const p = programs.dofGather;
  gl.useProgram(p);
  bindUnit(gl, 0, source, uniform(state, p, 'uSrc'));
  bindUnit(gl, 1, state.depth, uniform(state, p, 'uDepth'));
  gl.uniform2f(uniform(state, p, 'uFull'), state.width, state.height);
  gl.uniform2f(uniform(state, p, 'uWeave'), weave[0], weave[1]);
  gl.uniform1f(uniform(state, p, 'uFocus'), plan.model.focus);
  gl.uniform1f(uniform(state, p, 'uMaxBlur'), plan.model.maxBlur);
  gl.uniform1f(uniform(state, p, 'uTerm'), plan.model.term);
  gl.uniform1f(uniform(state, p, 'uMaxRadius'), plan.radius);
  gl.uniform2fv(uniform(state, p, 'uPattern[0]'), state.pattern);
  gl.uniform2fv(uniform(state, p, 'uDirs[0]'), state.dirs);
  draw(state, small, p);
}

function drawDofComposite(state: GraderState, weave: Vec2, source: WebGLTexture): void {
  const { gl, programs } = state;
  const p = programs.dofComposite;
  gl.useProgram(p);
  bindUnit(gl, 0, source, uniform(state, p, 'uSrc'));
  bindUnit(gl, 1, state.dofSmall.texture, uniform(state, p, 'uBokeh'));
  gl.uniform2f(uniform(state, p, 'uFull'), state.width, state.height);
  gl.uniform2f(uniform(state, p, 'uWeave'), weave[0], weave[1]);
  draw(state, state.plate2, p);
}

function drawGlow(state: GraderState, look: FilmLook, texture: WebGLTexture, shift: Vec2): void {
  const { gl, programs } = state;
  const p = programs.glow;
  gl.useProgram(p);
  bindUnit(gl, 0, texture, uniform(state, p, 'uSrc'));
  gl.uniform2f(uniform(state, p, 'uSrcSize'), state.width, state.height);
  gl.uniform2f(uniform(state, p, 'uSmall'), state.glow.width, state.glow.height);
  gl.uniform2f(uniform(state, p, 'uWeave'), shift[0], shift[1]);
  gl.uniform1f(uniform(state, p, 'uBloomThreshold'), look.bloomThreshold);
  gl.uniform1f(uniform(state, p, 'uBloomAmt'), look.bloomIntensity * 9);
  gl.uniform1f(uniform(state, p, 'uHalationThreshold'), look.halationThreshold);
  gl.uniform1f(uniform(state, p, 'uHalationAmt'), look.halationIntensity * 7);
  gl.uniform1f(uniform(state, p, 'uDiffusion'), look.diffusion);
  draw(state, state.glow, p);
  const m = programs.mid;
  gl.useProgram(m);
  bindUnit(gl, 0, state.glow.texture, uniform(state, m, 'uGlow'));
  gl.uniform2f(uniform(state, m, 'uMid'), state.mid.width, state.mid.height);
  draw(state, state.mid, m);
}

function drawOptics(state: GraderState, look: FilmLook, texture: WebGLTexture, shift: Vec2): void {
  const { gl, programs } = state;
  const p = programs.optics;
  const lift = Math.max(0, look.toeLift);
  const green = Math.max(0, 1 - 0.28 * look.toeWarmth - 0.25 * look.printWarmth);
  const blue = Math.max(0, 1 - 0.55 * look.toeWarmth - 0.7 * look.printWarmth);
  const contrast = look.logContrast - 1;
  gl.useProgram(p);
  bindUnit(gl, 0, texture, uniform(state, p, 'uSrc'));
  bindUnit(gl, 1, state.mid.texture, uniform(state, p, 'uGlow'));
  gl.uniform2f(uniform(state, p, 'uSize'), state.width, state.height);
  gl.uniform2f(uniform(state, p, 'uMid'), state.mid.width, state.mid.height);
  gl.uniform2f(uniform(state, p, 'uWeave'), shift[0], shift[1]);
  gl.uniform1f(uniform(state, p, 'uContrastAmt'), contrast > 0.004 ? Math.min(1, contrast) : 0);
  gl.uniform1f(uniform(state, p, 'uVignette'), look.vignette);
  gl.uniform1f(uniform(state, p, 'uLift'), lift);
  gl.uniform3f(uniform(state, p, 'uTint'), 1, green, blue);
  draw(state, state.optics, p);
}

function uploadOverlay(state: GraderState, source: TexImageSource): WebGLTexture {
  const { gl } = state;
  state.overlay ??= createTexture(gl, state.width, state.height, gl.LINEAR);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.overlay);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
  return state.overlay;
}

function drawOverlay(state: GraderState, texture: WebGLTexture): void {
  const { gl, programs } = state;
  const p = programs.overlay;
  gl.useProgram(p);
  bindUnit(gl, 0, texture, uniform(state, p, 'uSrc'));
  gl.uniform2f(uniform(state, p, 'uSize'), state.width, state.height);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  draw(state, null, p);
  gl.disable(gl.BLEND);
}

function drawPixels(state: GraderState, look: FilmLook, weave: Weave, seed: number): void {
  const { gl, programs, width, height } = state;
  const p = programs.pixels;
  const scale = height / 1080;
  const levels = look.grain * 2.6 * 128;
  gl.useProgram(p);
  bindUnit(gl, 0, state.optics.texture, uniform(state, p, 'uSrc'));
  gl.uniform2f(uniform(state, p, 'uSize'), width, height);
  gl.uniform1f(uniform(state, p, 'uDistortion'), look.distortion);
  gl.uniform1f(
    uniform(state, p, 'uCA'),
    look.chromaticAberration * scale > 0.01 ? look.chromaticAberration : 0,
  );
  gl.uniform1f(uniform(state, p, 'uSoft'), look.mtfSoftness * scale > 0.05 ? 128 / 256 : 0);
  gl.uniform1f(uniform(state, p, 'uCornerOn'), look.cornerSoftness * scale > 0.01 ? 1 : 0);
  gl.uniform1f(
    uniform(state, p, 'uSat'),
    look.subtractiveSat > 0.004 ? Math.round(look.subtractiveSat * 256) / 256 : 0,
  );
  gl.uniform1f(uniform(state, p, 'uGrain'), levels);
  gl.uniform1f(uniform(state, p, 'uChroma'), levels * Math.max(0, look.grainChroma));
  gl.uniform1f(uniform(state, p, 'uFlicker'), weave.flicker);
  gl.uniform1f(uniform(state, p, 'uScale'), scale);
  gl.uniform1f(uniform(state, p, 'uFlipY'), 1);
  gl.uniform1ui(uniform(state, p, 'uSeed'), seedHash(seed));
  draw(state, null, p);
}

function freeState(state: GraderState): void {
  const { gl } = state;
  if (state.overlay) {
    gl.deleteTexture(state.overlay);
  }
  for (const target of [
    state.plate,
    state.plate2,
    state.dofSmall,
    state.glow,
    state.mid,
    state.optics,
  ]) {
    freeTarget(gl, target);
  }
  gl.deleteTexture(state.source);
  gl.deleteTexture(state.depth);
  gl.deleteVertexArray(state.vao);
  for (const program of Object.values(state.programs)) {
    gl.deleteProgram(program);
  }
}

interface PassOptions {
  look: FilmLook;
  seed: number;
  dof?: DofPlan;
  shutter?: ShutterPlan;
  depth?: DepthField;
  overlay?: WebGLTexture;
}

function maxFiniteDepth(depth: DepthField | undefined): number {
  let max = 0;
  const field = depth?.field;
  if (!field) {
    return 0;
  }
  for (let i = 0; i < field.length; i++) {
    const value = field[i];
    if (value !== undefined && Number.isFinite(value) && value > max) {
      max = value;
    }
  }
  return max;
}

function depthScaleFor(depth: DepthField | undefined, dof: DofPlan | undefined): number {
  if (dof) {
    return dof.model.focus;
  }
  const max = maxFiniteDepth(depth);
  return max > 0 ? max : 1;
}

interface SourcePass {
  texture: WebGLTexture;
  shift: Vec2;
}

function prepareSource(state: GraderState, options: PassOptions, weave: Weave): SourcePass {
  const { dof, shutter, depth } = options;
  const sceneShutter = shutter?.kind === 'field' && shutter.shutter.kind === 'scene';
  if (dof || sceneShutter) {
    uploadDepth(state, depth, depthScaleFor(depth, dof));
  }
  if (!shutter) {
    return { texture: state.source, shift: [weave.x, weave.y] };
  }
  drawShutter(state, weave, shutter);
  return { texture: state.plate.texture, shift: [0, 0] };
}

function renderPasses(state: GraderState, options: PassOptions): void {
  const { gl } = state;
  const { look, seed, dof, shutter } = options;
  const weave = weaveOf(look, seed, state.height / 1080);
  const source = prepareSource(state, options, weave);
  let { texture, shift } = source;
  if (dof) {
    const gatherShift: Vec2 = shutter ? [0, 0] : [weave.x, weave.y];
    drawDofGather(state, gatherShift, dof, texture);
    drawDofComposite(state, gatherShift, texture);
    texture = state.plate2.texture;
    shift = [0, 0];
  }
  drawGlow(state, look, texture, shift);
  drawOptics(state, look, texture, shift);
  drawPixels(state, look, weave, seed);
  if (options.overlay) {
    drawOverlay(state, options.overlay);
  }
  gl.flush();
}

function validateCanvas(canvas: HTMLCanvasElement): void {
  if (!(canvas.width > 0) || !(canvas.height > 0)) {
    throw new Error('WebGL film grader needs a non-empty canvas');
  }
}

function createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  validateCanvas(canvas);
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) {
    throw new Error('WebGL film grader needs a WebGL2 context');
  }
  if (gl.isContextLost()) {
    throw new Error('WebGL film grader needs a live WebGL2 context');
  }
  return gl;
}

interface GradeCall {
  boundLook: FilmLook;
  source: TexImageSource;
  seed: number;
  frame: FilmGradeRequest;
  overlay?: TexImageSource;
}

function renderFrame(state: GraderState, call: GradeCall): void {
  const { gl } = state;
  const look = call.frame.look ?? call.boundLook;
  const dof = dofPlanFor(look, call.frame.depth, call.frame.targetDepth, state.height / 1080);
  const planned = shutterPlanFor(call.frame.shutter, call.frame.motion);
  const needsDepth = planned?.kind === 'field' && planned.shutter.kind === 'scene';
  const shutter = needsDepth && !call.frame.depth ? undefined : planned;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.source);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, call.source);
  const overlay = call.overlay ? uploadOverlay(state, call.overlay) : undefined;
  renderPasses(state, {
    look,
    seed: call.seed,
    dof,
    shutter,
    depth: call.frame.depth,
    overlay,
  });
}

function resizeState(
  state: GraderState,
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): GraderState {
  if (state.width === width && state.height === height) {
    return state;
  }
  freeState(state);
  return createState(gl, width, height);
}

export function createFilmGrader(
  canvas: HTMLCanvasElement,
  overrides: Partial<FilmLook> = {},
): FilmGrader {
  const gl = createContext(canvas);
  const boundLook = filmLook(overrides);
  let state = createState(gl, canvas.width, canvas.height);
  let disposed = false;
  let lost = false;
  canvas.addEventListener('webglcontextlost', () => {
    lost = true;
  });
  return {
    grade(
      source: TexImageSource,
      seed: number,
      frame: FilmGradeRequest,
      overlay?: TexImageSource,
    ): void {
      if (disposed) {
        throw new Error('WebGL film grader is disposed');
      }
      if (lost || gl.isContextLost()) {
        throw new Error('WebGL film grader context is lost');
      }
      validateCanvas(canvas);
      state = resizeState(state, gl, canvas.width, canvas.height);
      renderFrame(state, { boundLook, source, seed, frame, overlay });
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      freeState(state);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
