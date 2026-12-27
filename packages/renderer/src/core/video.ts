/** @layout VideoSpec, video() factory, and renderFrame entry point */

import type { ThemeOverrides } from '../draw/theme.ts';
import { type CameraKey, cameraKeyframes } from './camera.ts';
import { Frame } from './frame.ts';
import { type SceneLayer, sequence } from './scene.ts';

/** A video is a pure function from time (seconds) to pixels. */
export interface VideoSpec {
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  theme?: ThemeOverrides;
  /** Audio file path relative to the video project directory (optional). */
  audio?: string;
  /** Named timestamps in seconds for syncing animations to narration. */
  markers?: Record<string, number>;
  /** Camera track interpolated at `frame.time` and exposed as `frame.camera`. */
  camera?: CameraKey[];
  /** Draw function, or a list of layers / `scene()` windows composed in order. */
  render: SceneLayer;
}

/** Options for `video()`; `width`, `height`, `fps` and `name` have sensible defaults. */
export type VideoOptions = Omit<VideoSpec, 'name' | 'width' | 'height' | 'fps'> & {
  name?: string;
  width?: number;
  height?: number;
  fps?: number;
};

/** Compact `VideoSpec` factory: 1920×1080 @ 60fps by default. */
export function video(options: VideoOptions): VideoSpec {
  return { name: 'video', width: 1920, height: 1080, fps: 60, ...options };
}

export function renderFrame(video: VideoSpec, ctx: CanvasRenderingContext2D, time: number): void {
  const frame = new Frame(ctx, {
    width: video.width,
    height: video.height,
    time,
    theme: video.theme,
    markers: video.markers,
    camera: video.camera
      ? cameraKeyframes(time, video.camera, undefined, { width: video.width, height: video.height })
      : undefined,
  });
  frame.clear();
  const draw = typeof video.render === 'function' ? video.render : sequence(video.render);
  try {
    draw(frame);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to render "${video.name}" at t=${time.toFixed(3)}s: ${message}`, {
      cause: error,
    });
  }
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

/** Look up a named timeline marker (throws a clear error if missing). */
export function at(video: VideoSpec, name: string): number {
  const value = video.markers?.[name];
  if (value === undefined) {
    throw new Error(`Timeline marker "${name}" is not defined in ${video.name}`);
  }
  return value;
}
