/** @layout VideoSpec, video() factory, and renderFrame entry point */

import { ATTRIBUTION_STRIP, type AttributionItem, drawAttribution } from '../draw/attribution.ts';
import type { ThemeOverrides } from '../draw/theme.ts';
import {
  type Camera,
  cameraKeyframes,
  type CameraTimedKey,
  resolveCameraTimedKeys,
} from './camera.ts';
import { camera3DKeyframes, type Camera3DTimedKey, resolveCamera3DTimedKeys } from './camera3d.ts';
import { Frame, type SafeInsets } from './frame.ts';
import { type SceneLayer, sequence } from './scene.ts';
import { type MarkerSource, resolveMarkerTime } from './timeline.ts';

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
  /** Duration in seconds. */
  duration: number;
  /** Partial theme overrides merged over `defaultTheme`. */
  theme?: ThemeOverrides;
  /** Audio file path relative to the video project directory (optional). */
  audio?: string;
  /** Marker source (plain map or `timeline()` result) for syncing animations to narration. */
  markers?: M;
  /**
   * Credit entries or loaded data objects drawn once on every frame (see `frame.attribution()`);
   * items are rendered on top of `render` layers and deduplicated. Pass `[data, options]` for
   * custom placement.
   */
  attribution?: AttributionItem | readonly AttributionItem[];
  /**
   * Camera track interpolated at `frame.time`, or a `(frame) => Camera` function
   * evaluated per frame for follow-cameras; exposed as `frame.camera`. Key `at`
   * values accept seconds or timeline marker names resolved against `video.markers`.
   */
  camera?: CameraTimedKey[] | ((frame: Frame) => Camera);
  /** 3D camera track interpolated at `frame.time` and exposed as `frame.camera3d`. */
  camera3d?: Camera3DTimedKey[];
  /** Draw function, or a list of layers / `scene()` windows composed in order. */
  render: SceneLayer;
}

/** Options for `video()`; `width`, `height`, `fps` and `name` have sensible defaults. */
export type VideoOptions<M extends MarkerSource = MarkerSource> = Omit<
  VideoSpec<M>,
  'name' | 'width' | 'height' | 'fps'
> & {
  name?: string;
  width?: number;
  height?: number;
  fps?: number;
};

type ResolvedMarkers<M extends MarkerSource | undefined> = M extends MarkerSource
  ? M
  : MarkerSource;

/**
 * Compact `VideoSpec` factory: 1920×1080 @ 60fps by default.
 *
 * @param options Video options; `name`, `width`, `height`, and `fps` are optional.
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
export function video<const M extends MarkerSource | undefined = undefined>(
  options: VideoOptions<ResolvedMarkers<M>> & { markers?: M },
): VideoSpec<ResolvedMarkers<M>> {
  if (!Number.isFinite(options.duration) || options.duration <= 0) {
    throw new Error(
      `video() duration must be a positive number of seconds, got ${String(options.duration)}`,
    );
  }
  return { name: 'video', width: 1920, height: 1080, fps: 60, ...options } as VideoSpec<
    ResolvedMarkers<M>
  >;
}

function videoCamera(video: VideoSpec, time: number): Camera | undefined {
  if (!Array.isArray(video.camera)) {
    return undefined;
  }
  return cameraKeyframes(
    time,
    resolveCameraTimedKeys(video.camera, video.markers, video.name),
    undefined,
    { width: video.width, height: video.height },
  );
}

/** Render one frame of `video` at `time` into a Canvas2D context. */
export function renderFrame(video: VideoSpec, ctx: CanvasRenderingContext2D, time: number): void {
  const frame = new Frame(ctx, {
    width: video.width,
    height: video.height,
    time,
    theme: video.theme,
    markers: video.markers,
    safe: attributionSafe(video),
    camera: videoCamera(video, time),
    camera3d: video.camera3d
      ? camera3DKeyframes(
          time,
          resolveCamera3DTimedKeys(video.camera3d, video.markers),
          undefined,
          { width: video.width, height: video.height },
        )
      : undefined,
  });
  if (typeof video.camera === 'function') {
    frame.camera = video.camera(frame);
  }
  frame.clear();
  const draw = typeof video.render === 'function' ? video.render : sequence(video.render);
  try {
    draw(frame);
    if (video.attribution !== undefined) {
      drawAttribution(frame, attributionItems(video.attribution));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to render "${video.name}" at t=${time.toFixed(3)}s: ${message}`, {
      cause: error,
    });
  }
}

function attributionSafe(video: VideoSpec): Partial<SafeInsets> | undefined {
  if (video.attribution === undefined) {
    return undefined;
  }
  return { bottom: ATTRIBUTION_STRIP };
}

function attributionItems(
  attribution: AttributionItem | readonly AttributionItem[],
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
