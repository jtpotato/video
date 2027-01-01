/** @layout GPU materials: deferred WebGL2 PBR with G-buffer, shadow maps, split-sum environment, SSR and SSGI */

import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import { type Mat4, mat4LookAt, mat4Multiply, mat4Ortho } from '../core/matrix.ts';
import type { LoadedRaster, RasterPixels } from '../core/raster.ts';
import {
  type MaterialGeometryData,
  type MaterialTransform,
  modelMatrix,
  normalMatrix,
} from './materials-geometry.ts';
import { type ShaderContract, type UniformLookup, uniformNames } from './shaders/contract.ts';
import { SHADER_CONTRACTS } from './shaders/contracts.ts';
import {
  BRDF_LUT_FRAG,
  ENV_FRAG,
  FULLSCREEN_VERT,
  GBUFFER_FRAG,
  GBUFFER_VERT,
  LIGHTING_FRAG,
  SCREEN_SPACE_FRAG,
  SHADOW_FRAG,
  SHADOW_VERT,
} from './shaders/sources.generated.ts';

export const MAX_DIR_LIGHTS = 4;
export const MAX_POINT_LIGHTS = 4;
export const MAX_SHADOW_LIGHTS = 2;
export const DEFAULT_SHADOW_MAP_SIZE = 1024;
export const ENV_BASE_WIDTH = 128;
export const ENV_BASE_HEIGHT = 64;
export const ENV_PREFILTER_LEVELS = 6;
export const IRRADIANCE_WIDTH = 32;
export const IRRADIANCE_HEIGHT = 16;
export const BRDF_LUT_SIZE = 128;

export type MaterialRgb = readonly [number, number, number];
export type MaterialTextureSource = RasterPixels | LoadedRaster;

export interface MaterialBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MaterialDirLightGpu {
  direction: Vec3;
  colour: MaterialRgb;
}

export interface MaterialPointLightGpu {
  position: Vec3;
  colour: MaterialRgb;
}

export interface MaterialEnvGpu {
  sky: MaterialRgb;
  ground: MaterialRgb;
  intensity: number;
}

export interface MaterialQuality {
  shadows?: boolean;
  shadowMapSize?: number;
  ssr?: boolean;
  ssgi?: boolean;
}

export interface MaterialGpuObject {
  geometry: MaterialGeometryData;
  transform?: MaterialTransform;
  baseColor: MaterialRgb;
  roughness: number;
  metalness: number;
  emissive?: MaterialRgb;
  normalMap?: MaterialTextureSource;
  normalStrength?: number;
  uvScale?: number;
}

export interface MaterialsGpuScene {
  width: number;
  height: number;
  box?: MaterialBox;
  eye: Vec3;
  view: Mat4 | Float32Array;
  projection: Mat4 | Float32Array;
  viewProjection: Float64Array | Float32Array;
  near: number;
  far: number;
  objects: readonly MaterialGpuObject[];
  dirLights: readonly MaterialDirLightGpu[];
  pointLights: readonly MaterialPointLightGpu[];
  env: MaterialEnvGpu;
  quality?: MaterialQuality;
}

export interface MaterialsRenderer {
  render(scene: MaterialsGpuScene): boolean;
  dispose(): void;
}

type MaterialsUniform =
  | UniformLookup<(typeof SHADER_CONTRACTS)['gbuffer.vert.glsl']>
  | UniformLookup<(typeof SHADER_CONTRACTS)['gbuffer.frag.glsl']>
  | UniformLookup<(typeof SHADER_CONTRACTS)['shadow.vert.glsl']>
  | UniformLookup<(typeof SHADER_CONTRACTS)['shadow.frag.glsl']>
  | UniformLookup<(typeof SHADER_CONTRACTS)['env.frag.glsl']>
  | UniformLookup<(typeof SHADER_CONTRACTS)['brdf-lut.frag.glsl']>
  | UniformLookup<(typeof SHADER_CONTRACTS)['lighting.frag.glsl']>
  | UniformLookup<(typeof SHADER_CONTRACTS)['screen-space.frag.glsl']>;

interface GpuProgram {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

interface ProgramSet {
  gbuffer: GpuProgram;
  shadow: GpuProgram;
  env: GpuProgram;
  brdf: GpuProgram;
  lighting: GpuProgram;
  screen: GpuProgram;
}

interface GpuGeometry {
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  count: number;
  min: Vec3;
  max: Vec3;
}

interface RenderTarget {
  framebuffer: WebGLFramebuffer;
  colour: WebGLTexture[];
  depth?: WebGLTexture;
}

interface ShadowTarget {
  framebuffer: WebGLFramebuffer;
  depth: WebGLTexture;
  size: number;
}

interface EnvState {
  base: WebGLTexture;
  prefilter: WebGLTexture;
  irradiance: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  key: string;
}

interface TextureSpec {
  width: number;
  height: number;
  internalFormat: number;
  type: number;
  wrapS: number;
  wrapT: number;
}

interface MaterialsGpuState {
  gl: WebGL2RenderingContext;
  programs: ProgramSet;
  geometries: WeakMap<MaterialGeometryData, GpuGeometry>;
  geometryList: GpuGeometry[];
  textures: WeakMap<object, WebGLTexture>;
  textureList: WebGLTexture[];
  flatNormal: WebGLTexture;
  canvas: HTMLCanvasElement;
  disposed: boolean;
  hdr: boolean;
  width: number;
  height: number;
  gbuffer?: RenderTarget;
  lit?: RenderTarget;
  shadows: [ShadowTarget?, ShadowTarget?];
  shadowSize: number;
  env: EnvState;
  brdfLut: WebGLTexture;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('materials-webgl: shader allocation failed');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    return shader;
  }
  const log = gl.getShaderInfoLog(shader) ?? '';
  gl.deleteShader(shader);
  throw new Error(`materials-webgl: shader compile failed: ${log}`);
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
  contracts: readonly ShaderContract[],
): GpuProgram {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) {
    throw new Error('materials-webgl: program allocation failed');
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? '';
    gl.deleteProgram(program);
    throw new Error(`materials-webgl: program link failed: ${log}`);
  }
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  for (const contract of contracts) {
    for (const name of uniformNames(contract)) {
      uniforms.set(name, gl.getUniformLocation(program, name));
    }
  }
  return { program, uniforms };
}

