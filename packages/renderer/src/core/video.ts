/** @layout VideoSpec, video() factory, and renderFrame entry point */

import { designKit } from '../design/define.ts';
import type { DesignSystem } from '../design/types.ts';
import { ATTRIBUTION_STRIP, type AttributionItem, drawAttribution } from '../draw/attribution.ts';
import { type FilmFrame, type FilmLook, filmLook, textOverlaySurface } from '../draw/film.ts';
import { resetTextOverlay } from '../draw/text-layer.ts';
import type { ThemeOverrides } from '../draw/theme.ts';
import {
  type Camera,
  type CameraKey,
  cameraKeyframes,
  type CameraTimedKey,
  identityCamera,
  resolveCameraTimedKeys,
  type Size,
  type Vec2,
  worldToScreen,
} from './camera.ts';
import {
  type Camera3D,
  type Camera3DKey,
  camera3DKeyframes,
  type Camera3DTimedKey,
  identityCamera3D,
  project3D,
  resolveCamera3DTimedKeys,
  type Vec3,
} from './camera3d.ts';
import { Frame, type SafeInsets } from './frame.ts';
import { compileLayer, type Layer } from './layer.ts';
import { mapCamera3D } from './map-camera.ts';
import {
  cameraFocusDistance,
  type DepthField,
  mapShutter,
  photoDepthField,
  sceneShutter,
  type ShutterField,
  shutterReachPixels,
  shutterTaps,
} from './photo.ts';
import type { OffscreenSurface } from './platform.ts';
import { cameraBasis } from './projector3d.ts';
import { type SceneLayer, sequence, validateSceneTimes, walkSceneTree } from './scene.ts';
import {
  type DurationRef,
  isTimeline,
  LAYER_TIMING,
  type LayerTiming,
  markerEntries,
  type MarkerName,
  type MarkerSource,
  resolveDuration,
  resolveMarkerTime,
  type TimedLayer,
  type TimeRef,
} from './timeline.ts';

export interface RenderFrameOptions {
  record?: boolean;
  typeOverlay?: boolean;
  wrapContext?: (ctx: CanvasRenderingContext2D) => CanvasRenderingContext2D;
}

export interface CameraAtOptions {
  viewport?: Size;
  frame?: Frame;
  markers?: MarkerSource;
}

export interface HoldSpan {
  start: number;
  end: number;
}

export type HoldRef<K extends string = string> = TimeRef<K> | readonly [TimeRef<K>, TimeRef<K>];

export interface VideoSpec<M extends MarkerSource = MarkerSource> {
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  theme?: ThemeOverrides;
  design?: DesignSystem;
  audio?: string;
  markers?: M;
  attribution?: AttributionItem | readonly AttributionItem[] | false;
  camera?: CameraKey[] | ((frame: Frame) => Camera);
  camera3d?: Camera3DKey[];
  look?: FilmLook;
  holds?: readonly HoldSpan[];
  cuts?: readonly number[];
  render: SceneLayer;
}

export type VideoOptions<M extends MarkerSource = MarkerSource> = Omit<
  VideoSpec<M>,
  | 'name'
  | 'width'
  | 'height'
  | 'fps'
  | 'duration'
  | 'markers'
  | 'camera'
  | 'camera3d'
  | 'look'
  | 'holds'
  | 'cuts'
> & {
  name?: string;
  width?: number;
  height?: number;
  fps?: number;
  duration?: DurationRef<MarkerName<M>>;
  markers?: M;
  camera?: CameraTimedKey<MarkerName<M>>[] | ((frame: Frame) => Camera);
  camera3d?: Camera3DTimedKey<MarkerName<M>>[];
  look?: Partial<FilmLook>;
  holds?: readonly HoldRef<MarkerName<M>>[];
  cuts?: readonly TimeRef<MarkerName<M>>[];
  tail?: number;
};

type ResolvedMarkers<M extends MarkerSource | undefined> = M extends MarkerSource
  ? M
  : MarkerSource;

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`video() ${label} must be a positive integer, got ${String(value)}`);
  }
}

function validateDimensions(options: VideoOptions): void {
  assertPositiveInteger(options.width ?? 1920, 'width');
  assertPositiveInteger(options.height ?? 1080, 'height');
  const fps = options.fps ?? 60;
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Error(`video() fps must be a positive finite number, got ${String(fps)}`);
  }
}

