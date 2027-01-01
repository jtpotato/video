/** @layout Edge-aware fade windows and fading stop labels shared by map templates */

import type { Easing } from '../../core/animation.ts';
import { type Camera, worldToScreen } from '../../core/camera.ts';
import type { CameraKey, Size } from '../../core/camera.ts';
import type { Frame } from '../../core/frame.ts';
import { photograph, photoMapCamera } from '../../core/photo.ts';
import type { MarkerSource, TimeRef } from '../../core/timeline.ts';
import { cameraAt } from '../../core/video.ts';
import type { VideoSpec } from '../../core/video.ts';
import { resolveColour } from '../../design/tokens.ts';
import type { DesignSystem } from '../../design/types.ts';
import type { AttributionItem, AttributionOptions } from '../../draw/attribution.ts';
import { type LonLat, lonLatToWorld } from '../../map/projection.ts';
import {
  drawStopLabel,
  drawStopSymbol,
  type JourneyStop,
  type StopDrawContext,
} from '../../map/stop.ts';
import type { SlotName } from '../slots.ts';
import type { HudSlot } from './route.ts';

export interface LabelWindow {
  inAt: number;
  inDuration: number;
  outAt: number;
  outDuration: number;
}

export interface FadedLabel {
  stop: JourneyStop;
  at: LonLat;
  window: LabelWindow;
}

export interface FadedStation {
  stop: JourneyStop;
  at: LonLat;
  window: LabelWindow;
}

const EXIT_MARGIN = 18;
const EDGE_MARGIN = 150;
const SAMPLE_STEP = 1 / 60;

function ramp(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

export function windowAlpha(time: number, window: LabelWindow): number {
  const inAlpha =
    window.inDuration > 0
      ? ramp((time - window.inAt) / window.inDuration)
      : time >= window.inAt
        ? 1
        : 0;
  const outAlpha =
    window.outDuration > 0 && Number.isFinite(window.outAt)
      ? ramp((window.outAt + window.outDuration - time) / window.outDuration)
      : 1;
  return Math.min(inAlpha, outAlpha);
}

export function fadeWindow(
  inAt: number,
  inDuration: number,
  exit: number,
  fadeOut: number,
): LabelWindow {
  return { inAt, inDuration, outAt: exit - fadeOut - 0.05, outDuration: fadeOut };
}

function insideViewport(x: number, y: number, size: Size): boolean {
  return (
    x >= EXIT_MARGIN &&
    x <= size.width - EXIT_MARGIN &&
    y >= EXIT_MARGIN &&
    y <= size.height - EXIT_MARGIN
  );
}

export function exitTime(
  cameraAtTime: (time: number) => Camera,
  at: LonLat,
  duration: number,
  size: Size,
): number {
  const world = lonLatToWorld(at);
  let lastInside = -1;
  let lastIndex = 0;
  for (let index = 0; ; index++) {
    const time = index * SAMPLE_STEP;
    if (time > duration + SAMPLE_STEP) {
      break;
    }
    const [x, y] = worldToScreen(world, cameraAtTime(Math.min(time, duration)), size);
    if (insideViewport(x, y, size)) {
      lastInside = index;
    }
    lastIndex = index;
  }
  if (lastInside < 0) {
    return 0;
  }
  return lastInside >= lastIndex ? Infinity : (lastInside + 1) * SAMPLE_STEP;
}

export function edgeAlpha(frame: Frame, camera: Camera, at: LonLat): number {
  const [x, y] = frame.screen(at, camera);
  const distance = Math.min(x, y, frame.width - x, frame.height - y);
  if (distance <= 0) {
    return 0;
  }
  return ramp(distance / EDGE_MARGIN);
}

export function keyedCameraAt(
  keys: readonly [TimeRef, Camera, Easing?][],
  markers: MarkerSource,
  duration: number,
  size: Size,
): (time: number) => Camera {
  const spec = {
    camera: keys as unknown as CameraKey[],
    markers,
    duration,
    width: size.width,
    height: size.height,
    fps: 60,
  } as unknown as VideoSpec;
  return (time) => cameraAt(spec, time, { viewport: size })!;
}

export function withoutLabel<T extends JourneyStop>(stop: T): T {
  return { ...stop, label: undefined };
}

export function creditOptionsFor(design: DesignSystem, alpha = 1): AttributionOptions {
  return {
    position: 'bottom-right',
    fontSize: design.type.role.credit.fontSize ?? 24,
    color: resolveColour(design, 'credit'),
    alpha,
  };
}

export function creditAttribution(
  design: DesignSystem,
  slots: Partial<Record<SlotName, HudSlot>>,
  alpha = 1,
): AttributionItem | readonly AttributionItem[] {
  const options = creditOptionsFor(design, alpha);
  const credit = slots.credit;
  if (credit?.kind === 'credit' && credit.text !== undefined) {
    const entry =
      credit.licence === undefined
        ? { text: credit.text }
        : { text: credit.text, licence: credit.licence };
    return [entry, options];
  }
  return options;
}

const LENS_FOCAL = 50;
const LENS_SENSOR = 24;

export function lensMapCamera(camera: Camera, design: DesignSystem, viewport: Size): Camera {
  const lens = design.motion.camera.lens;
  const focal = lens.focal ?? LENS_FOCAL;
  const sensorHeight = lens.sensorHeight ?? LENS_SENSOR;
  const focus = (viewport.height / camera.zoom) * (focal / sensorHeight);
  const photo = photograph({
    eye: [camera.x, camera.y - focus * design.motion.camera.tilt, focus],
    target: [camera.x, camera.y, 0],
    focal,
    sensorHeight,
    stop: lens.stop,
    focus,
  });
  return photoMapCamera(photo, viewport);
}

function visibleAnchor(frame: Frame, anchor: [number, number]): boolean {
  return anchor[0] >= 0 && anchor[0] <= frame.width && anchor[1] >= 0 && anchor[1] <= frame.height;
}

export function drawFadedLabels(frame: Frame, labels: readonly FadedLabel[]): void {
  const camera = frame.camera;
  for (const label of labels) {
    if (label.stop.label === undefined) {
      continue;
    }
    const alpha = windowAlpha(frame.time, label.window) * edgeAlpha(frame, camera, label.at);
    if (alpha <= 0.004) {
      continue;
    }
    const anchor = frame.screen(label.at, camera);
    if (!visibleAnchor(frame, anchor)) {
      continue;
    }
    const ctx: StopDrawContext = {
      frame,
      camera,
      location: label.at,
      stop: label.stop,
      alpha,
      arrived: true,
      labelAlpha: 1,
      role: 'stop',
    };
    drawStopLabel(ctx, anchor);
  }
}

export function drawFadedStations(frame: Frame, stations: readonly FadedStation[]): void {
  const camera = frame.camera;
  for (const station of stations) {
    const symbolCtx: StopDrawContext = {
      frame,
      camera,
      location: station.at,
      stop: station.stop,
      alpha: 1,
      arrived: true,
      labelAlpha: 0,
      role: 'stop',
    };
    const anchor = drawStopSymbol(symbolCtx);
    if (station.stop.label === undefined) {
      continue;
    }
    const alpha = windowAlpha(frame.time, station.window) * edgeAlpha(frame, camera, station.at);
    if (alpha <= 0.004 || !visibleAnchor(frame, anchor)) {
      continue;
    }
    drawStopLabel({ ...symbolCtx, alpha, labelAlpha: 1 }, anchor);
  }
}