function createPrograms(gl: WebGL2RenderingContext): ProgramSet {
  return {
    gbuffer: createProgram(gl, GBUFFER_VERT, GBUFFER_FRAG, [
      SHADER_CONTRACTS['gbuffer.vert.glsl'],
      SHADER_CONTRACTS['gbuffer.frag.glsl'],
    ]),
    shadow: createProgram(gl, SHADOW_VERT, SHADOW_FRAG, [
      SHADER_CONTRACTS['shadow.vert.glsl'],
      SHADER_CONTRACTS['shadow.frag.glsl'],
    ]),
    env: createProgram(gl, FULLSCREEN_VERT, ENV_FRAG, [SHADER_CONTRACTS['env.frag.glsl']]),
    brdf: createProgram(gl, FULLSCREEN_VERT, BRDF_LUT_FRAG, [
      SHADER_CONTRACTS['brdf-lut.frag.glsl'],
    ]),
    lighting: createProgram(gl, FULLSCREEN_VERT, LIGHTING_FRAG, [
      SHADER_CONTRACTS['lighting.frag.glsl'],
    ]),
    screen: createProgram(gl, FULLSCREEN_VERT, SCREEN_SPACE_FRAG, [
      SHADER_CONTRACTS['screen-space.frag.glsl'],
    ]),
  };
}

function createTexture(gl: WebGL2RenderingContext, spec: TextureSpec): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('materials-webgl: texture allocation failed');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    spec.internalFormat,
    spec.width,
    spec.height,
    0,
    gl.RGBA,
    spec.type,
    null,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, spec.wrapS);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, spec.wrapT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
}

function createFlatNormal(gl: WebGL2RenderingContext): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('materials-webgl: texture allocation failed');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([128, 128, 255, 255]),
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
}

function createFramebuffer(gl: WebGL2RenderingContext): WebGLFramebuffer {
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) {
    throw new Error('materials-webgl: framebuffer allocation failed');
  }
  return framebuffer;
}

function checkFramebuffer(gl: WebGL2RenderingContext, label: string): void {
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error(`materials-webgl: ${label} framebuffer incomplete (0x${status.toString(16)})`);
  }
}

function createDepthTexture(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('materials-webgl: texture allocation failed');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.DEPTH_COMPONENT24,
    width,
    height,
    0,
    gl.DEPTH_COMPONENT,
    gl.UNSIGNED_INT,
    null,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
}