function validateMarkers(markers: MarkerSource | undefined, videoName: string): void {
  if (markers === undefined) {
    return;
  }
  for (const [name, value] of Object.entries(markers)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(
        `video() marker "${name}" must be a finite number of seconds, got ${String(value)}`,
      );
    }
    if (value < 0) {
      throw new Error(`video() marker "${name}" at ${value}s is before 0s in ${videoName}`);
    }
  }
}

function positiveDuration(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`video() duration must be a positive number of seconds, got ${String(value)}`);
  }
  return value;
}

function layerEnds(render: SceneLayer, markers: MarkerSource): number[] {
  const ends: number[] = [];
  walkSceneTree(render, (entry) => {
    const timing = layerTimingOf(entry.draw);
    if (timing !== undefined) {
      const end = timing.end(markers);
      if (Number.isFinite(end)) {
        ends.push(end);
      }
    }
  });
  return ends;
}

function markerLast(markers: MarkerSource | undefined): number {
  if (isTimeline(markers)) {
    return markers.last;
  }
  const entries = markerEntries(markers);
  if (entries.length === 0) {
    return 0;
  }
  return Math.max(...entries.map(([, at]) => at));
}

function resolveAutoDuration(
  options: VideoOptions,
  render: SceneLayer,
  markers: MarkerSource | undefined,
  videoName: string,
): number | undefined {
  const ends = layerEnds(render, markers ?? {});
  if (ends.length === 0) {
    return undefined;
  }
  const base = Math.max(markerLast(markers), ...ends);
  const tail = options.tail ?? 0.5;
  return positiveDuration(base + tail);
}

function resolveVideoDuration(
  options: VideoOptions,
  render: SceneLayer,
  markers: MarkerSource | undefined,
  videoName: string,
): number {
  if (options.duration !== undefined) {
    return resolveDuration(options.duration, markers, videoName);
  }
  const auto = resolveAutoDuration(options, render, markers, videoName);
  if (auto !== undefined) {
    return auto;
  }
  if (isTimeline(markers)) {
    return positiveDuration(markers.end());
  }
  const entries = markerEntries(markers);
  if (entries.length > 0) {
    return positiveDuration(Math.max(...entries.map(([, at]) => at)));
  }
  throw new Error('video() needs a duration: pass duration or timeline() markers');
}

