/** @layout NASA GIBS equirectangular raster dataset: cached WMS image as a data URL */

import type { Attribution } from '@video/renderer';

import type { DatasetOptions, DatasetSpec } from './dataset.ts';

export interface GibsRaster {
  layer: string;
  width: number;
  height: number;
  mediaType: string;
  source: string;
  bytes: number;
}

export interface GibsRasterOptions {
  layer: string;
  width?: number;
  height?: number;
  format?: 'image/jpeg' | 'image/png';
  date?: string;
  endpoint?: string;
}

export const GIBS_WMS_ENDPOINT = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';

export const GIBS_ATTRIBUTION: Attribution = {
  text: 'NASA GIBS / NASA EOSDIS (VIIRS Black Marble, Blue Marble)',
  url: 'https://earthdata.nasa.gov/gibs',
  licence: 'Public domain',
};

const DEFAULT_WIDTH = 4096;

interface ResolvedRaster {
  layer: string;
  width: number;
  height: number;
  format: string;
  date?: string;
  endpoint: string;
}

function resolveRaster(options: GibsRasterOptions): ResolvedRaster {
  const width = options.width ?? DEFAULT_WIDTH;
  return {
    layer: options.layer,
    width,
    height: options.height ?? Math.round(width / 2),
    format: options.format ?? 'image/jpeg',
    date: options.date,
    endpoint: options.endpoint ?? GIBS_WMS_ENDPOINT,
  };
}

export function gibsRasterUrl(options: GibsRasterOptions): string {
  const raster = resolveRaster(options);
  const query = [
    'SERVICE=WMS',
    'REQUEST=GetMap',
    'VERSION=1.3.0',
    `LAYERS=${encodeURIComponent(raster.layer)}`,
    'STYLES=',
    `FORMAT=${encodeURIComponent(raster.format)}`,
    'CRS=EPSG:4326',
    'BBOX=-90,-180,90,180',
    `WIDTH=${raster.width}`,
    `HEIGHT=${raster.height}`,
    ...(raster.date === undefined ? [] : [`TIME=${encodeURIComponent(raster.date)}`]),
  ].join('&');
  return `${raster.endpoint}?${query}`;
}

function hasImageMagic(source: string): boolean {
  const comma = source.indexOf(',');
  if (comma < 0) {
    return false;
  }
  const head = atob(source.slice(comma + 1, comma + 13));
  const first = head.charCodeAt(0);
  const second = head.charCodeAt(1);
  return (first === 0xff && second === 0xd8) || (first === 0x89 && second === 0x50);
}

function isGibsRaster(value: unknown): value is GibsRaster {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const raster = value as Partial<GibsRaster>;
  return (
    typeof raster.source === 'string' &&
    raster.source.startsWith('data:image/') &&
    hasImageMagic(raster.source) &&
    typeof raster.width === 'number' &&
    typeof raster.height === 'number'
  );
}

function encodeDataUrl(format: string, bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return `data:${format};base64,${btoa(binary)}`;
}

async function fetchRaster(url: string, raster: ResolvedRaster): Promise<GibsRaster> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GIBS ${raster.layer} returned HTTP ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) {
    throw new Error(`GIBS ${raster.layer} returned an empty image`);
  }
  const magic = `${bytes[0] ?? 0},${bytes[1] ?? 0}`;
  if (magic !== '255,216' && magic !== '137,80') {
    const detail = new TextDecoder().decode(bytes.subarray(0, 240)).replace(/\s+/g, ' ');
    throw new Error(`GIBS ${raster.layer} returned a non-image response: ${detail}`);
  }
  return {
    layer: raster.layer,
    width: raster.width,
    height: raster.height,
    mediaType: raster.format,
    source: encodeDataUrl(raster.format, bytes),
    bytes: bytes.length,
  };
}

export function gibsRasterSpec(
  options: GibsRasterOptions,
  datasetOptions: DatasetOptions = {},
): DatasetSpec<GibsRaster> {
  const raster = resolveRaster(options);
  const url = gibsRasterUrl(options);
  return {
    kind: 'NASA GIBS raster',
    label: `NASA GIBS ${raster.layer} ${raster.width}×${raster.height}`,
    slug: 'gibs-raster',
    params: { layer: raster.layer, width: raster.width, height: raster.height, url },
    version: 1,
    source: url,
    attribution: [GIBS_ATTRIBUTION],
    options: datasetOptions,
    validate: isGibsRaster,
    fetch: () => fetchRaster(url, raster),
  };
}
