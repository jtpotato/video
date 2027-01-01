/** @layout PBR materials layer: token-coloured primitives lit by directional and point lights */

import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import { type Mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../core/matrix.ts';
import type { Draw } from '../core/scene.ts';
import { type ColourToken, resolveColour } from '../design/tokens.ts';
import type { DesignSystem } from '../design/types.ts';
import {
  boxGeometry,
  cylinderGeometry,
  type MaterialGeometryData,
  type MaterialTransform,
  planeGeometry,
  sphereGeometry,
} from './materials-geometry.ts';
import {
  drawMaterialsWebgl,
  type MaterialBox,
  type MaterialDirLightGpu,
  type MaterialEnvGpu,
  type MaterialGpuObject,
  type MaterialPointLightGpu,
  type MaterialQuality,
  type MaterialRgb,
  type MaterialsGpuScene,
  type MaterialTextureSource,
} from './materials-webgl.ts';
import { parseRgb } from './raster.ts';

export const sphere = sphereGeometry;
export const box = boxGeometry;
export const cylinder = cylinderGeometry;
export const plane = planeGeometry;

const DEFAULT_FOV = 38;
const DEFAULT_NEAR = 0.1;
const DEFAULT_FAR = 100;

export interface MaterialSpec {
  colour: ColourToken;
  roughness?: number;
  metalness?: number;
  emissive?: ColourToken;
  emissiveIntensity?: number;
  normalMap?: MaterialTextureSource;
  normalStrength?: number;
  uvScale?: number;
}

export type MaterialLight =
  | { kind: 'directional'; direction: Vec3; colour: ColourToken; intensity?: number }
  | { kind: 'point'; position: Vec3; colour: ColourToken; intensity?: number };

export interface MaterialObject {
  geometry: MaterialGeometryData;
  material: MaterialSpec;
  transform?: MaterialTransform;
}

export interface MaterialsCamera {
  position: Vec3;
  target: Vec3;
  up?: Vec3;
  fov?: number;
  near?: number;
  far?: number;
}

export interface MaterialEnvironment {
  sky: ColourToken;
  ground: ColourToken;
  intensity?: number;
}

export type MaterialFrameSource<T> = T | ((frame: Frame) => T);

export interface MaterialsOptions {
  design: DesignSystem;
  camera: MaterialFrameSource<MaterialsCamera>;
  lights: MaterialFrameSource<readonly MaterialLight[]>;
  objects: MaterialFrameSource<readonly MaterialObject[]>;
  environment?: MaterialFrameSource<MaterialEnvironment>;
  box?: MaterialBox;
  quality?: MaterialQuality;
}

function resolveFrameValue<T>(source: MaterialFrameSource<T>, frame: Frame): T {
  return typeof source === 'function' ? (source as (f: Frame) => T)(frame) : source;
}

function tokenRgb(design: DesignSystem, token: ColourToken): MaterialRgb {
  const value = resolveColour(design, token);
  const rgb = parseRgb(value);
  if (!rgb) {
    throw new Error(`materials(): colour token "${token}" did not resolve to a colour`);
  }
  return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
}

function scaled(rgb: MaterialRgb, intensity: number): MaterialRgb {
  return [rgb[0] * intensity, rgb[1] * intensity, rgb[2] * intensity];
}

interface CameraMatrices {
  eye: Vec3;
  view: Mat4;
  projection: Mat4;
  viewProjection: Mat4;
  near: number;
  far: number;
}

function cameraMatrices(camera: MaterialsCamera, width: number, height: number): CameraMatrices {
  const near = camera.near ?? DEFAULT_NEAR;
  const far = camera.far ?? DEFAULT_FAR;
  const projection = mat4Perspective(
    camera.fov ?? DEFAULT_FOV,
    width / Math.max(1, height),
    near,
    far,
  );
  const view = mat4LookAt(camera.position, camera.target, camera.up ?? [0, 1, 0]);
  return {
    eye: camera.position,
    view,
    projection,
    viewProjection: mat4Multiply(projection, view),
    near,
    far,
  };
}

function resolveLight(
  design: DesignSystem,
  light: MaterialLight,
): MaterialDirLightGpu | MaterialPointLightGpu {
  const colour = scaled(tokenRgb(design, light.colour), light.intensity ?? 1);
  if (light.kind === 'directional') {
    return { direction: light.direction, colour };
  }
  return { position: light.position, colour };
}

function splitLights(
  design: DesignSystem,
  lights: readonly MaterialLight[],
): { dirLights: MaterialDirLightGpu[]; pointLights: MaterialPointLightGpu[] } {
  const dirLights: MaterialDirLightGpu[] = [];
  const pointLights: MaterialPointLightGpu[] = [];
  for (const light of lights) {
    const resolved = resolveLight(design, light);
    if ('direction' in resolved) {
      dirLights.push(resolved);
    } else {
      pointLights.push(resolved);
    }
  }
  return { dirLights, pointLights };
}

function resolveObject(design: DesignSystem, object: MaterialObject): MaterialGpuObject {
  const { material } = object;
  const emissive = material.emissive
    ? scaled(tokenRgb(design, material.emissive), material.emissiveIntensity ?? 1)
    : undefined;
  return {
    geometry: object.geometry,
    transform: object.transform,
    baseColor: tokenRgb(design, material.colour),
    roughness: material.roughness ?? 0.5,
    metalness: material.metalness ?? 0,
    emissive,
    normalMap: material.normalMap,
    normalStrength: material.normalStrength,
    uvScale: material.uvScale,
  };
}

function resolveEnv(design: DesignSystem, env: MaterialEnvironment): MaterialEnvGpu {
  return {
    sky: tokenRgb(design, env.sky),
    ground: tokenRgb(design, env.ground),
    intensity: env.intensity ?? 1,
  };
}

const DEFAULT_ENV: MaterialEnvironment = { sky: 'plate', ground: 'ink', intensity: 1 };

export function materials(options: MaterialsOptions): Draw {
  return (frame) => {
    const { design } = options;
    const width = options.box?.width ?? frame.width;
    const height = options.box?.height ?? frame.height;
    const camera = cameraMatrices(resolveFrameValue(options.camera, frame), width, height);
    const lights = splitLights(design, resolveFrameValue(options.lights, frame));
    const objects = resolveFrameValue(options.objects, frame).map((object) =>
      resolveObject(design, object),
    );
    const environment = resolveFrameValue(options.environment ?? DEFAULT_ENV, frame);
    const scene: MaterialsGpuScene = {
      width,
      height,
      box: options.box,
      eye: camera.eye,
      view: camera.view,
      projection: camera.projection,
      viewProjection: camera.viewProjection,
      near: camera.near,
      far: camera.far,
      objects,
      dirLights: lights.dirLights,
      pointLights: lights.pointLights,
      env: resolveEnv(design, environment),
      quality: options.quality,
    };
    drawMaterialsWebgl(frame, scene);
  };
}
