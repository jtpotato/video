/** @layout Browser-safe scene testing helpers: mock Canvas2D context, frame captures, camera queries */

import {
  type Camera,
  cameraKeyframes,
  resolveCameraTimedKeys,
  type Size,
  type Vec2,
} from '../core/camera.ts';
import { Frame } from '../core/frame.ts';
import {
  describeScene,
  isSceneDefinition,
  resolveScene,
  type ResolveSceneOptions,
  type SceneDefinition,
  type SceneModule,
  type SceneValue,
} from '../core/scene-definition.ts';
import type { MarkerSource } from '../core/timeline.ts';
import { renderFrame, type VideoSpec } from '../core/video.ts';
import { ATTRIBUTION_STRIP } from '../draw/attribution.ts';

export { describeScene, isSceneDefinition, resolveScene };

/** One recorded Canvas2D call. */
export interface RecordedCall {
  /** Canvas2D method name. */
  name: string;
  /** Arguments passed to the method. */
  args: unknown[];
}

/** Minimal Canvas2D stand-in that records calls without loading a native backend. */
export interface MockContext {
  /** Proxy typed as a Canvas2D context that records calls and property writes. */
  ctx: CanvasRenderingContext2D;
  /** Recorded method calls in draw order. */
  calls: RecordedCall[];
  /** Last written values of Canvas2D properties. */
  props: Record<string, unknown>;
  /** Recorded property writes in draw order. */
  writes: { name: string; value: unknown }[];
}

/** Options for `createMockContext()`. */
export interface MockContextOptions {
  /** Text width estimator used by `measureText` (default: 10px per character). */
  measureText?: (text: string) => number;
}

/** Create a recording Canvas2D mock (the library equivalent of tests/helpers/mock-ctx.ts). */
export function createMockContext(options?: MockContextOptions): MockContext {
  const calls: RecordedCall[] = [];
  const props: Record<string, unknown> = {};
  const writes: { name: string; value: unknown }[] = [];
  const measureText = options?.measureText ?? ((text: string) => text.length * 10);
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get(_target, name: string | symbol) {
      if (typeof name !== 'string') {
        return undefined;
      }
      if (name === 'measureText') {
        return (text: string) => ({ width: measureText(text) });
      }
      if (name in props) {
        return props[name];
      }
      if (name === 'globalAlpha') {
        return 1;
      }
      return (...args: unknown[]) => {
        calls.push({ name, args });
      };
    },
    set(_target, name: string | symbol, value: unknown) {
      if (typeof name === 'string') {
        props[name] = value;
        writes.push({ name, value });
      }
      return true;
    },
  });
  return { ctx, calls, props, writes };
}

/** Options for `captureFrame()`. */
export interface CaptureOptions extends MockContextOptions {
  /** Enable Frame recording (time refs, labels, credits, camera) while drawing. */
  record?: boolean;
}

/** Result of drawing one frame into a mock context. */
export interface FrameCapture {
  /** Recorded Canvas2D calls in draw order. */
  calls: RecordedCall[];
  /** Recorded Canvas2D property writes (`strokeStyle`, `fillStyle`, …). */
  writes: { name: string; value: unknown }[];
  /** The Frame used for drawing (projection queries, `frame.camera`, `frame.timeUses`). */
  frame: Frame;
  /** Individual strings drawn via fillText/strokeText. */
  texts: string[];
  /** All drawn strings joined in draw order. */
  text: string;
}

/** Text strings drawn in a capture (`fillText`/`strokeText`). */
export function drawnTexts(calls: readonly RecordedCall[]): string[] {
  return calls
    .filter((call) => call.name === 'fillText' || call.name === 'strokeText')
    .map((call) => String(call.args[0]));
}

