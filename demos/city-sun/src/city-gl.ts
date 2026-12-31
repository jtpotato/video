/** @layout City-sun WebGL2 renderer: cached VBO/IBO, sun shadow map, perspective building pass, one drawImage composite */

import { type Frame, mat4ToFloat32 } from '@video/renderer';

import {
  buildCityGeometry,
  CITY_ATTRIBUTES,
  CITY_STRIDE,
  type CityCamera,
  cityCamera,
  type CityGeometry,
  cityOrigin,
  sunDirection,
  sunLightMatrix,
} from './city-geometry.ts';
import {
  CITY_FRAGMENT,
  CITY_SHADOW_FRAGMENT,
  CITY_SHADOW_VERTEX,
  CITY_VERTEX,
} from './city-shader.ts';
import { hexToRgb } from './color.ts';
import type { CityModel } from './model.ts';
import type { Look } from './sky.ts';

const SHADOW_SIZE = 2048;
const AMBIENT = 0.6;
const BOUNCE = 0.28;
const SUN_GAIN = 0.45;
const FOG_NEAR = 180;
const FOG_FAR = 1500;
const FOG_STRENGTH = 0.85;
const SHADOW_BIAS = 0.0006;
const WARM = '#ffcf86';
const WARM_ALT = '#ffa55a';
const WARM_DIM = '#d9a463';

const MAIN_UNIFORMS = [
  'uViewProjection',
  'uOrigin',
  'uEye',
  'uSunDir',
  'uLightViewProjection',
  'uSunColor',
  'uSkyColor',
  'uBounceColor',
  'uHazeColor',
  'uWarmColor',
  'uWarmAlt',
  'uWarmDim',
  'uAmbient',
  'uBounceAmount',
  'uSunGain',
  'uRoofLambert',
  'uFogNear',
  'uFogFar',
  'uFogStrength',
  'uShadowMap',
  'uShadowBias',
] as const;

const SHADOW_UNIFORMS = ['uLightViewProjection'] as const;

interface CityGpu {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  main: WebGLProgram;
  shadow: WebGLProgram;
  mainUniforms: Map<string, WebGLUniformLocation | null>;
  shadowUniforms: Map<string, WebGLUniformLocation | null>;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  shadowFbo: WebGLFramebuffer;
  shadowTexture: WebGLTexture;
  model?: CityModel;
  geometry?: CityGeometry;
  centre: [number, number];
  unit: number;
  width: number;
  height: number;
}

export interface CityRenderInput {
  frame: Frame;
  model: CityModel;
  look: Look;
  roll: number;
}

interface ShadowTarget {
  fbo: WebGLFramebuffer;
  texture: WebGLTexture;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (shader === null) {
    throw new Error('city-sun: shader allocation failed');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    return shader;
  }
  const log = gl.getShaderInfoLog(shader) ?? '';
  gl.deleteShader(shader);
  throw new Error(`city-sun: shader compile failed: ${log}`);
}

function linkProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertex);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragment);
  const program = gl.createProgram();
  if (program === null) {
    throw new Error('city-sun: program allocation failed');
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
    return program;
  }
  const log = gl.getProgramInfoLog(program) ?? '';
  gl.deleteProgram(program);
  throw new Error(`city-sun: program link failed: ${log}`);
}

function uniformMap(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  names: readonly string[],
): Map<string, WebGLUniformLocation | null> {
  const map = new Map<string, WebGLUniformLocation | null>();
  for (const name of names) {
    map.set(name, gl.getUniformLocation(program, name));
  }
  return map;
}

function bindAttributes(
  gl: WebGL2RenderingContext,
  vao: WebGLVertexArrayObject,
  vbo: WebGLBuffer,
  ibo: WebGLBuffer,
): void {
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  const stride = CITY_STRIDE * 4;
  for (let i = 0; i < CITY_ATTRIBUTES.length; i++) {
    const attribute = CITY_ATTRIBUTES[i]!;
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, attribute.size, gl.FLOAT, false, stride, attribute.offset * 4);
  }
  gl.bindVertexArray(null);
}

