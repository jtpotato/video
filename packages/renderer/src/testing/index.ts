/** @layout Browser-safe scene testing helpers: mock Canvas2D context, frame captures, camera queries */

import type { Camera, Size, Vec2 } from '../core/camera.ts';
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
import { cameraAt, renderFrame, type VideoSpec } from '../core/video.ts';
import { ATTRIBUTION_STRIP } from '../draw/attribution.ts';

export { describeScene, isSceneDefinition, resolveScene };

export interface RecordedCall {
  name: string;
  args: unknown[];
}

export interface MockContext {
  ctx: CanvasRenderingContext2D;
  calls: RecordedCall[];
  props: Record<string, unknown>;
  writes: { name: string; value: unknown }[];
}

export interface MockContextOptions {
  measureText?: (text: string) => number;
}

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

export interface CaptureOptions extends MockContextOptions {
  record?: boolean;
}

export interface FrameCapture {
  calls: RecordedCall[];
  writes: { name: string; value: unknown }[];
  frame: Frame;
  texts: string[];
  text: string;
}

export function drawnTexts(calls: readonly RecordedCall[]): string[] {
  return calls
    .filter((call) => call.name === 'fillText' || call.name === 'strokeText')
    .map((call) => String(call.args[0]));
}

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

function viewportOf(video: VideoSpec): Size {
  return { width: video.width, height: video.height };
}

function createFrame(video: VideoSpec, time: number, ctx: CanvasRenderingContext2D): Frame {
  return new Frame(ctx, {
    width: video.width,
    height: video.height,
    time,
    theme: video.theme,
    markers: video.markers,
    safe: video.attribution === false ? undefined : { bottom: ATTRIBUTION_STRIP },
    collectCredits: video.attribution !== false,
  });
}

export function frameAt(video: VideoSpec, time: number, ctx?: CanvasRenderingContext2D): Frame {
  const frame = createFrame(video, time, ctx ?? createMockContext().ctx);
  const camera = cameraAt(video, time, { viewport: frame.size, frame });
  if (camera !== undefined) {
    frame.camera = camera;
  }
  return frame;
}

export function sceneCameraAt(video: VideoSpec, time: number, viewport?: Size): Camera | undefined {
  const size = viewport ?? viewportOf(video);
  if (typeof video.camera === 'function') {
    const frame = createFrame(video, time, createMockContext().ctx);
    return cameraAt(video, time, { viewport: size, frame });
  }
  return cameraAt(video, time, { viewport: size });
}

export function captureFrame(
  video: VideoSpec,
  time: number,
  options?: CaptureOptions,
): FrameCapture {
  const mock = createMockContext(options);
  const frame = renderFrame(video, mock.ctx, time, {
    record: options?.record,
    typeOverlay: false,
  });
  const texts = drawnTexts(mock.calls);
  return {
    calls: mock.calls,
    writes: mock.writes,
    frame,
    texts,
    text: texts.join(' '),
  };
}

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
