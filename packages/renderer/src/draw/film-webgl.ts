/** @layout Browser WebGL2 film-stock grade: glow, weave, depth of field, shutter, vignette, distortion, CA, grain */

import type { Vec2 } from '../core/camera.ts';
import { circleOfConfusion, type DepthField, type PhotoLens } from '../core/photo.ts';
import { type FilmFrame, type FilmLook, filmLook } from './film.ts';

export type FilmGradeRequest = Pick<FilmFrame, 'depth' | 'targetDepth' | 'motion'> & {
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

interface GraderState {
  gl: WebGL2RenderingContext;
  width: number;
  height: number;
  programs: {
    dof: WebGLProgram;
    plate: WebGLProgram;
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
  dofSmall: Target;
  mask: WebGLTexture;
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

const DOF_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform vec2 uSmall;
uniform vec2 uWeave;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uSmall - uWeave / uSize;
  o = vec4(texture(uSrc, uv).rgb, 1.0);
}`;

const PLATE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform sampler2D uDof;
uniform sampler2D uMask;
uniform vec2 uSize;
uniform vec2 uSmall;
uniform vec2 uWeave;
uniform float uDofOn;
uniform float uDofDiv;
uniform float uTapCount;
uniform vec2 uTaps[6];
out vec4 o;

vec3 plateAt(vec2 q) {
  vec3 base = texture(uSrc, (q - uWeave) / uSize).rgb;
  if (uDofOn < 0.5) return base;
  vec2 suv = (floor(q / uDofDiv) + 0.5) / uSmall;
  return mix(base, texture(uDof, suv).rgb, texture(uMask, suv).r);
}

void main() {
  vec3 sum = vec3(0.0);
  int count = int(uTapCount);
  for (int i = 0; i < 6; i++) {
    if (i >= count) break;
    sum += plateAt(gl_FragCoord.xy - uTaps[i]);
  }
  o = vec4(sum / float(count), 1.0);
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
  c.r += n + cc + uFlicker;
  c.g += n - floor(cc * 0.5) + uFlicker;
  c.b += n - cc + uFlicker;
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

function createMask(gl: WebGL2RenderingContext): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('WebGL film grader: could not create mask texture');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

function createPrograms(gl: WebGL2RenderingContext): GraderState['programs'] {
  return {
    dof: link(gl, DOF_FRAGMENT),
    plate: link(gl, PLATE_FRAGMENT),
    glow: link(gl, GLOW_FRAGMENT),
    mid: link(gl, MID_FRAGMENT),
    optics: link(gl, OPTICS_FRAGMENT),
    pixels: link(gl, PIXELS_FRAGMENT),
    overlay: link(gl, OVERLAY_FRAGMENT),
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
  const glowW = Math.max(8, Math.ceil(width / 8));
  const glowH = Math.max(8, Math.ceil(height / 8));
  const midW = Math.max(4, Math.ceil(width / 2));
  const midH = Math.max(4, Math.ceil(height / 2));
  return {
    gl,
    width,
    height,
    vao,
    source,
    plate: createTarget(gl, width, height, gl.LINEAR),
    dofSmall: createTarget(gl, 1, 1, gl.NEAREST),
    mask: createMask(gl),
    glow: createTarget(gl, glowW, glowH, gl.LINEAR),
    mid: createTarget(gl, midW, midH, gl.LINEAR),
    optics: createTarget(gl, width, height, gl.NEAREST),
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
  return { x: active ? x : 0, y: active ? y : 0, flicker: flicker * 255 };
}

interface DepthBlur {
  lens: PhotoLens;
  depth: DepthField;
  focus: number;
  maxBlur: number;
}

function depthBlurOf(
  look: FilmLook,
  optics: FilmGradeRequest,
  scale: number,
): DepthBlur | undefined {
  const lens = look.lens;
  const depth = optics.depth;
  if (!lens || !depth || !(lens.stop > 0)) {
    return undefined;
  }
  const focus = lens.focus ?? optics.targetDepth;
  const maxBlur = (lens.maxBlur ?? 10) * scale;
  return focus === undefined || !(maxBlur > 0.2) ? undefined : { lens, depth, focus, maxBlur };
}

interface DofPlan {
  div: number;
  sw: number;
  sh: number;
  cols: number;
  rows: number;
  mask: Uint8Array;
}

function planDof(
  look: FilmLook,
  optics: FilmGradeRequest,
  width: number,
  height: number,
): DofPlan | undefined {
  const scale = height / 1080;
  const blur = depthBlurOf(look, optics, scale);
  if (!blur) {
    return undefined;
  }
  const cols = Math.floor(blur.depth.cols);
  const rows = Math.floor(blur.depth.rows);
  if (!(cols > 0 && rows > 0)) {
    return undefined;
  }
  const field = blur.depth.field;
  const mask = new Uint8Array(cols * rows);
  let any = false;
  for (let i = 0; i < Math.min(field.length, mask.length); i++) {
    const coc = circleOfConfusion(blur.lens, field[i]!, blur.focus, blur.maxBlur);
    const alpha = Math.max(0, Math.min(1, coc / blur.maxBlur));
    any = any || alpha > 0.08;
    mask[i] = Math.round(alpha * 255);
  }
  if (!any) {
    return undefined;
  }
  const div = blur.maxBlur > 6 * scale ? 4 : 2;
  return {
    div,
    cols,
    rows,
    mask,
    sw: Math.max(4, Math.ceil(width / div)),
    sh: Math.max(4, Math.ceil(height / div)),
  };
}

interface ShutterPlan {
  offsets: Vec2[];
}

function shutterOffsets(motion: Vec2): Vec2[] | undefined {
  const length = Math.hypot(motion[0], motion[1]);
  const reach = Math.round(length);
  if (!Number.isFinite(reach) || reach < 1) {
    return undefined;
  }
  const taps = Math.max(2, Math.min(6, reach + 1));
  const ux = motion[0] / length;
  const uy = motion[1] / length;
  const offsets: Vec2[] = [];
  let moved = false;
  for (let i = 0; i < taps; i++) {
    const t = i / (taps - 1) - 0.5;
    const ox = Math.round(t * reach * ux);
    const oy = Math.round(t * reach * uy);
    moved = moved || ox !== 0 || oy !== 0;
    offsets.push([ox, oy]);
  }
  return moved ? offsets : undefined;
}

function planShutter(optics: FilmGradeRequest): ShutterPlan | undefined {
  const motion = optics.motion;
  if (!motion || !Number.isFinite(motion[0]) || !Number.isFinite(motion[1])) {
    return undefined;
  }
  const offsets = shutterOffsets(motion);
  return offsets ? { offsets } : undefined;
}

function uploadMask(state: GraderState, plan: DofPlan): void {
  const { gl } = state;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.mask);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.R8,
    plan.cols,
    plan.rows,
    0,
    gl.RED,
    gl.UNSIGNED_BYTE,
    plan.mask,
  );
}

function ensureDofSmall(state: GraderState, width: number, height: number): Target {
  if (state.dofSmall.width !== width || state.dofSmall.height !== height) {
    freeTarget(state.gl, state.dofSmall);
    state.dofSmall = createTarget(state.gl, width, height, state.gl.NEAREST);
  }
  return state.dofSmall;
}

function drawDof(state: GraderState, weave: Weave, plan: DofPlan): void {
  const { gl, programs } = state;
  const small = ensureDofSmall(state, plan.sw, plan.sh);
  const p = programs.dof;
  gl.useProgram(p);
  bindUnit(gl, 0, state.source, uniform(state, p, 'uSrc'));
  gl.uniform2f(uniform(state, p, 'uSize'), state.width, state.height);
  gl.uniform2f(uniform(state, p, 'uSmall'), small.width, small.height);
  gl.uniform2f(uniform(state, p, 'uWeave'), weave.x, weave.y);
  draw(state, small, p);
}

function tapOffsets(plan: ShutterPlan | undefined): Float32Array {
  const offsets = plan ? plan.offsets : [[0, 0] as Vec2];
  const flat = new Float32Array(12);
  offsets.forEach((offset, i) => {
    flat[i * 2] = offset[0];
    flat[i * 2 + 1] = offset[1];
  });
  return flat;
}

function drawPlate(
  state: GraderState,
  weave: Weave,
  dof: DofPlan | undefined,
  shutter: ShutterPlan | undefined,
): void {
  const { gl, programs } = state;
  const p = programs.plate;
  gl.useProgram(p);
  bindUnit(gl, 0, state.source, uniform(state, p, 'uSrc'));
  bindUnit(gl, 1, state.dofSmall.texture, uniform(state, p, 'uDof'));
  bindUnit(gl, 2, state.mask, uniform(state, p, 'uMask'));
  gl.uniform2f(uniform(state, p, 'uSize'), state.width, state.height);
  gl.uniform2f(uniform(state, p, 'uSmall'), dof ? dof.sw : 1, dof ? dof.sh : 1);
  gl.uniform2f(uniform(state, p, 'uWeave'), weave.x, weave.y);
  gl.uniform1f(uniform(state, p, 'uDofOn'), dof ? 1 : 0);
  gl.uniform1f(uniform(state, p, 'uDofDiv'), dof ? dof.div : 2);
  gl.uniform1f(uniform(state, p, 'uTapCount'), shutter ? shutter.offsets.length : 1);
  gl.uniform2fv(uniform(state, p, 'uTaps[0]'), tapOffsets(shutter));
  draw(state, state.plate, p);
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
  for (const target of [state.plate, state.dofSmall, state.glow, state.mid, state.optics]) {
    freeTarget(gl, target);
  }
  gl.deleteTexture(state.source);
  gl.deleteTexture(state.mask);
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
  overlay?: WebGLTexture;
}

function renderPasses(state: GraderState, options: PassOptions): void {
  const { gl } = state;
  const { look, seed, dof, shutter } = options;
  const weave = weaveOf(look, seed, state.height / 1080);
  if (dof) {
    uploadMask(state, dof);
    drawDof(state, weave, dof);
  }
  let texture = state.source;
  let shift: Vec2 = [weave.x, weave.y];
  if (dof || shutter) {
    drawPlate(state, weave, dof, shutter);
    texture = state.plate.texture;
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
  const dof = planDof(look, call.frame, state.width, state.height);
  const shutter = planShutter(call.frame);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.source);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, call.source);
  const overlay = call.overlay ? uploadOverlay(state, call.overlay) : undefined;
  renderPasses(state, { look, seed: call.seed, dof, shutter, overlay });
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