function formatSeconds(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

function validateMarkerRange(
  markers: MarkerSource | undefined,
  duration: number,
  videoName: string,
): void {
  for (const [name, at] of markerEntries(markers)) {
    if (at > duration + 1e-9) {
      throw new Error(
        `Marker "${name}" at ${formatSeconds(at)}s is after video duration ${formatSeconds(duration)}s in ${videoName}; extend duration (for example duration: cues.end(tail))`,
      );
    }
  }
}

function layerTimingOf(value: unknown): LayerTiming | undefined {
  if (typeof value !== 'function') {
    return undefined;
  }
  return (value as TimedLayer)[LAYER_TIMING];
}

interface TimedLayerValidation {
  render: SceneLayer;
  camera: VideoSpec['camera'];
  markers: MarkerSource;
  duration: number;
  videoName: string;
}

function validateTimedLayers(context: TimedLayerValidation): void {
  const { render, camera, markers, duration, videoName } = context;
  const check = (timing: LayerTiming | undefined): void => {
    if (timing === undefined) {
      return;
    }
    const end = timing.end(markers);
    if (end > duration + 1e-9) {
      throw new Error(
        `${timing.name} ends at ${formatSeconds(end)}s, after video duration ${formatSeconds(duration)}s in ${videoName}`,
      );
    }
  };
  walkSceneTree(render, (entry) => check(layerTimingOf(entry.draw)));
  if (typeof camera === 'function') {
    check(layerTimingOf(camera));
  }
}

function keyTime(key: CameraKey | CameraTimedKey | Camera3DKey | Camera3DTimedKey): unknown {
  return Array.isArray(key) ? key[0] : (key as { at: unknown }).at;
}

function hasTimedKeys(
  keys: readonly (CameraKey | CameraTimedKey | Camera3DKey | Camera3DTimedKey)[],
): boolean {
  return keys.some((key) => typeof keyTime(key) !== 'number');
}

function normalizeCamera(
  camera: CameraTimedKey[] | ((frame: Frame) => Camera) | undefined,
  markers: MarkerSource | undefined,
  videoName: string,
): VideoSpec['camera'] {
  if (!Array.isArray(camera)) {
    return camera;
  }
  return hasTimedKeys(camera)
    ? resolveCameraTimedKeys(camera, markers, videoName)
    : (camera as CameraKey[]);
}

function normalizeCamera3d(
  camera3d: Camera3DTimedKey[] | undefined,
  markers: MarkerSource | undefined,
  videoName: string,
): Camera3DKey[] | undefined {
  if (camera3d === undefined) {
    return undefined;
  }
  return hasTimedKeys(camera3d)
    ? resolveCamera3DTimedKeys(camera3d, markers, videoName)
    : (camera3d as Camera3DKey[]);
}

interface VideoResolution<M extends MarkerSource> {
  options: VideoOptions<M>;
  name: string;
  duration: number;
  render: SceneLayer;
  camera: VideoSpec['camera'];
  camera3d: Camera3DKey[] | undefined;
  look: FilmLook | undefined;
  holds: HoldSpan[] | undefined;
  cuts: number[] | undefined;
}

function resolveHoldRef(
  ref: HoldRef,
  markers: MarkerSource | undefined,
  duration: number,
  label: string,
): HoldSpan {
  if (Array.isArray(ref)) {
    const [startRef, endRef] = ref as readonly [TimeRef, TimeRef];
    return {
      start: resolveMarkerTime(startRef, markers, label),
      end: resolveMarkerTime(endRef, markers, label),
    };
  }
  return { start: resolveMarkerTime(ref as TimeRef, markers, label), end: duration };
}

function normalizeHolds(
  holds: readonly HoldRef[] | undefined,
  markers: MarkerSource | undefined,
  duration: number,
  videoName: string,
): HoldSpan[] | undefined {
  if (holds === undefined) {
    return undefined;
  }
  return holds.map((ref, index) =>
    resolveHoldRef(ref, markers, duration, `holds[${index}] in ${videoName}`),
  );
}

function normalizeCuts(
  cuts: readonly TimeRef[] | undefined,
  markers: MarkerSource | undefined,
  videoName: string,
): number[] | undefined {
  if (cuts === undefined) {
    return undefined;
  }
  return cuts.map((ref, index) =>
    resolveMarkerTime(ref, markers, `cuts[${index}] in ${videoName}`),
  );
}

function setSpecField(
  spec: VideoSpec,
  key: 'camera' | 'camera3d' | 'look' | 'holds' | 'cuts',
  value: unknown,
): void {
  const target = spec as unknown as Record<string, unknown>;
  if (value === undefined) {
    delete target[key];
    return;
  }
  target[key] = value;
}

function buildVideoSpec<M extends MarkerSource>(resolved: VideoResolution<M>): VideoSpec<M> {
  const { options, name, duration, render } = resolved;
  const spec = {
    ...options,
    name,
    width: options.width ?? 1920,
    height: options.height ?? 1080,
    fps: options.fps ?? 60,
    duration,
    render,
  } as VideoSpec<M>;
  setSpecField(spec, 'camera', resolved.camera);
  setSpecField(spec, 'camera3d', resolved.camera3d);
  setSpecField(spec, 'look', resolved.look);
  if (options.design !== undefined) {
    const kit = designKit(options.design);
    spec.theme = mergeDesignTheme(kit.theme, options.theme);
  }
  setSpecField(spec, 'holds', resolved.holds);
  setSpecField(spec, 'cuts', resolved.cuts);
  return spec;
}

function mergeDesignTheme(
  base: ThemeOverrides,
  overrides: ThemeOverrides | undefined,
): ThemeOverrides {
  if (overrides === undefined) {
    return base;
  }
  return {
    ...base,
    ...overrides,
    fontSize: { ...base.fontSize, ...overrides.fontSize },
    mapStyles: { ...base.mapStyles, ...overrides.mapStyles },
  };
}

interface ResolvedCameras {
  camera: VideoSpec['camera'];
  camera3d: Camera3DKey[] | undefined;
}

function resolveCameras(
  options: VideoOptions,
  markers: MarkerSource | undefined,
  name: string,
): ResolvedCameras {
  return {
    camera: normalizeCamera(
      options.camera as CameraTimedKey[] | ((frame: Frame) => Camera) | undefined,
      markers,
      name,
    ),
    camera3d: normalizeCamera3d(options.camera3d as Camera3DTimedKey[] | undefined, markers, name),
  };
}

function resolveDeclarations(
  options: VideoOptions,
  markers: MarkerSource | undefined,
  duration: number,
  name: string,
): { holds: HoldSpan[] | undefined; cuts: number[] | undefined } {
  return {
    holds: normalizeHolds(options.holds as readonly HoldRef[] | undefined, markers, duration, name),
    cuts: normalizeCuts(options.cuts as readonly TimeRef[] | undefined, markers, name),
  };
}

export function video<const M extends MarkerSource | undefined = undefined>(
  options: VideoOptions<ResolvedMarkers<M>> & { markers?: M },
): VideoSpec<ResolvedMarkers<M>> {
  validateDimensions(options);
  const name = options.name ?? 'video';
  const markers = options.markers as MarkerSource | undefined;
  validateMarkers(markers, name);
  const markerSource = markers ?? {};
  const render = compileLayer(options.render as Layer, markerSource, name) as SceneLayer;
  validateSceneTimes(render, markerSource, name);
  const duration = resolveVideoDuration(options, render, markers, name);
  validateMarkerRange(markers, duration, name);
  const { camera, camera3d } = resolveCameras(options, markers, name);
  validateTimedLayers({
    render,
    camera,
    markers: markerSource,
    duration,
    videoName: name,
  });
  const kit = options.design === undefined ? undefined : designKit(options.design);
  const look =
    kit === undefined && options.look === undefined
      ? undefined
      : filmLook({ ...(kit?.look ?? {}), ...options.look });
  const { holds, cuts } = resolveDeclarations(options, markers, duration, name);
  return buildVideoSpec({
    options,
    name,
    duration,
    render,
    camera,
    camera3d,
    look,
    holds,
    cuts,
  });
}

function viewportOf(video: VideoSpec, options: CameraAtOptions): Size {
  return options.viewport ?? { width: video.width, height: video.height };
}

function resolvedCameraKeys(video: VideoSpec, markers: MarkerSource | undefined): CameraKey[] {
  const keys = video.camera as readonly CameraTimedKey[];
  return hasTimedKeys(keys)
    ? resolveCameraTimedKeys(keys, markers, video.name)
    : (video.camera as CameraKey[]);
}

function resolvedCamera3dKeys(video: VideoSpec, markers: MarkerSource | undefined): Camera3DKey[] {
  const keys = video.camera3d as readonly Camera3DTimedKey[];
  return hasTimedKeys(keys)
    ? resolveCamera3DTimedKeys(keys, markers, video.name)
    : (video.camera3d as Camera3DKey[]);
}

interface CameraWithAt {
  at(time: number, viewport?: Size, markers?: MarkerSource): Camera;
}

function hasCameraAt(camera: unknown): camera is CameraWithAt {
  return typeof camera === 'function' && typeof (camera as { at?: unknown }).at === 'function';
}

interface Camera3DWithAt {
  at(time: number, viewport?: Size, markers?: MarkerSource): Camera3D;
}

function hasCamera3dAt(camera: unknown): camera is Camera3DWithAt {
  return typeof camera === 'function' && typeof (camera as { at?: unknown }).at === 'function';
}

export function cameraAt(
  video: VideoSpec,
  time: number,
  options: CameraAtOptions = {},
): Camera | undefined {
  const viewport = viewportOf(video, options);
  const markers = options.markers ?? video.markers;
  if (Array.isArray(video.camera)) {
    return cameraKeyframes(time, resolvedCameraKeys(video, markers), undefined, viewport);
  }
  if (hasCameraAt(video.camera)) {
    return video.camera.at(time, viewport, markers);
  }
  if (typeof video.camera === 'function') {
    return options.frame === undefined ? undefined : video.camera(options.frame);
  }
  return undefined;
}

export function camera3dAt(
  video: VideoSpec,
  time: number,
  options: CameraAtOptions = {},
): Camera3D | undefined {
  const viewport = viewportOf(video, options);
  const markers = options.markers ?? video.markers;
  const camera = video.camera3d as unknown;
  if (Array.isArray(camera)) {
    return camera3DKeyframes(time, resolvedCamera3dKeys(video, markers), undefined, viewport);
  }
  if (hasCamera3dAt(camera)) {
    return camera.at(time, viewport, markers);
  }
  if (typeof camera === 'function') {
    return options.frame === undefined
      ? undefined
      : (camera as (frame: Frame) => Camera3D)(options.frame);
  }
  return undefined;
}

interface RenderFrameContext {
  ctx: CanvasRenderingContext2D;
  time: number;
  creditsEnabled: boolean;
  record: boolean;
  textOverlay?: OffscreenSurface;
  wrapCtx?: (ctx: CanvasRenderingContext2D) => CanvasRenderingContext2D;
}

function createRenderFrame(video: VideoSpec, context: RenderFrameContext): Frame {
  const { ctx, time, creditsEnabled, record, textOverlay, wrapCtx } = context;
  const frame = new Frame(ctx, {
    width: video.width,
    height: video.height,
    time,
    theme: video.theme,
    design: video.design,
    markers: video.markers,
    lens: video.look?.lens,
    safe: attributionSafe(video),
    collectCredits: creditsEnabled,
    record,
    textOverlay,
    wrapCtx,
  });
  const camera = cameraAt(video, time, { viewport: frame.size, frame });
  if (camera !== undefined) {
    frame.camera = camera;
  }
  const camera3d = camera3dAt(video, time, { viewport: frame.size, frame });
  if (camera3d !== undefined) {
    frame.camera3d = camera3d;
  }
  return frame;
}

function averageMotion(from: Vec2[], to: Vec2[]): Vec2 | undefined {
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < from.length; i++) {
    dx += to[i]![0] - from[i]![0];
    dy += to[i]![1] - from[i]![1];
  }
  const motion: Vec2 = [dx / Math.max(1, from.length), dy / Math.max(1, from.length)];
  return Number.isFinite(motion[0]) && Number.isFinite(motion[1]) ? motion : undefined;
}

