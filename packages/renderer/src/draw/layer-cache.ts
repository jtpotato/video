/** @layout Offscreen-canvas cache for static camera layers */

import type { Camera } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';

/** Options for `drawCachedLayer()`. */
export interface LayerCacheOptions {
  /** Camera the layer is drawn under (default `frame.camera`). */
  camera?: Camera;
  /** Max camera drift in screen pixels before re-rendering (default 0 = exact). */
  tolerance?: number;
  /** Max relative zoom drift before re-rendering (default 0 = exact). */
  zoomTolerance?: number;
  /** Opacity multiplier applied when blitting the cached layer (default 1). */
  alpha?: number;
}

interface LayerEntry {
  surface?: OffscreenSurface;
  surfaceCamera?: Camera;
  lastCamera?: Camera;
  width: number;
  height: number;
}

interface LayerCall {
  frame: Frame;
  key: string;
  camera: Camera;
  options: LayerCacheOptions;
}

const entries = new Map<string, LayerEntry>();
const MAX_ENTRIES = 4;

function cameraMatches(a: Camera, b: Camera, tolerance: number, zoomTolerance: number): boolean {
  if (a.rotation !== b.rotation) {
    return false;
  }
  const zoomScale = Math.max(a.zoom, b.zoom);
  if (Math.abs(a.zoom - b.zoom) > zoomTolerance * zoomScale) {
    return false;
  }
  const dx = (a.x - b.x) * b.zoom;
  const dy = (a.y - b.y) * b.zoom;
  return Math.hypot(dx, dy) <= tolerance;
}

function toleranceMatches(a: Camera, b: Camera, options: LayerCacheOptions): boolean {
  return cameraMatches(a, b, options.tolerance ?? 0, options.zoomTolerance ?? 0);
}

function touch(key: string, entry: LayerEntry): void {
  entries.delete(key);
  entries.set(key, entry);
  if (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) {
      entries.delete(oldest);
    }
  }
}

type SkiaContext = CanvasRenderingContext2D & {
  drawCanvas?: (canvas: CanvasImageSource, x: number, y: number) => void;
};

function blitSurface(frame: Frame, surface: OffscreenSurface, alpha: number): void {
  const { ctx } = frame;
  ctx.save();
  if (alpha !== 1) {
    ctx.globalAlpha *= alpha;
  }
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  const skia = ctx as SkiaContext;
  if (typeof skia.drawCanvas === 'function') {
    skia.drawCanvas(surface.canvas, 0, 0);
  } else {
    ctx.drawImage(surface.canvas, 0, 0);
  }
  ctx.restore();
}

function renderLayer(
  frame: Frame,
  entry: LayerEntry,
  camera: Camera,
  draw: (layer: Frame) => void,
): boolean {
  const surface = createOffscreenSurface(frame.width, frame.height);
  if (!surface) {
    return false;
  }
  entry.surface = surface;
  draw(frame.child(surface.ctx, camera));
  entry.surfaceCamera = camera;
  return true;
}

function resolveEntry(frame: Frame, key: string): LayerEntry | undefined {
  const entry = entries.get(key);
  if (!entry) {
    return undefined;
  }
  if (entry.width !== frame.width || entry.height !== frame.height) {
    entries.delete(key);
    return undefined;
  }
  return entry;
}

function recordCamera(key: string, entry: LayerEntry, camera: Camera): void {
  entry.lastCamera = camera;
  touch(key, entry);
}

function blitIfCached(call: LayerCall, entry: LayerEntry): boolean {
  const { frame, key, camera, options } = call;
  if (!entry.surface || !entry.surfaceCamera) {
    return false;
  }
  if (!toleranceMatches(entry.surfaceCamera, camera, options)) {
    return false;
  }
  recordCamera(key, entry, camera);
  blitSurface(frame, entry.surface, options.alpha ?? 1);
  return true;
}

function renderAndBlit(call: LayerCall, entry: LayerEntry, draw: (layer: Frame) => void): boolean {
  const { frame, key, camera, options } = call;
  if (!renderLayer(frame, entry, camera, draw)) {
    return false;
  }
  recordCamera(key, entry, camera);
  blitSurface(frame, entry.surface!, options.alpha ?? 1);
  return true;
}

/**
 * Draw a camera-dependent layer through an offscreen canvas cache.
 *
 * The first frame at a new camera draws directly (returns `false`, so the caller draws on
 * `frame`); once the camera holds still (or stays within `tolerance`), the layer is rendered
 * once into an offscreen canvas and blitted on later frames. The cache is invalidated when
 * `key` changes (data/style change), the viewport changes, or the camera moves beyond the
 * tolerance. With the default zero tolerance the output is a pure function of the camera.
 *
 * @param frame Current frame.
 * @param key Cache key identifying the layer content (data and style).
 * @param options Camera, tolerance, and alpha options.
 * @param draw Draws the layer into the frame passed to it.
 * @returns `true` when the layer was blitted from cache; `false` when the caller must draw.
 */
export function drawCachedLayer(
  frame: Frame,
  key: string,
  options: LayerCacheOptions,
  draw: (layer: Frame) => void,
): boolean {
  const camera = options.camera ?? frame.camera;
  const call: LayerCall = { frame, key, camera, options };
  const entry = resolveEntry(frame, key);
  if (!entry) {
    touch(key, { width: frame.width, height: frame.height, lastCamera: camera });
    return false;
  }
  if (blitIfCached(call, entry)) {
    return true;
  }
  if (!entry.lastCamera || !toleranceMatches(entry.lastCamera, camera, options)) {
    recordCamera(key, entry, camera);
    return false;
  }
  return renderAndBlit(call, entry, draw);
}

/**
 * Drop cached layers, optionally only one key.
 *
 * @param key Layer key to drop; omit to clear every cached layer.
 */
export function clearLayerCache(key?: string): void {
  if (key === undefined) {
    entries.clear();
    return;
  }
  entries.delete(key);
}

/** Number of layer cache entries currently retained. */
export function layerCacheSize(): number {
  return entries.size;
}
