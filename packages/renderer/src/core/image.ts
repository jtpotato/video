/** @layout Browser image loading plus host-registered headless decoding for scene resolution */

import { createOffscreenSurface, type ImagePixels, platformImageDecoder } from './platform.ts';

export type ImageSource = string | URL;

function browserImageUrl(source: ImageSource): string {
  const href = typeof source === 'string' ? source : source.href;
  if (!href.startsWith('file://')) {
    return href;
  }
  for (const marker of ['/assets/', '/src/']) {
    const index = href.lastIndexOf(marker);
    if (index >= 0) {
      return href.slice(index);
    }
  }
  return href;
}

function loadBrowserImage(source: ImageSource): Promise<CanvasImageSource> {
  const url = browserImageUrl(source);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    image.src = url;
  });
}

function hasBrowserImage(): boolean {
  return typeof document !== 'undefined' && typeof Image !== 'undefined';
}

export async function loadImagePixels(source: ImageSource): Promise<ImagePixels> {
  const decoder = platformImageDecoder();
  if (decoder) {
    return decoder(source);
  }
  if (!hasBrowserImage()) {
    throw new Error('Image decoding needs a browser host or a registered headless decoder');
  }
  const image = await loadBrowserImage(source);
  const { width, height } = image as { width: number; height: number };
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    throw new Error('Image decoding needs a browser canvas');
  }
  surface.ctx.drawImage(image, 0, 0, width, height);
  const pixels = surface.ctx.getImageData(0, 0, width, height);
  return { width, height, data: pixels.data };
}

export async function loadImage(source: ImageSource): Promise<CanvasImageSource> {
  if (hasBrowserImage()) {
    return loadBrowserImage(source);
  }
  const pixels = await loadImagePixels(source);
  return { width: pixels.width, height: pixels.height } as unknown as CanvasImageSource;
}

export interface OptionalImageOptions {
  label?: string;
  onError?: (error: unknown) => void;
}

export async function loadProjectImage(
  name: string,
  metaUrl: string | URL,
  options: OptionalImageOptions = {},
): Promise<CanvasImageSource | undefined> {
  return loadOptionalImage(new URL(`../assets/${name}`, metaUrl), options);
}

export async function loadOptionalImage(
  source: ImageSource,
  options: OptionalImageOptions = {},
): Promise<CanvasImageSource | undefined> {
  try {
    return await loadImage(source);
  } catch (error) {
    if (options.onError) {
      options.onError(error);
      return undefined;
    }
    const label = options.label ?? 'Image';
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`${label} not loaded, continuing without it: ${message}`);
    return undefined;
  }
}