function mapProbe(camera: Camera, viewport: Size): Vec2[] {
  const halfWidth = viewport.width / 2 / Math.max(1e-6, camera.zoom);
  const halfHeight = viewport.height / 2 / Math.max(1e-6, camera.zoom);
  const corners: Vec2[] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  return [
    [camera.x, camera.y],
    ...corners.map(([sx, sy]) => [camera.x + sx! * halfWidth, camera.y + sy! * halfHeight] as Vec2),
  ];
}

function frameAtTime(frame: Frame | undefined, time: number): Frame | undefined {
  if (frame === undefined) {
    return undefined;
  }
  const view = Object.create(frame) as Frame;
  Object.defineProperties(view, {
    time: { value: time, enumerable: true },
    camera: { value: { ...identityCamera }, writable: true, enumerable: true },
    camera3d: { value: { ...identityCamera3D }, writable: true, enumerable: true },
    timeUses: { value: [], enumerable: true },
    labels: { value: [], enumerable: true },
  });
  return view;
}

interface MotionSample {
  video: VideoSpec;
  time: number;
  half: number;
  viewport: Size;
  frame?: Frame;
}

function cameraViewAt(video: VideoSpec, frame: Frame | undefined, time: number): Frame | undefined {
  const functionCamera =
    typeof video.camera === 'function' || typeof (video.camera3d as unknown) === 'function';
  return functionCamera ? frameAtTime(frame, time) : undefined;
}

