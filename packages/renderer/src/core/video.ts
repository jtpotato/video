import { Frame } from './frame.ts';
import type { Theme } from '../draw/theme.ts';

/** A video is a pure function from time (seconds) to pixels. */
export interface VideoSpec {
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  theme?: Partial<Theme>;
  /** Audio file path relative to the video project directory (optional). */
  audio?: string;
  /** Named timestamps in seconds for syncing animations to narration. */
  markers?: Record<string, number>;
  render: (frame: Frame) => void;
}

export function renderFrame(
  video: VideoSpec,
  ctx: CanvasRenderingContext2D,
  time: number,
): void {
  const frame = new Frame(ctx, {
    width: video.width,
    height: video.height,
    time,
    theme: video.theme,
  });
  frame.clear();
  video.render(frame);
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