/** Last pin/traveller tip anchor found in recorded calls (throws a descriptive error when absent). */
export function pinTip(calls: readonly RecordedCall[]): Vec2 {
  let bezier = -1;
  for (let index = calls.length - 1; index >= 0; index--) {
    if (calls[index]!.name === 'bezierCurveTo') {
      bezier = index;
      break;
    }
  }
  if (bezier < 0) {
    throw new Error('Pin tip not found: no pin curve was drawn in the recorded calls');
  }
  for (let index = bezier - 1; index >= 0; index--) {
    const call = calls[index]!;
    if (call.name === 'moveTo') {
      return call.args as Vec2;
    }
  }
  throw new Error('Pin tip not found: no moveTo call precedes the pin curve');
}

interface CameraWithAt {
  at(time: number, viewport?: Size, markers?: MarkerSource): Camera;
}

function viewportOf(video: VideoSpec): Size {
  return { width: video.width, height: video.height };
}

function hasCameraAt(camera: unknown): camera is CameraWithAt {
  return typeof camera === 'function' && typeof (camera as { at?: unknown }).at === 'function';
}

function resolveCamera(
  video: VideoSpec,
  time: number,
  viewport: Size,
  frame?: Frame,
): Camera | undefined {
  if (Array.isArray(video.camera)) {
    const keys = resolveCameraTimedKeys(video.camera, video.markers ?? {}, video.name);
    return cameraKeyframes(time, keys, undefined, viewport);
  }
  if (hasCameraAt(video.camera)) {
    return video.camera.at(time, viewport, video.markers);
  }
  if (typeof video.camera === 'function' && frame !== undefined) {
    return video.camera(frame);
  }
  return undefined;
}

function createFrame(video: VideoSpec, time: number, ctx: CanvasRenderingContext2D): Frame {
  return new Frame(ctx, {
    width: video.width,
    height: video.height,
    time,
    theme: video.theme,
    markers: video.markers,
    ...(video.attribution === undefined ? {} : { safe: { bottom: ATTRIBUTION_STRIP } }),
  });
}

/** Build a Frame at `time` with the video's resolved camera (for `frame.screen(lonLat)` queries). */
export function frameAt(video: VideoSpec, time: number, ctx?: CanvasRenderingContext2D): Frame {
  const frame = createFrame(video, time, ctx ?? createMockContext().ctx);
  const camera = resolveCamera(video, time, frame.size, frame);
  if (camera !== undefined) {
    frame.camera = camera;
  }
  return frame;
}

/**
 * Resolve the 2D camera at `time` (key array, JourneyCamera.at, or camera function evaluated on a
 * mock-context Frame). Uses `createMockContext` when a Frame is needed.
 */
export function sceneCameraAt(video: VideoSpec, time: number, viewport?: Size): Camera | undefined {
  const size = viewport ?? viewportOf(video);
  if (Array.isArray(video.camera)) {
    const keys = resolveCameraTimedKeys(video.camera, video.markers ?? {}, video.name);
    return cameraKeyframes(time, keys, undefined, size);
  }
  if (hasCameraAt(video.camera)) {
    return video.camera.at(time, size, video.markers);
  }
  if (typeof video.camera === 'function') {
    const frame = createFrame(video, time, createMockContext().ctx);
    return video.camera(frame);
  }
  return undefined;
}

/** Render a resolved video at `time` through a mock context (no native canvas). */
export function captureFrame(
  video: VideoSpec,
  time: number,
  options?: CaptureOptions,
): FrameCapture {
  const mock = createMockContext(options);
  renderFrame(video, mock.ctx, time);
  const frame = frameAt(video, time, mock.ctx);
  const texts = drawnTexts(mock.calls);
  return {
    calls: mock.calls,
    writes: mock.writes,
    frame,
    texts,
    text: texts.join(' '),
  };
}

/** Resolve a scene (definition, module, or VideoSpec) and capture one frame; accepts data overrides. */
export async function captureScene<D extends Record<string, unknown>>(
  scene: SceneDefinition<D> | SceneValue | SceneModule,
  time: number,
  options?: ResolveSceneOptions<D> & CaptureOptions,
): Promise<FrameCapture> {
  const video = await resolveScene(scene as SceneDefinition<D>, {
    data: options?.data,
    context: options?.context,
  });
  return captureFrame(video, time, options);
}