function createPrefilterTexture(gl: WebGL2RenderingContext, hdr: boolean): WebGLTexture {
  const format = hdr ? gl.RGBA16F : gl.RGBA8;
  const type = hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('materials-webgl: texture allocation failed');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for (let level = 0; level < ENV_PREFILTER_LEVELS; level++) {
    const width = Math.max(1, ENV_BASE_WIDTH >> level);
    const height = Math.max(1, ENV_BASE_HEIGHT >> level);
    gl.texImage2D(gl.TEXTURE_2D, level, format, width, height, 0, gl.RGBA, type, null);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
}

function createEnvState(gl: WebGL2RenderingContext, hdr: boolean): EnvState {
  const format = hdr ? gl.RGBA16F : gl.RGBA8;
  const type = hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const spec: TextureSpec = {
    width: ENV_BASE_WIDTH,
    height: ENV_BASE_HEIGHT,
    internalFormat: format,
    type,
    wrapS: gl.REPEAT,
    wrapT: gl.CLAMP_TO_EDGE,
  };
  return {
    base: createTexture(gl, spec),
    prefilter: createPrefilterTexture(gl, hdr),
    irradiance: createTexture(gl, { ...spec, width: IRRADIANCE_WIDTH, height: IRRADIANCE_HEIGHT }),
    framebuffer: createFramebuffer(gl),
    key: '',
  };
}

function createBrdfLut(gl: WebGL2RenderingContext, program: GpuProgram): WebGLTexture {
  const texture = createTexture(gl, {
    width: BRDF_LUT_SIZE,
    height: BRDF_LUT_SIZE,
    internalFormat: gl.RGBA8,
    type: gl.UNSIGNED_BYTE,
    wrapS: gl.CLAMP_TO_EDGE,
    wrapT: gl.CLAMP_TO_EDGE,
  });
  const framebuffer = createFramebuffer(gl);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  checkFramebuffer(gl, 'brdf-lut');
  gl.viewport(0, 0, BRDF_LUT_SIZE, BRDF_LUT_SIZE);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.useProgram(program.program);
  gl.uniform2f(program.uniforms.get('uSize') ?? null, BRDF_LUT_SIZE, BRDF_LUT_SIZE);
  gl.bindVertexArray(null);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(framebuffer);
  return texture;
}

function createGpuState(canvas: HTMLCanvasElement): MaterialsGpuState {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    depth: true,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  if (!gl || gl.isContextLost()) {
    throw new Error('materials-webgl: WebGL2 context unavailable');
  }
  const hdr =
    gl.getExtension('EXT_color_buffer_float') !== null ||
    gl.getExtension('EXT_color_buffer_half_float') !== null;
  const programs = createPrograms(gl);
  return {
    gl,
    programs,
    geometries: new WeakMap(),
    geometryList: [],
    textures: new WeakMap(),
    textureList: [],
    flatNormal: createFlatNormal(gl),
    canvas,
    disposed: false,
    hdr,
    width: 0,
    height: 0,
    shadows: [],
    shadowSize: 0,
    env: createEnvState(gl, hdr),
    brdfLut: createBrdfLut(gl, programs.brdf),
  };
}

function uniformOf(program: GpuProgram, name: MaterialsUniform): WebGLUniformLocation | null {
  return program.uniforms.get(name) ?? null;
}

function createBuffer(
  gl: WebGL2RenderingContext,
  data: ArrayBufferView,
  target: number,
): WebGLBuffer {
  const buffer = gl.createBuffer();
  if (!buffer) {
    throw new Error('materials-webgl: buffer allocation failed');
  }
  gl.bindBuffer(target, buffer);
  gl.bufferData(target, data, gl.STATIC_DRAW);
  return buffer;
}

function bindAttribute(
  gl: WebGL2RenderingContext,
  location: number,
  size: number,
  data: Float32Array,
): WebGLBuffer {
  const buffer = createBuffer(gl, data, gl.ARRAY_BUFFER);
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
  return buffer;
}

function expandBounds(min: number[], max: number[], p: readonly number[]): void {
  for (let axis = 0; axis < 3; axis++) {
    if (p[axis]! < min[axis]!) {
      min[axis] = p[axis]!;
    }
    if (p[axis]! > max[axis]!) {
      max[axis] = p[axis]!;
    }
  }
}

function geometryBounds(geometry: MaterialGeometryData): { min: Vec3; max: Vec3 } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < geometry.positions.length; i += 3) {
    expandBounds(min, max, [
      geometry.positions[i]!,
      geometry.positions[i + 1]!,
      geometry.positions[i + 2]!,
    ]);
  }
  return { min, max };
}

function geometryFor(state: MaterialsGpuState, geometry: MaterialGeometryData): GpuGeometry {
  const hit = state.geometries.get(geometry);
  if (hit) {
    return hit;
  }
  const { gl } = state;
  const vao = gl.createVertexArray();
  if (!vao) {
    throw new Error('materials-webgl: vertex array allocation failed');
  }
  gl.bindVertexArray(vao);
  const buffers = [
    bindAttribute(gl, 0, 3, geometry.positions),
    bindAttribute(gl, 1, 3, geometry.normals),
    bindAttribute(gl, 2, 2, geometry.uvs),
    createBuffer(gl, geometry.indices, gl.ELEMENT_ARRAY_BUFFER),
  ];
  gl.bindVertexArray(null);
  const bounds = geometryBounds(geometry);
  const entry: GpuGeometry = {
    vao,
    buffers,
    count: geometry.indices.length,
    min: bounds.min,
    max: bounds.max,
  };
  state.geometries.set(geometry, entry);
  state.geometryList.push(entry);
  return entry;
}

function uploadPixels(state: MaterialsGpuState, raster: RasterPixels): void {
  const bytes = new Uint8Array(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength);
  state.gl.texImage2D(
    state.gl.TEXTURE_2D,
    0,
    state.gl.RGBA8,
    raster.width,
    raster.height,
    0,
    state.gl.RGBA,
    state.gl.UNSIGNED_BYTE,
    bytes,
  );
}

function uploadTexture(state: MaterialsGpuState, source: MaterialTextureSource): WebGLTexture {
  const { gl } = state;
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('materials-webgl: texture allocation failed');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  if ('data' in source) {
    uploadPixels(state, source);
  } else {
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      source.image as TexImageSource,
    );
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
  state.textures.set(source, texture);
  state.textureList.push(texture);
  return texture;
}

function textureFor(
  state: MaterialsGpuState,
  source: MaterialTextureSource | undefined,
): WebGLTexture {
  if (!source) {
    return state.flatNormal;
  }
  const hit = state.textures.get(source);
  if (hit) {
    return hit;
  }
  return uploadTexture(state, source);
}

function setRgb(
  gl: WebGL2RenderingContext,
  location: WebGLUniformLocation | null,
  rgb: MaterialRgb,
): void {
  gl.uniform3f(location, rgb[0], rgb[1], rgb[2]);
}