function mapMotionBetween(before: Camera, after: Camera, viewport: Size): Vec2 | undefined {
  const probes = mapProbe(before, viewport);
  return averageMotion(
    probes.map((point) => worldToScreen(point, before, viewport)),
    probes.map((point) => worldToScreen(point, after, viewport)),
  );
}

function sceneProbe(camera: Camera3D, viewport: Size): Vec3[] {
  const basis = cameraBasis(camera, viewport);
  const halfWidth = (viewport.width / 2) * (basis.distance / basis.focal);
  const halfHeight = (viewport.height / 2) * (basis.distance / basis.focal);
  return [
    basis.target,
    basis.target.map((value, i) => value + basis.right[i]! * halfWidth) as Vec3,
    basis.target.map((value, i) => value - basis.right[i]! * halfWidth) as Vec3,
    basis.target.map((value, i) => value + basis.up[i]! * halfHeight) as Vec3,
    basis.target.map((value, i) => value - basis.up[i]! * halfHeight) as Vec3,
  ];
}

function sceneMotionBetween(before: Camera3D, after: Camera3D, viewport: Size): Vec2 | undefined {
  const probes = sceneProbe(before, viewport);
  const project = (camera: Camera3D) =>
    probes.map((point) => {
      const p = project3D(point, camera, viewport);
      return [p.x, p.y] as Vec2;
    });
  return averageMotion(project(before), project(after));
}

