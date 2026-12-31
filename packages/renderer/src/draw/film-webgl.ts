/** @layout Browser WebGL2 film-stock grade: glow, weave, vignette, distortion, CA, grain */

import { type FilmLook, filmLook } from './film.ts';

export interface FilmGrader {
  grade(source: TexImageSource, seed: number): void;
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
  programs: { glow: WebGLProgram; mid: WebGLProgram; optics: WebGLProgram; pixels: WebGLProgram };
  source: WebGLTexture;
  glow: Target;
  mid: Target;
  optics: Target;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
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
  vec2 base = floor((gl_FragCoord.xy - 0.5) * uSrcSize / uSmall);
  vec3 c = vec3(0.0);
  for (int j = 0; j < 8; j++) {
    for (int i = 0; i < 8; i++) {
      vec2 sp = min(base + vec2(float(i), float(j)) + 0.5 - uWeave, uSrcSize - 0.5);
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
  vec2 qp = (min(s + vec2(1.0, 0.0), uSize - 1.0) + 0.5) / uSize;
  vec3 q = texture(uSrc, qp).rgb * 255.0;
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
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`WebGL film grader link error: ${gl.getProgramInfoLog(program)}`);
  }
  return program;
}

function createTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  filter: number,
): Target {
  const texture = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const framebuffer = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return { texture, framebuffer, width, height };
}

function createState(gl: WebGL2RenderingContext, width: number, height: number): GraderState {
  const source = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindVertexArray(gl.createVertexArray());
  return {
    gl,
    width,
    height,
    source,
    glow: createTarget(gl, Math.ceil(width / 8), Math.ceil(height / 8), gl.LINEAR),
    mid: createTarget(gl, Math.ceil(width / 2), Math.ceil(height / 2), gl.LINEAR),
    optics: createTarget(gl, width, height, gl.NEAREST),
    programs: {
      glow: link(gl, GLOW_FRAGMENT),
      mid: link(gl, MID_FRAGMENT),
      optics: link(gl, OPTICS_FRAGMENT),
      pixels: link(gl, PIXELS_FRAGMENT),
    },
    uniforms: new Map(),
  };
}

function uniform(
  state: GraderState,
  program: WebGLProgram,
  name: string,
): WebGLUniformLocation | null {
  const key = `${state.programs.glow === program ? 'g' : program === state.programs.mid ? 'm' : program === state.programs.optics ? 'o' : 'p'}:${name}`;
  if (!state.uniforms.has(key)) {
    state.uniforms.set(key, state.gl.getUniformLocation(program, name));
  }
  return state.uniforms.get(key) ?? null;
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
  return {
    x: (noise(seed, 1) * 2 - 1) * gate,
    y: (noise(seed, 2) * 2 - 1) * gate,
    flicker: flicker * 255,
  };
}

function drawGlow(state: GraderState, look: FilmLook, weave: Weave): void {
  const { gl, programs } = state;
  const p = programs.glow;
  gl.useProgram(p);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.source);
  gl.uniform1i(uniform(state, p, 'uSrc'), 0);
  gl.uniform2f(uniform(state, p, 'uSrcSize'), state.width, state.height);
  gl.uniform2f(uniform(state, p, 'uSmall'), state.glow.width, state.glow.height);
  gl.uniform2f(uniform(state, p, 'uWeave'), weave.x, weave.y);
  gl.uniform1f(uniform(state, p, 'uBloomThreshold'), look.bloomThreshold);
  gl.uniform1f(uniform(state, p, 'uBloomAmt'), look.bloomIntensity * 9);
  gl.uniform1f(uniform(state, p, 'uHalationThreshold'), look.halationThreshold);
  gl.uniform1f(uniform(state, p, 'uHalationAmt'), look.halationIntensity * 7);
  gl.uniform1f(uniform(state, p, 'uDiffusion'), look.diffusion);
  draw(state, state.glow, p);
  const m = programs.mid;
  gl.useProgram(m);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.glow.texture);
  gl.uniform1i(uniform(state, m, 'uGlow'), 0);
  gl.uniform2f(uniform(state, m, 'uMid'), state.mid.width, state.mid.height);
  draw(state, state.mid, m);
}