function createShadowTarget(gl: WebGL2RenderingContext): ShadowTarget {
  const texture = gl.createTexture();
  const fbo = gl.createFramebuffer();
  if (texture === null || fbo === null) {
    throw new Error('city-sun: shadow target allocation failed');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.DEPTH_COMPONENT24,
    SHADOW_SIZE,
    SHADOW_SIZE,
    0,
    gl.DEPTH_COMPONENT,
    gl.UNSIGNED_INT,
    null,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  if (!complete) {
    throw new Error('city-sun: shadow framebuffer incomplete');
  }
  return { fbo, texture };
}

interface CityScene {
  camera: CityCamera;
  light: Float32Array;
  sun: readonly [number, number, number];
  look: Look;
}

function createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    depth: true,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  if (gl === null || gl.isContextLost()) {
    throw new Error('city-sun needs a GPU-backed WebGL2 context for the 3D city');
  }
  return gl;
}

function createGpu(canvas: HTMLCanvasElement): CityGpu {
  const gl = createContext(canvas);
  const main = linkProgram(gl, CITY_VERTEX, CITY_FRAGMENT);
  const shadow = linkProgram(gl, CITY_SHADOW_VERTEX, CITY_SHADOW_FRAGMENT);
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();
  if (vao === null || vbo === null || ibo === null) {
    throw new Error('city-sun: vertex buffer allocation failed');
  }
  bindAttributes(gl, vao, vbo, ibo);
  const target = createShadowTarget(gl);
  return {
    canvas,
    gl,
    main,
    shadow,
    mainUniforms: uniformMap(gl, main, MAIN_UNIFORMS),
    shadowUniforms: uniformMap(gl, shadow, SHADOW_UNIFORMS),
    vao,
    vbo,
    ibo,
    shadowFbo: target.fbo,
    shadowTexture: target.texture,
    centre: [0, 0],
    unit: 1,
    width: 0,
    height: 0,
  };
}

let gpu: CityGpu | undefined;

function ensureGpu(): CityGpu | undefined {
  if (typeof document === 'undefined') {
    return undefined;
  }
  gpu ??= createGpu(document.createElement('canvas'));
  if (gpu.gl.isContextLost()) {
    throw new Error('city-sun: WebGL2 context lost');
  }
  return gpu;
}

