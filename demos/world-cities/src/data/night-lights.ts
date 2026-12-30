/** @layout Demo dataset: NASA Black Marble VIIRS night lights cached by scripts/fetch-night-lights.ts */

import { loadOptionalImage } from '@video/renderer';

export interface NightLights {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export const NIGHT_LIGHTS_ATTRIBUTION = {
  text: 'NASA Earth Observatory · VIIRS Black Marble (2016)',
  url: 'https://earthobservatory.nasa.gov/features/NightLights',
  licence: 'Public domain',
} as const;

function imageSize(image: CanvasImageSource): { width: number; height: number } {
  const sized = image as { width?: number; height?: number; naturalWidth?: number };
  const width = sized.width ?? sized.naturalWidth ?? 8192;
  const height = sized.height ?? Math.round((width * 2048) / 4096);
  return { width, height };
}

function cachedSource(): string | URL {
  if (typeof document !== 'undefined') {
    return new URL('/src/data/black-marble.png', document.baseURI).href;
  }
  return new URL('./black-marble.png', import.meta.url);
}

export async function loadNightLights(): Promise<NightLights | undefined> {
  const image = await loadOptionalImage(cachedSource(), { label: 'Black Marble' });
  if (!image) {
    return undefined;
  }
  return { image, ...imageSize(image) };
}
