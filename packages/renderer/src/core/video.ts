/** @layout VideoSpec, video() factory, and renderFrame entry point */

import { ATTRIBUTION_STRIP, type AttributionItem, drawAttribution } from '../draw/attribution.ts';
import type { ThemeOverrides } from '../draw/theme.ts';
import {
  type Camera,
  type CameraKey,
  cameraKeyframes,
  type CameraTimedKey,
  resolveCameraTimedKeys,
} from './camera.ts';
import {
  type Camera3DKey,
  camera3DKeyframes,
  type Camera3DTimedKey,
  resolveCamera3DTimedKeys,
} from './camera3d.ts';
import { Frame, type SafeInsets } from './frame.ts';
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

function resolveVideoDuration(
  options: VideoOptions,
  markers: MarkerSource | undefined,
  videoName: string,
): number {
  if (options.duration !== undefined) {
    return resolveDuration(options.duration, markers, videoName);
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
 * import { video } from '@video/renderer';
 *
 * export default video({
 *   duration: 12,
 *   markers: { title: 0, highlight: 3.5 },
 *   render: [
 *     (f) => f.clear(),
 *     ['title', (f) => f.text('Hello from video', 960, 540, 64)],
 *   ],
 * });
 * ```
 */
interface VideoResolution<M extends MarkerSource> {
  options: VideoOptions<M>;
  name: string;
  duration: number;
  camera: VideoSpec['camera'];
  camera3d: Camera3DKey[] | undefined;
}

function buildVideoSpec<M extends MarkerSource>(resolved: VideoResolution<M>): VideoSpec<M> {
  const { options, name, duration, camera, camera3d } = resolved;
  const spec = {
    ...options,
    name,
    width: options.width ?? 1920,
    height: options.height ?? 1080,
    fps: options.fps ?? 60,
    duration,
  } as VideoSpec<M>;
  if (camera !== undefined) {
    spec.camera = camera;
  }
  if (camera3d !== undefined) {
    spec.camera3d = camera3d;
  }
  return spec;
}

export function video<const M extends MarkerSource | undefined = undefined>(
  options: VideoOptions<ResolvedMarkers<M>> & { markers?: M },
): VideoSpec<ResolvedMarkers<M>> {
  validateDimensions(options);
  const name = options.name ?? 'video';
  const markers = options.markers as MarkerSource | undefined;
  validateMarkers(markers, name);
  const duration = resolveVideoDuration(options, markers, name);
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
  const markerSource = markers ?? {};
  validateSceneTimes(options.render, markerSource, name);
  validateTimedLayers({
    render: options.render,
    camera,
    markers: markerSource,
    duration,
    videoName: name,
  });
  return buildVideoSpec({ options, name, duration, camera, camera3d });
}

function videoCameraKeys(video: VideoSpec): CameraKey[] | undefined {
  if (!Array.isArray(video.camera)) {
    return undefined;
  }
  const keys = video.camera as readonly CameraTimedKey[];
  return hasTimedKeys(keys)
    ? resolveCameraTimedKeys(keys, video.markers, video.name)
    : (video.camera as CameraKey[]);
}

function videoCamera3dKeys(video: VideoSpec): Camera3DKey[] | undefined {
  if (video.camera3d === undefined) {
    return undefined;
  }
  const keys = video.camera3d as readonly Camera3DTimedKey[];
  return hasTimedKeys(keys)
    ? resolveCamera3DTimedKeys(keys, video.markers, video.name)
    : video.camera3d;
}

function videoCamera(video: VideoSpec, time: number): Camera | undefined {
  const keys = videoCameraKeys(video);
  if (keys === undefined) {
    return undefined;
  }
  return cameraKeyframes(time, keys, undefined, { width: video.width, height: video.height });
}

function createRenderFrame(
  video: VideoSpec,
  ctx: CanvasRenderingContext2D,
  time: number,
  creditsEnabled: boolean,
): Frame {
  const keys3d = videoCamera3dKeys(video);
  const frame = new Frame(ctx, {
    width: video.width,
    height: video.height,
    time,
    theme: video.theme,
    markers: video.markers,
    safe: attributionSafe(video),
    collectCredits: creditsEnabled,
    camera: videoCamera(video, time),
    camera3d:
      keys3d === undefined
        ? undefined
        : camera3DKeyframes(time, keys3d, undefined, { width: video.width, height: video.height }),
  });
  if (typeof video.camera === 'function') {
    frame.camera = video.camera(frame);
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

/** Render one frame of `video` at `time` into a Canvas2D context. */
export function renderFrame(video: VideoSpec, ctx: CanvasRenderingContext2D, time: number): void {
  const frame = createRenderFrame(video, ctx, time, video.attribution !== false);
  frame.clear();
  const draw = typeof video.render === 'function' ? video.render : sequence(video.render);
  try {
    draw(frame);
    drawVideoCredits(frame, video);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to render "${video.name}" at t=${time.toFixed(3)}s: ${message}`, {
      cause: error,
    });
  }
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