interface ShutterSampleResult {
  motion?: Vec2;
  shutter?: ShutterField;
}

function mapShutterAt(options: MotionSample): ShutterSampleResult {
  const { video, time, half, viewport, frame } = options;
  const taps = shutterTaps();
  const at = (t: number) => cameraAt(video, t, { viewport, frame: cameraViewAt(video, frame, t) });
  const center = at(time);
  if (!center) {
    return {};
  }
  const samples: Camera[] = [];
  for (let i = 0; i < taps.u.length; i++) {
    const camera = at(time + taps.u[i]! * half);
    if (!camera) {
      return {};
    }
    samples.push(camera);
  }
  const motion = mapMotionBetween(samples[0]!, samples[samples.length - 1]!, viewport);
  const shutter = mapShutter(center, samples, taps.weights, viewport);
  const active = shutter && shutterReachPixels(shutter, viewport) >= 0.5 ? shutter : undefined;
  return { motion, shutter: active };
}

function sceneShutterAt(options: MotionSample, depth: DepthField): ShutterSampleResult {
  const { video, time, half, viewport, frame } = options;
  const taps = shutterTaps();
  const at = (t: number) =>
    camera3dAt(video, t, { viewport, frame: cameraViewAt(video, frame, t) });
  const center = at(time);
  if (!center) {
    return {};
  }
  const samples: Camera3D[] = [];
  for (let i = 0; i < taps.u.length; i++) {
    const camera = at(time + taps.u[i]! * half);
    if (!camera) {
      return {};
    }
    samples.push(camera);
  }
  const motion = sceneMotionBetween(samples[0]!, samples[samples.length - 1]!, viewport);
  const shutter = sceneShutter(center, samples, taps.weights, viewport);
  const active =
    shutter && shutterReachPixels(shutter, viewport, depth) >= 0.5 ? shutter : undefined;
  return { motion, shutter: active };
}

function assertFrameForFunctionCamera(
  video: VideoSpec,
  time: number,
  frame: Frame | undefined,
): void {
  if (frame !== undefined) {
    return;
  }
  const functionCamera =
    typeof video.camera === 'function' || typeof (video.camera3d as unknown) === 'function';
  if (functionCamera) {
    throw new Error(
      `filmRequest("${video.name}") needs the rendered frame to sample a function camera at t=${time}s`,
    );
  }
}

interface MapOpticsRequest {
  video: VideoSpec;
  time: number;
  viewport: Size;
  frame?: Frame;
  look: FilmLook;
}

function mapFilmOptics(request: MapOpticsRequest): Pick<FilmFrame, 'depth' | 'targetDepth'> {
  const { video, time, viewport, frame, look } = request;
  if (look.lens === undefined) {
    return {};
  }
  const camera = cameraAt(video, time, { viewport, frame: cameraViewAt(video, frame, time) });
  if (camera === undefined) {
    return {};
  }
  const camera3d = mapCamera3D(camera, viewport, look.lens);
  return {
    depth: photoDepthField(camera3d, viewport),
    targetDepth: cameraFocusDistance(camera3d, viewport),
  };
}

interface SceneFilmRequest {
  video: VideoSpec;
  time: number;
  viewport: Size;
  frame?: Frame;
  look: FilmLook;
  seed: number;
  half: number;
}