function destroyTarget(gl: WebGL2RenderingContext, target: RenderTarget | undefined): void {
  if (!target) {
    return;
  }
  gl.deleteFramebuffer(target.framebuffer);
  for (const texture of target.colour) {
    gl.deleteTexture(texture);
  }
  if (target.depth) {
    gl.deleteTexture(target.depth);
  }
}

function createGbufferTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): RenderTarget {
  const spec: TextureSpec = {
    width,
    height,
    internalFormat: gl.RGBA8,
    type: gl.UNSIGNED_BYTE,
    wrapS: gl.CLAMP_TO_EDGE,
    wrapT: gl.CLAMP_TO_EDGE,
  };
  const albedo = createTexture(gl, spec);
  const normal = createTexture(gl, spec);
  const emissive = createTexture(gl, spec);
  const depth = createDepthTexture(gl, width, height);
  const framebuffer = createFramebuffer(gl);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, albedo, 0);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, normal, 0);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, emissive, 0);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
  checkFramebuffer(gl, 'gbuffer');
  return { framebuffer, colour: [albedo, normal, emissive], depth };
}

function createLitTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  hdr: boolean,
): RenderTarget {
  const lit = createTexture(gl, {
    width,
    height,
    internalFormat: hdr ? gl.RGBA16F : gl.RGBA8,
    type: hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
    wrapS: gl.CLAMP_TO_EDGE,
    wrapT: gl.CLAMP_TO_EDGE,
  });
  const framebuffer = createFramebuffer(gl);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, lit, 0);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
  checkFramebuffer(gl, 'lit');
  return { framebuffer, colour: [lit] };
}

function ensureSize(state: MaterialsGpuState, width: number, height: number): void {
  if (state.width === width && state.height === height && state.gbuffer && state.lit) {
    return;
  }
  const { gl } = state;
  destroyTarget(gl, state.gbuffer);
  destroyTarget(gl, state.lit);
  state.gbuffer = createGbufferTarget(gl, width, height);
  state.lit = createLitTarget(gl, width, height, state.hdr);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  state.width = width;
  state.height = height;
}

function createShadowTarget(gl: WebGL2RenderingContext, size: number): ShadowTarget {
  const depth = createDepthTexture(gl, size, size);
  const framebuffer = createFramebuffer(gl);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
  gl.drawBuffers([gl.NONE]);
  checkFramebuffer(gl, 'shadow');
  return { framebuffer, depth, size };
}

function destroyShadow(gl: WebGL2RenderingContext, target: ShadowTarget | undefined): void {
  if (!target) {
    return;
  }
  gl.deleteFramebuffer(target.framebuffer);
  gl.deleteTexture(target.depth);
}

function ensureShadows(state: MaterialsGpuState, size: number): void {
  if (state.shadowSize === size && state.shadows[0] && state.shadows[1]) {
    return;
  }
  const { gl } = state;
  for (const target of state.shadows) {
    destroyShadow(gl, target);
  }
  state.shadows = [createShadowTarget(gl, size), createShadowTarget(gl, size)];
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  state.shadowSize = size;
}

function sceneBounds(
  state: MaterialsGpuState,
  objects: readonly MaterialGpuObject[],
): { min: Vec3; max: Vec3 } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const object of objects) {
    const geometry = geometryFor(state, object.geometry);
    const model = modelMatrix(object.transform);
    for (let corner = 0; corner < 8; corner++) {
      const x = corner & 1 ? geometry.max[0] : geometry.min[0];
      const y = corner & 2 ? geometry.max[1] : geometry.min[1];
      const z = corner & 4 ? geometry.max[2] : geometry.min[2];
      expandBounds(min, max, [
        model[0]! * x + model[4]! * y + model[8]! * z + model[12]!,
        model[1]! * x + model[5]! * y + model[9]! * z + model[13]!,
        model[2]! * x + model[6]! * y + model[10]! * z + model[14]!,
      ]);
    }
  }
  return { min, max };
}

