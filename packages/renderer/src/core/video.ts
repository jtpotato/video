/** @layout VideoSpec, video() factory, and renderFrame entry point */

import { ATTRIBUTION_STRIP, type AttributionItem, drawAttribution } from '../draw/attribution.ts';
import type { ThemeOverrides } from '../draw/theme.ts';
import {
  type Camera,
  type CameraKey,
  cameraKeyframes,
  type CameraTimedKey,
  resolveCameraTimedKeys,
  type Size,
} from './camera.ts';
import {
  type Camera3D,
  type Camera3DKey,
  camera3DKeyframes,
  type Camera3DTimedKey,
  resolveCamera3DTimedKeys,
} from './camera3d.ts';
import { Frame, type SafeInsets } from './frame.ts';
import { compileLayer, type Layer } from './layer.ts';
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
} from './timeline.ts';

/** Options for `renderFrame()`. */
export interface RenderFrameOptions {
  /** Record time-ref uses and map labels for diagnostics (default false); credits are always collected. */
  record?: boolean;
}

/** Options for `cameraAt()` / `camera3dAt()`. */
export interface CameraAtOptions {
  /** Viewport for key arrays / `JourneyCamera.at` (default `{ width: video.width, height: video.height }`). */
  viewport?: Size;
  /** Frame used to evaluate an arbitrary `(frame) => Camera` function; required for such functions. */
  frame?: Frame;
  /** Markers for marker-aware keys/functions (default `video.markers`). */
  markers?: MarkerSource;
}

/** A video is a pure function from time (seconds) to pixels. */
export interface VideoSpec<M extends MarkerSource = MarkerSource> {
  /** Video name used for output filenames and error messages (default `'video'`). */
  name: string;
  /** Canvas width in pixels (default 1920). */
  width: number;
  /** Canvas height in pixels (default 1080). */
  height: number;
  /** Frames per second (default 60). */
  fps: number;
  /** Resolved duration in seconds. */
  duration: number;
  /** Partial theme overrides merged over `defaultTheme`. */
  theme?: ThemeOverrides;
  /** Audio file path relative to the video project directory (optional). */
  audio?: string;
  /** Marker source (plain map or `timeline()` result) for syncing animations to narration. */
  markers?: M;
  /**
   * Extra credit entries, lists, or loaded data objects drawn once after `render` layers,
   * merged with credits collected automatically from drawn data. Pass `false` to disable
   * credits entirely (no auto collection, no manual credits, safe bottom stays 40). A
   * trailing `AttributionOptions` object applies to auto-collected credits too, e.g.
   * `attribution: { position: 'top-left' }`.
   */
  attribution?: AttributionItem | readonly AttributionItem[] | false;
  /**
   * Numeric camera track interpolated at `frame.time`, or a `(frame) => Camera` function
   * evaluated per frame for follow-cameras; exposed as `frame.camera`. Marker-name and
   * relative keys are resolved to numeric keys by `video()`.
   */
  camera?: CameraKey[] | ((frame: Frame) => Camera);
  /** Numeric 3D camera track interpolated at `frame.time` and exposed as `frame.camera3d`. */
  camera3d?: Camera3DKey[];
  /** Draw function, or a list of layers / `scene()` windows composed in order. */
  render: SceneLayer;
}

/** Options for `video()`; `width`, `height`, `fps` and `name` have sensible defaults. */
export type VideoOptions<M extends MarkerSource = MarkerSource> = Omit<
  VideoSpec<M>,
  'name' | 'width' | 'height' | 'fps' | 'duration' | 'markers' | 'camera' | 'camera3d'
> & {
  /** Video name used for output filenames and error messages (default `'video'`). */
  name?: string;
  /** Canvas width in pixels (default 1920). */
  width?: number;
  /** Canvas height in pixels (default 1080). */
  height?: number;
  /** Frames per second (default 60). */
  fps?: number;
  /**
   * Duration in seconds, a marker name, `[markerName, tailSeconds]`, or `timeline.end(tail)`.
   * Default: `markers.end()` for a `timeline()` result, else the latest marker time.
   */
  duration?: DurationRef<MarkerName<M>>;
  /** Marker source (plain map or `timeline()` result) for syncing animations to narration. */
  markers?: M;
  /** Timed camera keys; marker names are checked against `markers` keys at compile time. */
  camera?: CameraTimedKey<MarkerName<M>>[] | ((frame: Frame) => Camera);
  /** Timed 3D camera keys; marker names are checked against `markers` keys. */
  camera3d?: Camera3DTimedKey<MarkerName<M>>[];
  /** Extra seconds appended after the derived end when `duration` is omitted (default 0.5). */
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
}

