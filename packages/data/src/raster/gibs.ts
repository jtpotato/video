/** @layout NASA GIBS EPSG:4326 layer registry, WMTS URLs, and tile grid math */

import type { Attribution, RasterBounds } from '@video/renderer';

import type { BBoxTuple } from '../bounds.ts';

export const GIBS_ENDPOINT = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';

export const GIBS_TILE_SIZE = 512;
export const GIBS_DEGREES_PER_PIXEL_AT_ZERO = 0.5625;
export const GIBS_MAX_TILES = 64;
export const GIBS_MAX_PIXELS = 6_000_000;
export const GIBS_DEFAULT_EDGE = 2048;

export type GibsLayerId =
  | 'VIIRS_Black_Marble'
  | 'VIIRS_CityLights_2012'
  | 'BlueMarble_ShadedRelief_Bathymetry'
  | 'BlueMarble_NextGeneration'
  | 'MODIS_Terra_CorrectedReflectance_TrueColor'
  | 'VIIRS_NOAA20_CorrectedReflectance_TrueColor';

export interface GibsLayer {
  id: GibsLayerId;
  matrixSet: '500m' | '250m';
  extension: 'png' | 'jpeg' | 'jpg';
  output: 'png' | 'jpeg';
  maxZoom: number;
  date?: string;
  title: string;
}

export const GIBS_LAYERS: Record<GibsLayerId, GibsLayer> = {
  VIIRS_Black_Marble: {
    id: 'VIIRS_Black_Marble',
    matrixSet: '500m',
    extension: 'png',
    output: 'png',
    maxZoom: 7,
    date: '2016-01-01',
    title: 'VIIRS Black Marble night lights (2016)',
  },
  VIIRS_CityLights_2012: {
    id: 'VIIRS_CityLights_2012',
    matrixSet: '500m',
    extension: 'jpg',
    output: 'png',
    maxZoom: 7,
    title: 'VIIRS City Lights 2012',
  },
  BlueMarble_ShadedRelief_Bathymetry: {
    id: 'BlueMarble_ShadedRelief_Bathymetry',
    matrixSet: '500m',
    extension: 'jpeg',
    output: 'jpeg',
    maxZoom: 7,
    title: 'Blue Marble shaded relief and bathymetry',
  },
  BlueMarble_NextGeneration: {
    id: 'BlueMarble_NextGeneration',
    matrixSet: '500m',
    extension: 'jpeg',
    output: 'jpeg',
    maxZoom: 7,
    title: 'Blue Marble Next Generation',
  },
  MODIS_Terra_CorrectedReflectance_TrueColor: {
    id: 'MODIS_Terra_CorrectedReflectance_TrueColor',
    matrixSet: '250m',
    extension: 'jpg',
    output: 'jpeg',
    maxZoom: 8,
    date: '2026-05-05',
    title: 'MODIS Terra true colour (2026-05-05)',
  },
  VIIRS_NOAA20_CorrectedReflectance_TrueColor: {
    id: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor',
    matrixSet: '250m',
    extension: 'jpg',
    output: 'jpeg',
    maxZoom: 8,
    date: '2026-12-29',
    title: 'VIIRS NOAA-20 true colour (2026-12-29)',
  },
};

export function gibsLayer(id: string): GibsLayer {
  const layer = (GIBS_LAYERS as Record<string, GibsLayer | undefined>)[id];
  if (!layer) {
    throw new Error(
      `Unknown GIBS layer "${id}". Supported layers: ${Object.keys(GIBS_LAYERS).join(', ')}`,
    );
  }
  return layer;
}

export function gibsAttribution(layer: GibsLayer): Attribution {
  return {
    text: `NASA GIBS / Worldview — ${layer.title}`,
    url: 'https://earthdata.nasa.gov/gibs',
    licence: 'NASA Media Usage Guidelines',
  };
}

export interface GibsTileRef {
  date?: string;
  zoom: number;
  row: number;
  col: number;
  endpoint?: string;
}

export function gibsTileUrl(layer: GibsLayer, ref: GibsTileRef): string {
  const time = ref.date === undefined ? '' : `${ref.date}/`;
  const endpoint = ref.endpoint ?? GIBS_ENDPOINT;
  return `${endpoint}/${layer.id}/default/${time}${layer.matrixSet}/${ref.zoom}/${ref.row}/${ref.col}.${layer.extension}`;
}

