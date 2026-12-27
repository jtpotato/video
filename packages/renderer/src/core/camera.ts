import {
  clamp01,
  easeInOutCubic,
  lerp,
  tween,
  type Easing,
  type Keyframe,
} from './animation.ts';

export type Vec2 = [number, number];
export interface Size {
  width: number;
  height: number;
}
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** World-space camera: `(x, y)` is the world point at the center of the screen. */
export interface Camera {
  x: number;
  y: number;
  /** Screen pixels per world unit. */
  zoom: number;
  /** Clockwise rotation in radians. */
  rotation: number;
}

export const identityCamera: Camera = { x: 0, y: 0, zoom: 1, rotation: 0 };

export function worldToScreen(
  point: Vec2,
  camera: Camera,
  viewport: Size,
): Vec2 {
  const dx = point[0] - camera.x;
  const dy = point[1] - camera.y;
  const cos = Math.cos(camera.rotation);
  const sin = Math.sin(camera.rotation);
  return [
    viewport.width / 2 + camera.zoom * (dx * cos - dy * sin),
    viewport.height / 2 + camera.zoom * (dx * sin + dy * cos),
  ];
}

export function screenToWorld(
  point: Vec2,
  camera: Camera,
  viewport: Size,
): Vec2 {
  const px = (point[0] - viewport.width / 2) / camera.zoom;
  const py = (point[1] - viewport.height / 2) / camera.zoom;
  const cos = Math.cos(-camera.rotation);
  const sin = Math.sin(-camera.rotation);
  return [
    camera.x + px * cos - py * sin,
    camera.y + px * sin + py * cos,
  ];
}

/** Apply a camera transform to a Canvas2D context (call inside save/restore). */
export function applyCamera(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  viewport: Size,
): void {
  ctx.translate(viewport.width / 2, viewport.height / 2);
  if (camera.rotation !== 0) ctx.rotate(camera.rotation);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);
}

export function lerpCamera(a: Camera, b: Camera, t: number): Camera {
  // Interpolating zoom geometrically avoids jarring speed changes on map zooms.
  const zoom = Math.exp(lerp(Math.log(Math.max(1e-6, a.zoom)), Math.log(Math.max(1e-6, b.zoom)), t));
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    zoom,
    rotation: lerp(a.rotation, b.rotation, t),
  };
}

export type CameraKeyframe = Keyframe<Partial<Camera>>;

/** Smoothly move a camera through a list of keyframes as a pure function of time. */
export function cameraKeyframes(
  time: number,
  frames: CameraKeyframe[],
  defaultEase: Easing = easeInOutCubic,
): Camera {
  if (frames.length === 0) return { ...identityCamera };
  const full: Keyframe<Camera>[] = [];
  let current: Camera = { ...identityCamera };
  for (const frame of frames) {
    current = { ...current, ...frame.value };
    full.push({ at: frame.at, value: { ...current }, ease: frame.ease ?? defaultEase });
  }
  full.sort((a, b) => a.at - b.at);
  if (time <= full[0]!.at) return { ...full[0]!.value };
  for (let i = 1; i < full.length; i++) {
    const prev = full[i - 1]!;
    const next = full[i]!;
    if (time <= next.at) {
      const k = tween(time, prev.at, next.at - prev.at, next.ease);
      return lerpCamera(prev.value, next.value, k);
    }
  }
  return { ...full[full.length - 1]!.value };
}

/** Camera that centers and fits a world-space bounding box inside the viewport. */
export function fitBounds(
  bounds: Bounds,
  viewport: Size,
  padding = 0.1,
): Camera {
  const width = Math.max(1e-6, bounds.maxX - bounds.minX);
  const height = Math.max(1e-6, bounds.maxY - bounds.minY);
  const factor = 1 - clamp01(padding) * 2;
  const zoom = Math.min(
    (viewport.width * factor) / width,
    (viewport.height * factor) / height,
  );
  return {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
    zoom,
    rotation: 0,
  };
}