function sceneRadius(min: Vec3, max: Vec3): number {
  return Math.max(0.5, 0.5 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
}

function shadowViewProjection(direction: Vec3, min: Vec3, max: Vec3): Mat4 {
  const length = Math.hypot(direction[0], direction[1], direction[2]) || 1;
  const dir: Vec3 = [direction[0] / length, direction[1] / length, direction[2] / length];
  const center: Vec3 = [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5];
  const radius = sceneRadius(min, max);
  const up: Vec3 = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  const eye: Vec3 = [
    center[0] - dir[0] * radius * 2,
    center[1] - dir[1] * radius * 2,
    center[2] - dir[2] * radius * 2,
  ];
  const view = mat4LookAt(eye, center, up);
  const ortho = mat4Ortho({
    left: -radius,
    right: radius,
    bottom: -radius,
    top: radius,
    near: 0.1,
    far: radius * 4 + 2,
  });
  return mat4Multiply(ortho, view);
}

function inverseCoefficients(m: ArrayLike<number>): Float32Array {
  const a00 = m[0]!;
  const a01 = m[1]!;
  const a02 = m[2]!;
  const a03 = m[3]!;
  const a10 = m[4]!;
  const a11 = m[5]!;
  const a12 = m[6]!;
  const a13 = m[7]!;
  const a20 = m[8]!;
  const a21 = m[9]!;
  const a22 = m[10]!;
  const a23 = m[11]!;
  const a30 = m[12]!;
  const a31 = m[13]!;
  const a32 = m[14]!;
  const a33 = m[15]!;
  const b = new Float32Array(12);
  b[0] = a00 * a11 - a01 * a10;
  b[1] = a00 * a12 - a02 * a10;
  b[2] = a00 * a13 - a03 * a10;
  b[3] = a01 * a12 - a02 * a11;
  b[4] = a01 * a13 - a03 * a11;
  b[5] = a02 * a13 - a03 * a12;
  b[6] = a20 * a31 - a21 * a30;
  b[7] = a20 * a32 - a22 * a30;
  b[8] = a20 * a33 - a23 * a30;
  b[9] = a21 * a32 - a22 * a31;
  b[10] = a21 * a33 - a23 * a31;
  b[11] = a22 * a33 - a23 * a32;
  return b;
}

function adjugateInto(m: ArrayLike<number>, b: Float32Array, inv: number, out: Float32Array): void {
  out[0] = (m[5]! * b[11]! - m[6]! * b[10]! + m[7]! * b[9]!) * inv;
  out[1] = (m[2]! * b[10]! - m[1]! * b[11]! - m[3]! * b[9]!) * inv;
  out[2] = (m[13]! * b[5]! - m[14]! * b[4]! + m[15]! * b[3]!) * inv;
  out[3] = (m[10]! * b[4]! - m[9]! * b[5]! - m[11]! * b[3]!) * inv;
  out[4] = (m[6]! * b[8]! - m[4]! * b[11]! - m[7]! * b[7]!) * inv;
  out[5] = (m[0]! * b[11]! - m[2]! * b[8]! + m[3]! * b[7]!) * inv;
  out[6] = (m[14]! * b[2]! - m[12]! * b[5]! - m[15]! * b[1]!) * inv;
  out[7] = (m[8]! * b[5]! - m[10]! * b[2]! + m[11]! * b[1]!) * inv;
  out[8] = (m[4]! * b[10]! - m[5]! * b[8]! + m[7]! * b[6]!) * inv;
  out[9] = (m[1]! * b[8]! - m[0]! * b[10]! - m[3]! * b[6]!) * inv;
  out[10] = (m[12]! * b[4]! - m[13]! * b[2]! + m[15]! * b[0]!) * inv;
  out[11] = (m[9]! * b[2]! - m[8]! * b[4]! - m[11]! * b[0]!) * inv;
  out[12] = (m[5]! * b[7]! - m[4]! * b[9]! - m[6]! * b[6]!) * inv;
  out[13] = (m[0]! * b[9]! - m[1]! * b[7]! + m[2]! * b[6]!) * inv;
  out[14] = (m[13]! * b[1]! - m[12]! * b[3]! - m[14]! * b[0]!) * inv;
  out[15] = (m[8]! * b[3]! - m[9]! * b[1]! + m[10]! * b[0]!) * inv;
}

function invertMat4(m: ArrayLike<number>): Float32Array {
  const b = inverseCoefficients(m);
  const det =
    b[0]! * b[11]! - b[1]! * b[10]! + b[2]! * b[9]! + b[3]! * b[8]! - b[4]! * b[7]! + b[5]! * b[6]!;
  const out = new Float32Array(16);
  if (Math.abs(det) < 1e-12) {
    return out;
  }
  adjugateInto(m, b, 1 / det, out);
  return out;
}

function packLights(state: MaterialsGpuState, program: GpuProgram, scene: MaterialsGpuScene): void {
  const { gl } = state;
  if (scene.dirLights.length > MAX_DIR_LIGHTS || scene.pointLights.length > MAX_POINT_LIGHTS) {
    throw new Error(`materials-webgl: at most ${MAX_DIR_LIGHTS} lights per kind`);
  }
  const dirs = new Float32Array(MAX_DIR_LIGHTS * 3);
  const dirColours = new Float32Array(MAX_DIR_LIGHTS * 3);
  scene.dirLights.forEach((light, index) => {
    const length = Math.hypot(...light.direction) || 1;
    dirs.set(
      [light.direction[0] / length, light.direction[1] / length, light.direction[2] / length],
      index * 3,
    );
    dirColours.set(light.colour, index * 3);
  });
  const points = new Float32Array(MAX_POINT_LIGHTS * 3);
  const pointColours = new Float32Array(MAX_POINT_LIGHTS * 3);
  scene.pointLights.forEach((light, index) => {
    points.set(light.position, index * 3);
    pointColours.set(light.colour, index * 3);
  });
  gl.uniform3fv(uniformOf(program, 'uLightDir'), dirs);
  gl.uniform3fv(uniformOf(program, 'uLightColor'), dirColours);
  gl.uniform1i(uniformOf(program, 'uDirCount'), scene.dirLights.length);
  gl.uniform3fv(uniformOf(program, 'uPointPos'), points);
  gl.uniform3fv(uniformOf(program, 'uPointColor'), pointColours);
  gl.uniform1i(uniformOf(program, 'uPointCount'), scene.pointLights.length);
}

function envKey(scene: MaterialsGpuScene): string {
  const sun = scene.dirLights[0];
  const sunDir = sun ? sun.direction.map((v) => -v).join(',') : '0,1,0';
  const sunColour = sun ? sun.colour.join(',') : '0,0,0';
  return [
    scene.env.sky.join(','),
    scene.env.ground.join(','),
    scene.env.intensity,
    sunDir,
    sunColour,
  ].join('|');
}

interface EnvDraw {
  texture: WebGLTexture;
  level: number;
  width: number;
  height: number;
  mode: number;
}

function drawEnvLevel(state: MaterialsGpuState, program: GpuProgram, draw: EnvDraw): void {
  const { gl } = state;
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    draw.texture,
    draw.level,
  );
  gl.viewport(0, 0, draw.width, draw.height);
  gl.uniform2f(uniformOf(program, 'uSize'), draw.width, draw.height);
  gl.uniform1i(uniformOf(program, 'uMode'), draw.mode);
  gl.uniform1f(
    uniformOf(program, 'uRoughness'),
    draw.level / Math.max(1, ENV_PREFILTER_LEVELS - 1),
  );
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function applyEnvUniforms(
  state: MaterialsGpuState,
  program: GpuProgram,
  scene: MaterialsGpuScene,
): void {
  const { gl } = state;
  const sun = scene.dirLights[0];
  const sunDir: Vec3 = sun ? sun.direction : [0, -1, 0];
  const sunColour: MaterialRgb = sun ? sun.colour : [0, 0, 0];
  const sunLength = Math.hypot(...sunDir) || 1;
  setRgb(gl, uniformOf(program, 'uSky'), scene.env.sky);
  setRgb(gl, uniformOf(program, 'uGround'), scene.env.ground);
  gl.uniform1f(uniformOf(program, 'uIntensity'), scene.env.intensity);
  gl.uniform3f(
    uniformOf(program, 'uSunDir'),
    -sunDir[0] / sunLength,
    -sunDir[1] / sunLength,
    -sunDir[2] / sunLength,
  );
  setRgb(gl, uniformOf(program, 'uSunColor'), sunColour);
}

function renderPrefilterLevels(state: MaterialsGpuState, program: GpuProgram): void {
  for (let level = 0; level < ENV_PREFILTER_LEVELS; level++) {
    drawEnvLevel(state, program, {
      texture: state.env.prefilter,
      level,
      width: Math.max(1, ENV_BASE_WIDTH >> level),
      height: Math.max(1, ENV_BASE_HEIGHT >> level),
      mode: 2,
    });
  }
}

function renderEnv(state: MaterialsGpuState, scene: MaterialsGpuScene): void {
  const key = envKey(scene);
  if (state.env.key === key) {
    return;
  }
  const { gl } = state;
  const program = state.programs.env;
  gl.useProgram(program.program);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, state.env.framebuffer);
  gl.bindVertexArray(null);
  applyEnvUniforms(state, program, scene);
  drawEnvLevel(state, program, {
    texture: state.env.base,
    level: 0,
    width: ENV_BASE_WIDTH,
    height: ENV_BASE_HEIGHT,
    mode: 0,
  });
  drawEnvLevel(state, program, {
    texture: state.env.irradiance,
    level: 0,
    width: IRRADIANCE_WIDTH,
    height: IRRADIANCE_HEIGHT,
    mode: 1,
  });
  renderPrefilterLevels(state, program);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  state.env.key = key;
}