export interface GibsGrid {
  zoom: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  colStart: number;
  colEnd: number;
  rowStart: number;
  rowEnd: number;
  width: number;
  height: number;
  bounds: readonly [number, number, number, number];
}

function degreesPerPixel(zoom: number): number {
  return GIBS_DEGREES_PER_PIXEL_AT_ZERO / 2 ** zoom;
}

function clipRange(start: number, end: number, limit: number): [number, number] {
  const clippedStart = Math.max(0, Math.min(limit, start));
  const clippedEnd = Math.max(0, Math.min(limit, end));
  if (clippedEnd <= clippedStart) {
    throw new Error('GIBS raster bbox falls outside the world');
  }
  return [clippedStart, clippedEnd];
}

function gridLimits(width: number, height: number): [number, number] {
  const pixels = width * height;
  if (pixels > GIBS_MAX_PIXELS) {
    throw new Error(
      `GIBS raster would be ${width}×${height} px (limit ${GIBS_MAX_PIXELS}); lower zoom or bbox`,
    );
  }
  const columns = Math.floor((width - 1) / GIBS_TILE_SIZE) + 1;
  const rows = Math.floor((height - 1) / GIBS_TILE_SIZE) + 1;
  if (columns * rows > GIBS_MAX_TILES) {
    throw new Error(
      `GIBS raster needs ${columns * rows} tiles (limit ${GIBS_MAX_TILES}); lower zoom or shrink bbox`,
    );
  }
  return [columns, rows];
}

function pixelLimits(bbox: BBoxTuple, step: number): [number, number, number, number] {
  const worldWidth = Math.round(360 / step);
  const worldHeight = Math.round(180 / step);
  const [x0, x1] = clipRange(
    Math.round((bbox[0] + 180) / step),
    Math.round((bbox[2] + 180) / step),
    worldWidth,
  );
  const [y0, y1] = clipRange(
    Math.round((90 - bbox[3]) / step),
    Math.round((90 - bbox[1]) / step),
    worldHeight,
  );
  return [x0, y0, x1, y1];
}

function gridBounds(box: readonly [number, number, number, number], step: number): RasterBounds {
  const [x0, y0, x1, y1] = box;
  return [-180 + x0 * step, 90 - y1 * step, -180 + x1 * step, 90 - y0 * step];
}

export function gibsGrid(bbox: BBoxTuple, zoom: number): GibsGrid {
  const step = degreesPerPixel(zoom);
  const [x0, y0, x1, y1] = pixelLimits(bbox, step);
  const width = x1 - x0;
  const height = y1 - y0;
  gridLimits(width, height);
  return {
    zoom,
    x0,
    y0,
    x1,
    y1,
    colStart: Math.floor(x0 / GIBS_TILE_SIZE),
    colEnd: Math.floor((x1 - 1) / GIBS_TILE_SIZE),
    rowStart: Math.floor(y0 / GIBS_TILE_SIZE),
    rowEnd: Math.floor((y1 - 1) / GIBS_TILE_SIZE),
    width,
    height,
    bounds: gridBounds([x0, y0, x1, y1], step),
  };
}

export interface GibsTile {
  zoom: number;
  row: number;
  col: number;
  x: number;
  y: number;
}

export function gibsTiles(grid: GibsGrid): GibsTile[] {
  const tiles: GibsTile[] = [];
  for (let row = grid.rowStart; row <= grid.rowEnd; row++) {
    for (let col = grid.colStart; col <= grid.colEnd; col++) {
      tiles.push({
        zoom: grid.zoom,
        row,
        col,
        x: col * GIBS_TILE_SIZE - grid.x0,
        y: row * GIBS_TILE_SIZE - grid.y0,
      });
    }
  }
  return tiles;
}

export function autoGibsZoom(bbox: BBoxTuple, maxZoom: number): number {
  const span = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]);
  const pixelsAtZero = span * (1 / GIBS_DEGREES_PER_PIXEL_AT_ZERO);
  const zoom = Math.ceil(Math.log2(GIBS_DEFAULT_EDGE / Math.max(1e-6, pixelsAtZero)));
  return Math.max(0, Math.min(maxZoom, zoom));
}