function uploadGeometry(state: CityGpu, model: CityModel): void {
  const geometry = buildCityGeometry(model);
  const { gl } = state;
  gl.bindVertexArray(state.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, state.vbo);
  gl.bufferData(gl.ARRAY_BUFFER, geometry.data, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, state.ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  const origin = cityOrigin(model);
  state.model = model;
  state.geometry = geometry;
  state.centre = origin.centre;
  state.unit = origin.unit;
}

function resize(state: CityGpu, width: number, height: number): void {
  if (state.width === width && state.height === height) {
    return;
  }
  state.canvas.width = width;
  state.canvas.height = height;
  state.width = width;
  state.height = height;
}

function mainLoc(state: CityGpu, name: string): WebGLUniformLocation | null {
  return state.mainUniforms.get(name) ?? null;
}

function shadowLoc(state: CityGpu, name: string): WebGLUniformLocation | null {
  return state.shadowUniforms.get(name) ?? null;
}

function setColor(state: CityGpu, name: string, hex: string): void {
  const rgb = hexToRgb(hex);
  state.gl.uniform3f(mainLoc(state, name), rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
}

function setCameraUniforms(state: CityGpu, camera: CityCamera): void {
  const { gl } = state;
  gl.uniformMatrix4fv(
    mainLoc(state, 'uViewProjection'),
    false,
    mat4ToFloat32(camera.viewProjection),
  );
  gl.uniform3f(mainLoc(state, 'uOrigin'), camera.origin[0], camera.origin[1], camera.origin[2]);
  gl.uniform3f(mainLoc(state, 'uEye'), camera.eye[0], camera.eye[1], camera.eye[2]);
}

function setLightUniforms(state: CityGpu, scene: CityScene): void {
  const { gl } = state;
  const { light, sun, look } = scene;
  const pal = look.palette;
  gl.uniformMatrix4fv(mainLoc(state, 'uLightViewProjection'), false, light);
  gl.uniform3f(mainLoc(state, 'uSunDir'), sun[0], sun[1], sun[2]);
  setColor(state, 'uSunColor', pal.lightSun);
  setColor(state, 'uSkyColor', pal.lightSky);
  setColor(state, 'uBounceColor', pal.haze);
  setColor(state, 'uHazeColor', pal.haze);
  setColor(state, 'uWarmColor', WARM);
  setColor(state, 'uWarmAlt', WARM_ALT);
  setColor(state, 'uWarmDim', WARM_DIM);
  const elevation = (Math.max(0.5, look.sunElevation) * Math.PI) / 180;
  gl.uniform1f(mainLoc(state, 'uAmbient'), AMBIENT);
  gl.uniform1f(mainLoc(state, 'uBounceAmount'), BOUNCE);
  gl.uniform1f(mainLoc(state, 'uSunGain'), SUN_GAIN);
  gl.uniform1f(mainLoc(state, 'uRoofLambert'), 0.3 + 0.7 * Math.sin(elevation));
  gl.uniform1f(mainLoc(state, 'uFogNear'), FOG_NEAR);
  gl.uniform1f(mainLoc(state, 'uFogFar'), FOG_FAR);
  gl.uniform1f(mainLoc(state, 'uFogStrength'), FOG_STRENGTH);
  gl.uniform1f(mainLoc(state, 'uShadowBias'), SHADOW_BIAS);
  gl.uniform1i(mainLoc(state, 'uShadowMap'), 0);
}

function renderShadow(state: CityGpu, light: Float32Array): void {
  const { gl, geometry } = state;
  if (geometry === undefined) {
    return;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, state.shadowFbo);
  gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LESS);
  gl.depthMask(true);
  gl.colorMask(false, false, false, false);
  gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.FRONT);
  gl.disable(gl.BLEND);
  gl.clearDepth(1);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.useProgram(state.shadow);
  gl.uniformMatrix4fv(shadowLoc(state, 'uLightViewProjection'), false, light);
  gl.bindVertexArray(state.vao);
  gl.drawElements(gl.TRIANGLES, geometry.indexCount, gl.UNSIGNED_INT, 0);
  gl.bindVertexArray(null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.colorMask(true, true, true, true);
}

function renderMain(state: CityGpu, scene: CityScene): void {
  const { gl, geometry } = state;
  if (geometry === undefined) {
    return;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, state.width, state.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clearDepth(1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LESS);
  gl.depthMask(true);
  gl.colorMask(true, true, true, true);
  gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.BACK);
  gl.frontFace(gl.CCW);
  gl.disable(gl.BLEND);
  gl.useProgram(state.main);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.shadowTexture);
  setCameraUniforms(state, scene.camera);
  setLightUniforms(state, scene);
  gl.bindVertexArray(state.vao);
  gl.drawElements(gl.TRIANGLES, geometry.indexCount, gl.UNSIGNED_INT, 0);
  gl.bindVertexArray(null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.flush();
}

function composite(frame: Frame, canvas: HTMLCanvasElement): void {
  const ctx = frame.ctx;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(canvas, 0, 0, frame.width, frame.height);
  ctx.restore();
}

export function drawCity3d(input: CityRenderInput): boolean {
  const { frame, model, look, roll } = input;
  const state = ensureGpu();
  if (state === undefined) {
    return false;
  }
  resize(state, frame.width, frame.height);
  if (state.model !== model) {
    uploadGeometry(state, model);
  }
  const geometry = state.geometry;
  if (geometry === undefined) {
    return false;
  }
  const camera = cityCamera({
    camera: frame.camera3d,
    viewport: frame.size,
    roll,
    centre: state.centre,
    unit: state.unit,
  });
  const sun = sunDirection(look);
  const light = mat4ToFloat32(sunLightMatrix(geometry.bounds, sun).viewProjection);
  renderShadow(state, light);
  renderMain(state, { camera, light, sun, look });
  composite(frame, state.canvas);
  return true;
}