function drawGeometryPass(
  state: MaterialsGpuState,
  program: GpuProgram,
  scene: MaterialsGpuScene,
  shadowMatrix?: Mat4,
): void {
  const { gl } = state;
  const isShadow = shadowMatrix !== undefined;
  gl.useProgram(program.program);
  if (isShadow) {
    gl.uniformMatrix4fv(uniformOf(program, 'uShadowViewProjection'), false, shadowMatrix);
  } else {
    gl.uniformMatrix4fv(uniformOf(program, 'uViewProjection'), false, scene.viewProjection);
    gl.uniformMatrix4fv(uniformOf(program, 'uView'), false, scene.view);
  }
  for (const object of scene.objects) {
    const geometry = geometryFor(state, object.geometry);
    const model = modelMatrix(object.transform);
    gl.uniformMatrix4fv(uniformOf(program, 'uModel'), false, model);
    if (!isShadow) {
      gl.uniformMatrix3fv(uniformOf(program, 'uNormalMatrix'), false, normalMatrix(model));
      setRgb(gl, uniformOf(program, 'uBaseColor'), object.baseColor);
      gl.uniform1f(uniformOf(program, 'uRoughness'), object.roughness);
      gl.uniform1f(uniformOf(program, 'uMetalness'), object.metalness);
      setRgb(gl, uniformOf(program, 'uEmissive'), object.emissive ?? [0, 0, 0]);
      gl.uniform1f(uniformOf(program, 'uNormalStrength'), object.normalStrength ?? 0);
      gl.uniform1f(uniformOf(program, 'uUvScale'), object.uvScale ?? 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textureFor(state, object.normalMap));
      gl.uniform1i(uniformOf(program, 'uNormalMap'), 0);
    }
    gl.bindVertexArray(geometry.vao);
    gl.drawElements(gl.TRIANGLES, geometry.count, gl.UNSIGNED_INT, 0);
  }
  gl.bindVertexArray(null);
}