function buildVideoSpec<M extends MarkerSource>(resolved: VideoResolution<M>): VideoSpec<M> {
  const { options, name, duration, render, camera, camera3d } = resolved;
  const spec = {
    ...options,
    name,
    width: options.width ?? 1920,
    height: options.height ?? 1080,
    fps: options.fps ?? 60,
    duration,
    render,
  } as VideoSpec<M>;
  if (camera !== undefined) {
    spec.camera = camera;
  }
  if (camera3d !== undefined) {
    spec.camera3d = camera3d;
  }
  return spec;
}

/**
 * Compact `VideoSpec` factory: 1920×1080 @ 60fps by default.
 *
 * Validates markers, resolves the duration (explicit ref, `timeline.end()`, or the
 * latest marker), normalises camera keys to numeric times, and checks scene windows
 * and timed layers (journeys) against the video duration at construction.
 *
 * @param options Video options; `name`, `width`, `height`, `fps`, and `duration` are optional when markers are given.
 *
 * @example
 * ```ts
 * import { timeline, video } from '@video/renderer';
 *
 * const cues = timeline({ title: 0, highlight: 3.5 });
 *
 * export default video({
 *   duration: cues.end(1.5),
 *   markers: cues,
 *   render: [
 *     (f) => f.clear(),
 *     ['title', (f) => f.text('Hello from video', 960, 540, 64)],
 *   ],
 * });
 * ```
 */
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
  const camera = normalizeCamera(
    options.camera as CameraTimedKey[] | ((frame: Frame) => Camera) | undefined,
    markers,
    name,
  );
  const camera3d = normalizeCamera3d(
    options.camera3d as Camera3DTimedKey[] | undefined,
    markers,
    name,
  );
  validateTimedLayers({
    render,
    camera,
    markers: markerSource,
    duration,
    videoName: name,
  });
  return buildVideoSpec({ options, name, duration, render, camera, camera3d });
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

/**
 * Resolve the 2D camera at `time`: key array via `cameraKeyframes()`, `JourneyCamera.at()`,
 * or an arbitrary `(frame) => Camera` function evaluated with `options.frame` (required for
 * such functions; returns undefined without one). Returns undefined when the video has no camera.
 *
 * @param video Video spec to resolve the camera for.
 * @param time Time in seconds.
 * @param options Viewport override, frame for camera functions, and markers override.
 */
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

/**
 * Resolve the 3D camera at `time`: key array via `camera3DKeyframes()`, a camera with `.at()`,
 * or a function evaluated with `options.frame` (required for functions). Returns undefined when
 * the video has no 3D camera.
 *
 * @param video Video spec to resolve the 3D camera for.
 * @param time Time in seconds.
 * @param options Viewport override, frame for camera functions, and markers override.
 */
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
}

function createRenderFrame(video: VideoSpec, context: RenderFrameContext): Frame {
  const { ctx, time, creditsEnabled, record } = context;
  const frame = new Frame(ctx, {
    width: video.width,
    height: video.height,
    time,
    theme: video.theme,
    markers: video.markers,
    safe: attributionSafe(video),
    collectCredits: creditsEnabled,
    record,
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
    drawAttribution(frame, items);
  }
}

/**
 * Render one frame of `video` at `time` into a Canvas2D context and return the `Frame`.
 * Credits are always collected and drawn after render layers; pass `options.record` to
 * record time-ref uses and map labels on the returned frame for diagnostics.
 *
 * @param video Video spec to render.
 * @param ctx Target Canvas2D context.
 * @param time Time in seconds.
 * @param options Recording options (default no recording).
 */
export function renderFrame(
  video: VideoSpec,
  ctx: CanvasRenderingContext2D,
  time: number,
  options: RenderFrameOptions = {},
): Frame {
  const frame = createRenderFrame(video, {
    ctx,
    time,
    creditsEnabled: video.attribution !== false,
    record: options.record ?? false,
  });
  frame.clear();
  const render = compileLayer(video.render as Layer, video.markers ?? {}, video.name) as SceneLayer;
  const draw = typeof render === 'function' ? render : sequence(render);
  try {
    draw(frame);
    drawVideoCredits(frame, video);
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

/** Convert a frame index to seconds at `fps`. */
export function frameToTime(frameIndex: number, fps: number): number {
  return frameIndex / fps;
}

/** Convert seconds to the nearest frame index at `fps`. */
export function timeToFrame(time: number, fps: number): number {
  return Math.round(time * fps);
}

/** Total number of frames in `video` (`round(duration * fps)`). */
export function totalFrames(video: VideoSpec): number {
  return Math.round(video.duration * video.fps);
}

/**
 * Look up a named timeline marker (throws a clear error if missing).
 *
 * @param video Video whose `markers` are searched.
 * @param name Marker name.
 */
export function at(video: VideoSpec, name: string): number {
  return resolveMarkerTime(name, video.markers ?? {}, video.name);
}