function sceneFilmRequest(request: SceneFilmRequest): FilmFrame | undefined {
  const { video, time, viewport, frame, look, seed, half } = request;
  const camera = camera3dAt(video, time, {
    viewport,
    frame: cameraViewAt(video, frame, time),
  });
  if (!camera) {
    return { look, seed, fps: video.fps };
  }
  const depth = photoDepthField(camera, viewport);
  const targetDepth = cameraFocusDistance(camera, viewport);
  const sampleOptions = { video, time, half, viewport, frame };
  const sampled = half > 0 ? sceneShutterAt(sampleOptions, depth) : {};
  return {
    look,
    seed,
    fps: video.fps,
    depth,
    targetDepth,
    motion: sampled.motion,
    shutter: sampled.shutter,
  };
}

export function filmRequest(video: VideoSpec, time: number, frame?: Frame): FilmFrame | undefined {
  const look = video.look;
  if (look === undefined) {
    return undefined;
  }
  assertFrameForFunctionCamera(video, time, frame);
  const viewport = frame?.size ?? { width: video.width, height: video.height };
  const half = Math.max(0, look.shutterAngle) / 360 / video.fps / 2;
  const seed = Math.floor(time * video.fps + 1e-6);
  if (video.camera3d !== undefined) {
    return sceneFilmRequest({ video, time, viewport, frame, look, seed, half });
  }
  const sampleOptions = { video, time, half, viewport, frame };
  const sampled = half > 0 ? mapShutterAt(sampleOptions) : {};
  return {
    look,
    seed,
    fps: video.fps,
    ...mapFilmOptics({ video, time, viewport, frame, look }),
    motion: sampled.motion,
    shutter: sampled.shutter,
  };
}

function manualAttribution(video: VideoSpec): readonly AttributionItem[] {
  if (video.attribution === undefined || video.attribution === false) {
    return [];
  }
  return attributionItems(video.attribution);
}

function drawVideoCredits(frame: Frame, video: VideoSpec): void {
  if (video.attribution === false) {
    return;
  }
  const items = [...frame.credits, ...manualAttribution(video)];
  if (items.length > 0) {
    let rect: ReturnType<typeof drawAttribution>;
    frame.withCleanLayer(() => {
      rect = drawAttribution(frame, items);
    });
    if (rect !== undefined) {
      frame.recordFootprint({ ...rect, role: 'credit' });
    }
  }
}

function finishFrame(frame: Frame, video: VideoSpec): void {
  drawVideoCredits(frame, video);
}

function typeOverlayFor(video: VideoSpec, enabled: boolean): OffscreenSurface | undefined {
  if (!enabled || video.look?.text !== 'clean') {
    return undefined;
  }
  const overlay = textOverlaySurface(video.width, video.height);
  if (overlay) {
    resetTextOverlay(overlay.ctx, video.width, video.height);
  }
  return overlay;
}

export function renderFrame(
  video: VideoSpec,
  ctx: CanvasRenderingContext2D,
  time: number,
  options: RenderFrameOptions = {},
): Frame {
  const overlay = typeOverlayFor(video, options.typeOverlay !== false);
  const frame = createRenderFrame(video, {
    ctx,
    time,
    creditsEnabled: video.attribution !== false,
    record: options.record ?? false,
    textOverlay: overlay,
    wrapCtx: options.wrapContext,
  });
  frame.clear();
  const render = compileLayer(video.render as Layer, video.markers ?? {}, video.name) as SceneLayer;
  const draw = typeof render === 'function' ? render : sequence(render);
  try {
    draw(frame);
    finishFrame(frame, video);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to render "${video.name}" at t=${time.toFixed(3)}s: ${message}`, {
      cause: error,
    });
  }
  return frame;
}

function attributionSafe(video: VideoSpec): Partial<SafeInsets> | undefined {
  if (video.attribution === false) {
    return undefined;
  }
  return { bottom: ATTRIBUTION_STRIP };
}

function attributionItems(
  attribution: Exclude<VideoSpec['attribution'], false | undefined>,
): readonly AttributionItem[] {
  return Array.isArray(attribution) ? attribution : [attribution as AttributionItem];
}

export function frameToTime(frameIndex: number, fps: number): number {
  return frameIndex / fps;
}

export function timeToFrame(time: number, fps: number): number {
  return Math.round(time * fps);
}

export function totalFrames(video: VideoSpec): number {
  return Math.round(video.duration * video.fps);
}

export function at(video: VideoSpec, name: string): number {
  return resolveMarkerTime(name, video.markers ?? {}, video.name);
}