function bindTexture(
  gl: WebGL2RenderingContext,
  unit: number,
  texture: WebGLTexture,
  location: WebGLUniformLocation | null,
): void {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.uniform1i(location, unit);
}

function gbufferPass(state: MaterialsGpuState, scene: MaterialsGpuScene): void {
  const { gl } = state;
  gl.bindFramebuffer(gl.FRAMEBUFFER, state.gbuffer!.framebuffer);
  gl.viewport(0, 0, scene.width, scene.height);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.depthMask(true);
  gl.clearColor(0, 0, 0, 0);
  gl.clearDepth(1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  drawGeometryPass(state, state.programs.gbuffer, scene);
}

function shadowPass(
  state: MaterialsGpuState,
  scene: MaterialsGpuScene,
  matrices: readonly Mat4[],
): void {
  const { gl } = state;
  for (let i = 0; i < matrices.length; i++) {
    const target = state.shadows[i]!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.size, target.size);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2);
    drawGeometryPass(state, state.programs.shadow, scene, matrices[i]!);
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }
}

interface ShadowSetup {
  matrices: Mat4[];
  count: number;
  normalOffset: number;
}

function shadowSetup(
  state: MaterialsGpuState,
  scene: MaterialsGpuScene,
  count: number,
): ShadowSetup {
  const bounds = sceneBounds(state, scene.objects);
  const matrices: Mat4[] = [];
  for (let i = 0; i < count; i++) {
    matrices.push(shadowViewProjection(scene.dirLights[i]!.direction, bounds.min, bounds.max));
  }
  const size = state.shadowSize || DEFAULT_SHADOW_MAP_SIZE;
  const normalOffset = count > 0 ? ((2 * sceneRadius(bounds.min, bounds.max)) / size) * 1.5 : 0;
  return { matrices, count, normalOffset };
}

function packShadowUniforms(
  state: MaterialsGpuState,
  program: GpuProgram,
  shadow: ShadowSetup,
): void {
  const { gl } = state;
  const packed = new Float32Array(MAX_SHADOW_LIGHTS * 16);
  shadow.matrices.forEach((matrix, index) => packed.set(matrix, index * 16));
  gl.uniformMatrix4fv(uniformOf(program, 'uShadowViewProjection'), false, packed);
  gl.uniform1i(uniformOf(program, 'uShadowCount'), shadow.count);
  gl.uniform1f(uniformOf(program, 'uShadowTexel'), shadow.count > 0 ? 1 / state.shadowSize : 0);
  gl.uniform1f(uniformOf(program, 'uShadowNormalOffset'), shadow.normalOffset);
}

