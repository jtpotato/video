/** @layout Host-registered Path2D and offscreen canvas factories */

export interface OffscreenSurface {
  canvas: CanvasImageSource;
  ctx: CanvasRenderingContext2D;
}

export interface ImagePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface CanvasPlatform {
  Path2D?: new () => Path2D;
  createCanvas?: (width: number, height: number) => OffscreenSurface;
  decodeImage?: (source: string | URL) => Promise<ImagePixels>;
}

let hooks: CanvasPlatform = {};
let epoch = 0;

export function platformEpoch(): number {
  return epoch;
}

export function registerCanvasPlatform(platform: CanvasPlatform): void {
  hooks = { ...hooks, ...platform };
  epoch++;
}

export function resetCanvasPlatform(): void {
  hooks = {};
  epoch++;
}

type Path2DConstructor = new () => Path2D;

function globalPath2D(): Path2DConstructor | undefined {
  return (globalThis as { Path2D?: Path2DConstructor }).Path2D;
}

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

export function platformImageDecoder(): CanvasPlatform['decodeImage'] {
  return hooks.decodeImage;
}

export function createOffscreenSurface(
  width: number,
  height: number,
): OffscreenSurface | undefined {
  if (hooks.createCanvas) {
    return hooks.createCanvas(width, height);
  }
  return browserSurface(width, height);
}
