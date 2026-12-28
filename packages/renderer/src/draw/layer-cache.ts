/** @layout Offscreen-canvas cache for camera layers (static and camera-tracking) */

import type { Camera, Size } from '../core/camera.ts';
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
  /**
   * Track a moving camera: once baked, the cached surface is blitted with a pan/zoom
   * transform while the view stays inside the baked region, re-baking only when the view
   * leaves it or zooms in past `maxUpscale` (default false = exact camera only).
   */
  track?: boolean;
  /** Extra world coverage baked around the viewport, as a fraction of its size (default 0.25). */
  overscan?: number;
  /** Largest zoom-in factor applied to a baked surface before re-baking (default 1.25). */
  maxUpscale?: number;
}

interface LayerEntry {
  surface?: OffscreenSurface;
  surfaceWidth: number;
  surfaceHeight: number;
  bakeCamera?: Camera;
  lastCamera?: Camera;
  /** True when the last call could not use the cache and rendered (baked or direct). */
  lastMissed?: boolean;
  width: number;
  height: number;
}

interface LayerCall {
  frame: Frame;
  key: string;
  camera: Camera;
  options: LayerCacheOptions;
}

/** A blit from the cached surface (`sx..sh`) onto the full frame (`dw × dh`). */
interface BlitWindow {
  surface: OffscreenSurface;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dw: number;
  dh: number;
}

const entries = new Map<string, LayerEntry>();
const MAX_ENTRIES = 4;
const EDGE_EPSILON = 0.5;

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

function blitSurface(frame: Frame, window: BlitWindow, alpha: number): void {
  const { ctx } = frame;
  ctx.save();
  if (alpha !== 1) {
    ctx.globalAlpha *= alpha;
  }
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.drawImage(
    window.surface.canvas,
    window.sx,
    window.sy,
    window.sw,
    window.sh,
    0,
    0,
    window.dw,
    window.dh,
  );
  ctx.restore();
}

function surfaceSize(frame: Frame, options: LayerCacheOptions): Size {
  if (!options.track) {
    return { width: frame.width, height: frame.height };
  }
  const overscan = Math.max(0, options.overscan ?? 0.25);
  return {
    width: Math.ceil(frame.width * (1 + overscan * 2)),
    height: Math.ceil(frame.height * (1 + overscan * 2)),
  };
}

function ensureSurface(entry: LayerEntry, size: Size): OffscreenSurface | undefined {
  if (entry.surface && entry.surfaceWidth === size.width && entry.surfaceHeight === size.height) {
    return entry.surface;
  }
  const surface = createOffscreenSurface(size.width, size.height);
  if (!surface) {
    return undefined;
  }
  entry.surface = surface;
  entry.surfaceWidth = size.width;
  entry.surfaceHeight = size.height;
  return surface;
}

function clearSurface(surface: OffscreenSurface, size: Size): void {
  surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
  surface.ctx.globalAlpha = 1;
  surface.ctx.clearRect(0, 0, size.width, size.height);
}