function lightingPass(
  state: MaterialsGpuState,
  scene: MaterialsGpuScene,
  shadow: ShadowSetup,
): void {
  const { gl } = state;
  const program = state.programs.lighting;
  gl.bindFramebuffer(gl.FRAMEBUFFER, state.lit!.framebuffer);
  gl.viewport(0, 0, scene.width, scene.height);
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(program.program);
  const gbuffer = state.gbuffer!;
  bindTexture(gl, 0, gbuffer.colour[0]!, uniformOf(program, 'uAlbedoMetal'));
  bindTexture(gl, 1, gbuffer.colour[1]!, uniformOf(program, 'uNormalRough'));
  bindTexture(gl, 2, gbuffer.colour[2]!, uniformOf(program, 'uEmissiveTex'));
  bindTexture(gl, 3, gbuffer.depth!, uniformOf(program, 'uDepth'));
  bindTexture(gl, 4, state.shadows[0]?.depth ?? gbuffer.depth!, uniformOf(program, 'uShadowMap0'));
  bindTexture(gl, 5, state.shadows[1]?.depth ?? gbuffer.depth!, uniformOf(program, 'uShadowMap1'));
  bindTexture(gl, 6, state.env.irradiance, uniformOf(program, 'uIrradiance'));
  gl.uniform2f(uniformOf(program, 'uResolution'), scene.width, scene.height);
  gl.uniform3f(uniformOf(program, 'uCameraPos'), scene.eye[0], scene.eye[1], scene.eye[2]);
  const invViewProjection = invertMat4(scene.viewProjection);
  gl.uniformMatrix4fv(uniformOf(program, 'uInvViewProjection'), false, invViewProjection);
  gl.uniformMatrix4fv(uniformOf(program, 'uViewInverse'), false, invertMat4(scene.view));
  packLights(state, program, scene);
  packShadowUniforms(state, program, shadow);
  gl.uniform1f(uniformOf(program, 'uEnvIntensity'), 1);
  gl.bindVertexArray(null);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function screenPass(state: MaterialsGpuState, scene: MaterialsGpuScene): void {
  const { gl } = state;
  const program = state.programs.screen;
  const quality = scene.quality ?? {};
  const gbuffer = state.gbuffer!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, scene.width, scene.height);
  gl.useProgram(program.program);
  bindTexture(gl, 0, state.lit!.colour[0]!, uniformOf(program, 'uLit'));
  bindTexture(gl, 1, gbuffer.colour[0]!, uniformOf(program, 'uAlbedoMetal'));
  bindTexture(gl, 2, gbuffer.colour[1]!, uniformOf(program, 'uNormalRough'));
  bindTexture(gl, 3, gbuffer.depth!, uniformOf(program, 'uDepth'));
  bindTexture(gl, 4, state.env.prefilter, uniformOf(program, 'uPrefilter'));
  bindTexture(gl, 5, state.brdfLut, uniformOf(program, 'uBrdfLut'));
  gl.uniform2f(uniformOf(program, 'uResolution'), scene.width, scene.height);
  gl.uniformMatrix4fv(uniformOf(program, 'uProjection'), false, scene.projection);
  gl.uniformMatrix4fv(uniformOf(program, 'uInvProjection'), false, invertMat4(scene.projection));
  gl.uniformMatrix4fv(uniformOf(program, 'uCameraToWorld'), false, invertMat4(scene.view));
  gl.uniform1f(uniformOf(program, 'uEnvMaxLod'), ENV_PREFILTER_LEVELS - 1);
  gl.uniform1f(uniformOf(program, 'uSsrStrength'), quality.ssr === false ? 0 : 1);
  gl.uniform1f(uniformOf(program, 'uSsgiStrength'), quality.ssgi === false ? 0 : 1);
  gl.uniform1f(uniformOf(program, 'uAoStrength'), quality.ssgi === false ? 0 : 1);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function renderMaterialsGpu(state: MaterialsGpuState, scene: MaterialsGpuScene): boolean {
  if (state.disposed) {
    return false;
  }
  const { gl } = state;
  if (gl.isContextLost()) {
    return false;
  }
  const quality = scene.quality ?? {};
  const shadowCount =
    quality.shadows === false ? 0 : Math.min(MAX_SHADOW_LIGHTS, scene.dirLights.length);
  ensureSize(state, scene.width, scene.height);
  if (shadowCount > 0) {
    ensureShadows(state, quality.shadowMapSize ?? DEFAULT_SHADOW_MAP_SIZE);
  }
  renderEnv(state, scene);
  const shadow = shadowSetup(state, scene, shadowCount);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);
  gbufferPass(state, scene);
  shadowPass(state, scene, shadow.matrices);
  lightingPass(state, scene, shadow);
  screenPass(state, scene);
  gl.flush();
  return true;
}

function destroyPrograms(gl: WebGL2RenderingContext, programs: ProgramSet): void {
  for (const program of Object.values(programs)) {
    gl.deleteProgram(program.program);
  }
}

function disposeMaterialsGpu(state: MaterialsGpuState): void {
  if (state.disposed) {
    return;
  }
  state.disposed = true;
  const { gl } = state;
  for (const texture of state.textureList) {
    gl.deleteTexture(texture);
  }
  gl.deleteTexture(state.flatNormal);
  gl.deleteTexture(state.env.base);
  gl.deleteTexture(state.env.prefilter);
  gl.deleteTexture(state.env.irradiance);
  gl.deleteFramebuffer(state.env.framebuffer);
  gl.deleteTexture(state.brdfLut);
  destroyTarget(gl, state.gbuffer);
  destroyTarget(gl, state.lit);
  for (const target of state.shadows) {
    destroyShadow(gl, target);
  }
  for (const geometry of state.geometryList) {
    for (const buffer of geometry.buffers) {
      gl.deleteBuffer(buffer);
    }
    gl.deleteVertexArray(geometry.vao);
  }
  destroyPrograms(gl, state.programs);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
}

export function createMaterialsRenderer(canvas: HTMLCanvasElement): MaterialsRenderer {
  const state = createGpuState(canvas);
  return {
    render: (scene) => renderMaterialsGpu(state, scene),
    dispose: () => disposeMaterialsGpu(state),
  };
}

interface MaterialsTarget {
  canvas: HTMLCanvasElement;
  renderer: MaterialsRenderer;
}

let sharedTarget: MaterialsTarget | undefined;

function materialsTarget(): MaterialsTarget {
  if (sharedTarget) {
    return sharedTarget;
  }
  if (typeof document === 'undefined') {
    throw new Error('materials() needs a GPU-backed WebGL2 context; no CPU fallback exists');
  }
  const canvas = document.createElement('canvas');
  sharedTarget = { canvas, renderer: createMaterialsRenderer(canvas) };
  return sharedTarget;
}

export function drawMaterialsWebgl(frame: Frame, scene: MaterialsGpuScene): void {
  const target = materialsTarget();
  const { canvas, renderer } = target;
  if (canvas.width !== scene.width || canvas.height !== scene.height) {
    canvas.width = scene.width;
    canvas.height = scene.height;
  }
  if (!renderer.render(scene)) {
    throw new Error('materials() needs a GPU-backed WebGL2 context; no CPU fallback exists');
  }
  const box = scene.box ?? { x: 0, y: 0, width: scene.width, height: scene.height };
  const { ctx } = frame;
  ctx.save();
  ctx.drawImage(canvas, 0, 0, scene.width, scene.height, box.x, box.y, box.width, box.height);
  ctx.restore();
}