function drawOptics(state: GraderState, look: FilmLook, weave: Weave): void {
  const { gl, programs } = state;
  const p = programs.optics;
  const lift = Math.max(0, look.toeLift);
  const green = Math.max(0, 1 - 0.28 * look.toeWarmth - 0.25 * look.printWarmth);
  const blue = Math.max(0, 1 - 0.55 * look.toeWarmth - 0.7 * look.printWarmth);
  gl.useProgram(p);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.source);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, state.mid.texture);
  gl.uniform1i(uniform(state, p, 'uSrc'), 0);
  gl.uniform1i(uniform(state, p, 'uGlow'), 1);
  gl.uniform2f(uniform(state, p, 'uSize'), state.width, state.height);
  gl.uniform2f(uniform(state, p, 'uMid'), state.mid.width, state.mid.height);
  gl.uniform2f(uniform(state, p, 'uWeave'), weave.x, weave.y);
  gl.uniform1f(uniform(state, p, 'uContrastAmt'), look.logContrast - 1);
  gl.uniform1f(uniform(state, p, 'uVignette'), look.vignette);
  gl.uniform1f(uniform(state, p, 'uLift'), lift);
  gl.uniform3f(uniform(state, p, 'uTint'), 1, green, blue);
  draw(state, state.optics, p);
}

function drawPixels(state: GraderState, look: FilmLook, weave: Weave, seed: number): void {
  const { gl, programs, width, height } = state;
  const p = programs.pixels;
  const scale = height / 1080;
  const levels = look.grain * 2.6 * 128;
  gl.useProgram(p);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.optics.texture);
  gl.uniform1i(uniform(state, p, 'uSrc'), 0);
  gl.uniform2f(uniform(state, p, 'uSize'), width, height);
  gl.uniform1f(uniform(state, p, 'uDistortion'), look.distortion);
  gl.uniform1f(uniform(state, p, 'uCA'), look.chromaticAberration);
  gl.uniform1f(uniform(state, p, 'uSoft'), look.mtfSoftness * scale > 0.05 ? 128 / 256 : 0);
  gl.uniform1f(uniform(state, p, 'uCornerOn'), look.cornerSoftness * scale > 0.01 ? 1 : 0);
  gl.uniform1f(uniform(state, p, 'uSat'), Math.round(look.subtractiveSat * 256) / 256);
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
  for (const target of [state.glow, state.mid, state.optics]) {
    gl.deleteTexture(target.texture);
    gl.deleteFramebuffer(target.framebuffer);
  }
  gl.deleteTexture(state.source);
  for (const program of Object.values(state.programs)) {
    gl.deleteProgram(program);
  }
}

export function createFilmGrader(
  canvas: HTMLCanvasElement,
  overrides: Partial<FilmLook> = {},
): FilmGrader {
  if (!(canvas.width > 0) || !(canvas.height > 0)) {
    throw new Error('WebGL film grader needs a non-empty canvas');
  }
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) {
    throw new Error('WebGL film grader needs a WebGL2 context');
  }
  const look = filmLook(overrides);
  let state = createState(gl, canvas.width, canvas.height);
  return {
    grade(source: TexImageSource, seed: number): void {
      if (canvas.width !== state.width || canvas.height !== state.height) {
        freeState(state);
        state = createState(gl, canvas.width, canvas.height);
      }
      const weave = weaveOf(look, seed, state.height / 1080);
      gl.bindTexture(gl.TEXTURE_2D, state.source);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
      drawGlow(state, look, weave);
      drawOptics(state, look, weave);
      drawPixels(state, look, weave, seed);
      gl.flush();
    },
    dispose(): void {
      freeState(state);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