function renderLayer(call: LayerCall, entry: LayerEntry, draw: (layer: Frame) => void): boolean {
  const { frame, camera, options } = call;
  const size = surfaceSize(frame, options);
  const surface = ensureSurface(entry, size);
  if (!surface) {
    return false;
  }
  clearSurface(surface, size);
  draw(frame.child(surface.ctx, camera, size));
  entry.bakeCamera = camera;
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

function fullWindow(entry: LayerEntry, frame: Frame): BlitWindow {
  return {
    surface: entry.surface!,
    sx: 0,
    sy: 0,
    sw: frame.width,
    sh: frame.height,
    dw: frame.width,
    dh: frame.height,
  };
}

interface BakedView {
  surfaceWidth: number;
  surfaceHeight: number;
  sw: number;
  sh: number;
  sx: number;
  sy: number;
}

function bakedView(
  entry: LayerEntry,
  frame: Frame,
  camera: Camera,
  options: LayerCacheOptions,
): BakedView | undefined {
  const bake = entry.bakeCamera;
  if (!bake || bake.rotation !== camera.rotation) {
    return undefined;
  }
  const scale = camera.zoom / bake.zoom;
  if (!(scale > 0) || scale > (options.maxUpscale ?? 1.25)) {
    return undefined;
  }
  const sw = frame.width / scale;
  const sh = frame.height / scale;
  const sx = entry.surfaceWidth / 2 - sw / 2 - bake.zoom * (bake.x - camera.x);
  const sy = entry.surfaceHeight / 2 - sh / 2 - bake.zoom * (bake.y - camera.y);
  const overflowX = Math.min(sx, entry.surfaceWidth - (sx + sw));
  const overflowY = Math.min(sy, entry.surfaceHeight - (sy + sh));
  if (overflowX < -EDGE_EPSILON || overflowY < -EDGE_EPSILON) {
    return undefined;
  }
  return {
    surfaceWidth: entry.surfaceWidth,
    surfaceHeight: entry.surfaceHeight,
    sw: Math.min(sw, entry.surfaceWidth),
    sh: Math.min(sh, entry.surfaceHeight),
    sx: Math.max(0, sx),
    sy: Math.max(0, sy),
  };
}

function bakedWindow(
  entry: LayerEntry,
  frame: Frame,
  camera: Camera,
  options: LayerCacheOptions,
): BlitWindow | undefined {
  if (!options.track) {
    return toleranceMatches(entry.bakeCamera!, camera, options)
      ? fullWindow(entry, frame)
      : undefined;
  }
  const view = bakedView(entry, frame, camera, options);
  if (!view) {
    return undefined;
  }
  return {
    surface: entry.surface!,
    sx: view.sx,
    sy: view.sy,
    sw: view.sw,
    sh: view.sh,
    dw: frame.width,
    dh: frame.height,
  };
}

function blitIfCached(call: LayerCall, entry: LayerEntry): boolean {
  const { frame, key, camera, options } = call;
  if (!entry.surface || !entry.bakeCamera) {
    return false;
  }
  const window = bakedWindow(entry, frame, camera, options);
  if (!window) {
    return false;
  }
  recordCamera(key, entry, camera);
  entry.lastMissed = false;
  blitSurface(frame, window, options.alpha ?? 1);
  return true;
}

function renderAndBlit(call: LayerCall, entry: LayerEntry, draw: (layer: Frame) => void): boolean {
  const { frame, key, camera, options } = call;
  if (!renderLayer(call, entry, draw)) {
    return false;
  }
  recordCamera(key, entry, camera);
  entry.lastMissed = true;
  blitSurface(frame, bakedWindow(entry, frame, camera, options)!, options.alpha ?? 1);
  return true;
}

function cameraHeld(entry: LayerEntry, camera: Camera): boolean {
  return Boolean(entry.lastCamera) && cameraMatches(entry.lastCamera!, camera, 0.5, 0);
}

function trackMiss(call: LayerCall, entry: LayerEntry, draw: (layer: Frame) => void): boolean {
  if (entry.lastMissed && !cameraHeld(entry, call.camera)) {
    recordCamera(call.key, entry, call.camera);
    return false;
  }
  return renderAndBlit(call, entry, draw);
}

/**
 * Draw a camera-dependent layer through an offscreen canvas cache.
 *
 * The first frame at a new camera draws directly (returns `false`, so the caller draws on
 * `frame`); the layer is then rendered into an offscreen canvas and blitted. With `track`
 * the baked surface covers an overscanned region and follows a panning/zooming camera by
 * blitting a transformed window, re-baking when the view leaves the region or zooms in
 * past `maxUpscale`. A fast-moving camera that needs a new bake on two consecutive calls
 * draws directly instead (returning `false`) until the camera holds still, so continuous
 * zooming never pays the overscanned re-bake every frame. Without `track` the cache is
 * invalidated as soon as the camera moves beyond `tolerance` / `zoomTolerance`. The cache
 * is also invalidated when `key` (data/style) or the viewport changes. Surface canvases
 * are reused across re-bakes.
 *
 * @param frame Current frame.
 * @param key Cache key identifying the layer content (data and style).
 * @param options Camera, tolerance, tracking, and alpha options.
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
    const created: LayerEntry = {
      width: frame.width,
      height: frame.height,
      surfaceWidth: 0,
      surfaceHeight: 0,
      lastCamera: camera,
    };
    touch(key, created);
    return options.track ? renderAndBlit(call, created, draw) : false;
  }
  if (blitIfCached(call, entry)) {
    return true;
  }
  if (options.track) {
    return trackMiss(call, entry, draw);
  }
  if (!entry.lastCamera || !toleranceMatches(entry.lastCamera, camera, options)) {
    entry.lastCamera = camera;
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
