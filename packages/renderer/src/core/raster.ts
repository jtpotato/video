/** @layout Geo-referenced raster image decoding and pixel access */

import type { Attribution } from '../draw/attribution.ts';
import { loadImage } from './image.ts';
import { createOffscreenSurface } from './platform.ts';

export type RasterBounds = readonly [west: number, south: number, east: number, north: number];

export interface RasterImage {
  width: number;
  height: number;
  bounds?: RasterBounds;
  projection?: 'equirectangular';
  src: string;
}

export interface LoadedRaster {
  width: number;
  height: number;
  bounds: readonly [number, number, number, number];
  projection: 'equirectangular';
  image: CanvasImageSource;
  pixels: () => ImageData;
  attribution?: readonly Attribution[];
}

export const GLOBAL_RASTER_BOUNDS: readonly [number, number, number, number] = [-180, -90, 180, 90];

function normalizedBounds(
  bounds: RasterBounds | undefined,
): readonly [number, number, number, number] {
  const box = bounds ?? GLOBAL_RASTER_BOUNDS;
  return [box[0], box[1], box[2], box[3]];
}

function sourceAttribution(value: unknown): readonly Attribution[] | undefined {
  const attribution = (value as { attribution?: unknown } | null)?.attribution;
  return Array.isArray(attribution) ? (attribution as Attribution[]) : undefined;
}

function intrinsicWidth(image: CanvasImageSource, fallback: number): number {
  const width = (image as { width?: unknown }).width;
  return typeof width === 'number' && width > 0 ? width : fallback;
}

function intrinsicHeight(image: CanvasImageSource, fallback: number): number {
  const height = (image as { height?: unknown }).height;
  return typeof height === 'number' && height > 0 ? height : fallback;
}

export async function loadRaster(source: RasterImage): Promise<LoadedRaster> {
  if (!(source.width > 0) || !(source.height > 0)) {
    throw new Error('loadRaster() needs a positive pixel width and height');
  }
  const image = await loadImage(source.src);
  const width = intrinsicWidth(image, source.width);
  const height = intrinsicHeight(image, source.height);
  let cached: ImageData | undefined;
  const loaded: LoadedRaster = {
    width,
    height,
    bounds: normalizedBounds(source.bounds),
    projection: 'equirectangular',
    image,
    pixels: () => {
      if (cached === undefined) {
        const surface = createOffscreenSurface(width, height);
        if (!surface) {
          throw new Error('loadRaster() pixels need an offscreen canvas');
        }
        surface.ctx.drawImage(image, 0, 0, width, height);
        cached = surface.ctx.getImageData(0, 0, width, height);
      }
      return cached;
    },
  };
  const attribution = sourceAttribution(source);
  if (attribution !== undefined) {
    Object.defineProperty(loaded, 'attribution', {
      value: attribution,
      enumerable: false,
      configurable: true,
    });
  }
  return loaded;
}
