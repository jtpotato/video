/** @layout Host-registered Path2D and offscreen canvas factories */

/** Offscreen canvas and its 2D context. */
export interface OffscreenSurface {
  /** Canvas usable as a `drawImage` / `drawCanvas` source. */
  canvas: CanvasImageSource;
  /** 2D context bound to the offscreen canvas. */
  ctx: CanvasRenderingContext2D;
}

/** Platform hooks supplied by the host (browser globals or headless Skia). */
export interface CanvasPlatform {
  /** `Path2D` constructor (browser global or `@napi-rs/canvas`). */
  Path2D?: new () => Path2D;
  /** Create an offscreen canvas and its 2D context. */
  createCanvas?: (width: number, height: number) => OffscreenSurface;
}

let hooks: CanvasPlatform = {};

/**
 * Register host Path2D and offscreen canvas factories; safe to call repeatedly.
 *
 * Browser hosts need not call this: `Path2D`, `OffscreenCanvas`, and `document` are
 * detected automatically. Headless hosts (`@napi-rs/canvas`) register their
 * constructors so caching works identically in preview and export.
 *
 * @param platform Path2D constructor and/or offscreen canvas factory.
 */
export function registerCanvasPlatform(platform: CanvasPlatform): void {
  hooks = { ...hooks, ...platform };
}

/** Clear host platform hooks (mainly for tests). */
export function resetCanvasPlatform(): void {
  hooks = {};
}

type Path2DConstructor = new () => Path2D;

function globalPath2D(): Path2DConstructor | undefined {
  return (globalThis as { Path2D?: Path2DConstructor }).Path2D;
}

/**
 * Create a `Path2D`, or `undefined` when the host has no Path2D support.
 *
 * @returns A new empty path, or `undefined` to fall back to context path tracing.
 */
export function createPath2D(): Path2D | undefined {
  const ctor = hooks.Path2D ?? globalPath2D();
  return ctor ? new ctor() : undefined;
}

type OffscreenConstructor = new (width: number, height: number) => OffscreenCanvas;

function browserSurface(width: number, height: number): OffscreenSurface | undefined {
  const Offscreen = (globalThis as { OffscreenCanvas?: OffscreenConstructor }).OffscreenCanvas;
  if (Offscreen) {
    const canvas = new Offscreen(width, height);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D | null;
    if (ctx) {
      return { canvas: canvas as unknown as CanvasImageSource, ctx };
    }
  }
  const doc = (globalThis as { document?: Document }).document;
  if (!doc) {
    return undefined;
  }
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  return ctx ? { canvas, ctx } : undefined;
}

/**
 * Create an offscreen canvas and 2D context, or `undefined` when unavailable.
 *
 * @param width Canvas width in pixels.
 * @param height Canvas height in pixels.
 */
export function createOffscreenSurface(
  width: number,
  height: number,
): OffscreenSurface | undefined {
  if (hooks.createCanvas) {
    return hooks.createCanvas(width, height);
  }
  return browserSurface(width, height);
}
