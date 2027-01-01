/** @layout GPU materials: WebGL2 Cook-Torrance PBR pass with directional and point lights */

import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import type { LoadedRaster, RasterPixels } from '../core/raster.ts';
import {
  type MaterialGeometryData,
  type MaterialTransform,
  modelMatrix,
  normalMatrix,
} from './materials-geometry.ts';
import { type UniformLookup, uniformNames } from './shaders/contract.ts';
import { SHADER_CONTRACTS } from './shaders/contracts.ts';
import { MATERIALS_FRAG, MATERIALS_VERT } from './shaders/sources.generated.ts';

export const MATERIALS_VERTEX = MATERIALS_VERT;
export const MATERIALS_FRAGMENT = MATERIALS_FRAG;
export const MAX_DIR_LIGHTS = 4;
export const MAX_POINT_LIGHTS = 4;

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
  viewProjection: Float64Array | Float32Array;
  objects: readonly MaterialGpuObject[];
  dirLights: readonly MaterialDirLightGpu[];
  pointLights: readonly MaterialPointLightGpu[];
  env: MaterialEnvGpu;
}

export interface MaterialsRenderer {
  render(scene: MaterialsGpuScene): boolean;
  dispose(): void;
}

type MaterialsUniform =
  | UniformLookup<(typeof SHADER_CONTRACTS)['materials.vert.glsl']>
  | UniformLookup<(typeof SHADER_CONTRACTS)['materials.frag.glsl']>;

interface GpuGeometry {
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  count: number;
}

interface MaterialsGpuState {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
  geometries: WeakMap<MaterialGeometryData, GpuGeometry>;
  geometryList: GpuGeometry[];
  textures: WeakMap<object, WebGLTexture>;
  textureList: WebGLTexture[];
  flatNormal: WebGLTexture;
  canvas: HTMLCanvasElement;
  disposed: boolean;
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

function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, MATERIALS_VERTEX);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, MATERIALS_FRAGMENT);
  const program = gl.createProgram();
  if (!program) {
    throw new Error('materials-webgl: program allocation failed');
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
    return program;
  }
  const log = gl.getProgramInfoLog(program) ?? '';
  gl.deleteProgram(program);
  throw new Error(`materials-webgl: program link failed: ${log}`);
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
  const program = createProgram(gl);
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  for (const name of [
    ...uniformNames(SHADER_CONTRACTS['materials.vert.glsl']),
    ...uniformNames(SHADER_CONTRACTS['materials.frag.glsl']),
  ]) {
    uniforms.set(name, gl.getUniformLocation(program, name));
  }
  return {
    gl,
    program,
    uniforms,
    geometries: new WeakMap(),
    geometryList: [],
    textures: new WeakMap(),
    textureList: [],
    flatNormal: createFlatNormal(gl),
    canvas,
    disposed: false,
  };
}

function uniformOf(state: MaterialsGpuState, name: MaterialsUniform): WebGLUniformLocation | null {
  return state.uniforms.get(name) ?? null;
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
  const entry: GpuGeometry = { vao, buffers, count: geometry.indices.length };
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

function packLights(state: MaterialsGpuState, scene: MaterialsGpuScene): void {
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
  gl.uniform3fv(uniformOf(state, 'uLightDir'), dirs);
  gl.uniform3fv(uniformOf(state, 'uLightColor'), dirColours);
  gl.uniform1i(uniformOf(state, 'uDirCount'), scene.dirLights.length);
  gl.uniform3fv(uniformOf(state, 'uPointPos'), points);
  gl.uniform3fv(uniformOf(state, 'uPointColor'), pointColours);
  gl.uniform1i(uniformOf(state, 'uPointCount'), scene.pointLights.length);
}

function setFrameUniforms(state: MaterialsGpuState, scene: MaterialsGpuScene): void {
  const { gl } = state;
  gl.uniformMatrix4fv(uniformOf(state, 'uViewProjection'), false, scene.viewProjection);
  gl.uniform3f(uniformOf(state, 'uCameraPos'), scene.eye[0], scene.eye[1], scene.eye[2]);
  packLights(state, scene);
  setRgb(gl, uniformOf(state, 'uEnvSky'), scene.env.sky);
  setRgb(gl, uniformOf(state, 'uEnvGround'), scene.env.ground);
  gl.uniform1f(uniformOf(state, 'uEnvIntensity'), scene.env.intensity);
}

function setObjectUniforms(state: MaterialsGpuState, object: MaterialGpuObject): void {
  const { gl } = state;
  const model = modelMatrix(object.transform);
  gl.uniformMatrix4fv(uniformOf(state, 'uModel'), false, model);
  gl.uniformMatrix3fv(uniformOf(state, 'uNormalMatrix'), false, normalMatrix(model));
  setRgb(gl, uniformOf(state, 'uBaseColor'), object.baseColor);
  gl.uniform1f(uniformOf(state, 'uRoughness'), object.roughness);
  gl.uniform1f(uniformOf(state, 'uMetalness'), object.metalness);
  setRgb(gl, uniformOf(state, 'uEmissive'), object.emissive ?? [0, 0, 0]);
  gl.uniform1f(uniformOf(state, 'uNormalStrength'), object.normalStrength ?? 0);
  gl.uniform1f(uniformOf(state, 'uUvScale'), object.uvScale ?? 1);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, textureFor(state, object.normalMap));
  gl.uniform1i(uniformOf(state, 'uNormalMap'), 0);
}

function drawObject(state: MaterialsGpuState, object: MaterialGpuObject): void {
  const geometry = geometryFor(state, object.geometry);
  setObjectUniforms(state, object);
  state.gl.bindVertexArray(geometry.vao);
  state.gl.drawElements(state.gl.TRIANGLES, geometry.count, state.gl.UNSIGNED_INT, 0);
}

function renderMaterialsGpu(state: MaterialsGpuState, scene: MaterialsGpuScene): boolean {
  if (state.disposed) {
    return false;
  }
  const { gl } = state;
  if (gl.isContextLost()) {
    return false;
  }
  gl.viewport(0, 0, scene.width, scene.height);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);
  gl.clearColor(0, 0, 0, 0);
  gl.clearDepth(1);
  gl.depthMask(true);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.useProgram(state.program);
  setFrameUniforms(state, scene);
  for (const object of scene.objects) {
    drawObject(state, object);
  }
  gl.bindVertexArray(null);
  gl.flush();
  return true;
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
  for (const geometry of state.geometryList) {
    for (const buffer of geometry.buffers) {
      gl.deleteBuffer(buffer);
    }
    gl.deleteVertexArray(geometry.vao);
  }
  gl.deleteProgram(state.program);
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
