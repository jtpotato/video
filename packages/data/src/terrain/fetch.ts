/**
 * @layout Terrain height grid from Mapzen/AWS terrarium tiles
 *
 * Downloads the terrarium-encoded Web Mercator tiles covering a bounding box and
 * resamples them into a row-major elevation grid in metres (north row first).
 */

import type { BBox, GeoBounds, TerrainGrid } from '@video/renderer';

import { type BBoxTuple, validatedBBox } from '../bounds.ts';
import { fetchWithRetry, HttpError, withHostLimit } from '../http.ts';
import { type DecodedPng, decodePng } from './png.ts';

export type { TerrainGrid } from '@video/renderer';

/**
 * Alias of `BBox` kept for existing imports.
 *
 * @deprecated Use `BBox`.
 */
export type TerrainBBox = BBox;

/** Options for `fetchTerrainGrid()`. */
export interface TerrainFetchOptions {
  /** Web map zoom of the sampled tiles (default 11, roughly 40–75 m per pixel at Seoul). */
  zoom?: number;
  /** Longest grid side in samples when `cols`/`rows` are unset (default 256). */
  size?: number;
  /** Exact number of columns (overrides `size` for this axis). */
  cols?: number;
  /** Exact number of rows (overrides `size` for this axis). */
  rows?: number;
  /** Tile URL template with `{z}`, `{x}`, and `{y}` placeholders (default AWS terrarium tiles). */
  tileUrl?: string;
  /** Override fetch implementation (useful for tests). */
  fetchImpl?: typeof fetch;
}

/** Default tile template: terrarium PNG tiles on AWS Open Data. */
export const TERRARIUM_TILE_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

const DEFAULT_ZOOM = 11;
const DEFAULT_SIZE = 256;
const TERRARIUM_OFFSET = 32_768;
const METRES_PER_DEGREE_LAT = 110.574;
const KM_PER_DEGREE_LON = 111.32;
const TILE_TIMEOUT_MS = 15_000;
const TILE_RETRIES = 2;
const TILE_CONCURRENCY = 6;

interface TileRange {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface Mosaic {
  /** Tile width/height in pixels. */
  tileSize: number;
  /** Mosaic width in pixels. */
  width: number;
  /** Mosaic height in pixels. */
  height: number;
  /** Row-major elevations in metres. */
  elevation: Float32Array;
  /** Tile range used to build the mosaic. */
  range: TileRange;
}

function lonToTile(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * 2 ** zoom;
}

function latToTile(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** zoom;
}

function tileRange(bbox: BBoxTuple, zoom: number): TileRange {
  const minX = Math.floor(lonToTile(bbox[0], zoom));
  const maxX = Math.max(minX, Math.ceil(lonToTile(bbox[2], zoom)) - 1);
  const minY = Math.floor(latToTile(bbox[3], zoom));
  const maxY = Math.max(minY, Math.ceil(latToTile(bbox[1], zoom)) - 1);
  return { minX, maxX, minY, maxY };
}

function tileUrlFor(template: string, zoom: number, x: number, y: number): string {
  return template.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y));
}

interface TileResult {
  x: number;
  y: number;
  png: DecodedPng;
}

interface TileJob {
  x: number;
  y: number;
  url: string;
}

async function fetchTile(url: string, fetchImpl: typeof fetch): Promise<DecodedPng> {
  let response: Response;
  try {
    response = await withHostLimit(url, () =>
      fetchWithRetry(url, {
        timeoutMs: TILE_TIMEOUT_MS,
        retries: TILE_RETRIES,
        fetchImpl,
      }),
    );
  } catch (error) {
    if (error instanceof HttpError && error.kind === 'status') {
      throw new Error(`Terrain tile ${url} failed with HTTP ${error.status}`, { cause: error });
    }
    throw error;
  }
  return decodePng(new Uint8Array(await response.arrayBuffer()));
}

async function runTileJobs(jobs: TileJob[], fetchImpl: typeof fetch): Promise<TileResult[]> {
  const results: TileResult[] = new Array(jobs.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const index = next++;
      const job = jobs[index]!;
      const png = await fetchTile(job.url, fetchImpl);
      results[index] = { x: job.x, y: job.y, png };
    }
  };
  const count = Math.min(TILE_CONCURRENCY, jobs.length);
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

async function fetchTiles(
  range: TileRange,
  zoom: number,
  template: string,
  fetchImpl: typeof fetch,
): Promise<TileResult[]> {
  const jobs: TileJob[] = [];
  for (let y = range.minY; y <= range.maxY; y++) {
    for (let x = range.minX; x <= range.maxX; x++) {
      jobs.push({ x, y, url: tileUrlFor(template, zoom, x, y) });
    }
  }
  return runTileJobs(jobs, fetchImpl);
}

function terrariumMetres(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - TERRARIUM_OFFSET;
}

interface ElevationField {
  elevation: Float32Array;
  width: number;
  height: number;
}

function copyTileElevation(
  field: ElevationField,
  tile: TileResult,
  origin: { x: number; y: number },
): void {
  const { png } = tile;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * png.channels;
      field.elevation[(origin.y + y) * field.width + origin.x + x] = terrariumMetres(
        png.data[i]!,
        png.data[i + 1]!,
        png.data[i + 2]!,
      );
    }
  }
}

async function buildMosaic(
  bbox: BBoxTuple,
  zoom: number,
  template: string,
  fetchImpl: typeof fetch,
): Promise<Mosaic> {
  const range = tileRange(bbox, zoom);
  const tiles = await fetchTiles(range, zoom, template, fetchImpl);
  const tileSize = tiles[0]!.png.width;
  const width = (range.maxX - range.minX + 1) * tileSize;
  const height = (range.maxY - range.minY + 1) * tileSize;
  const field: ElevationField = {
    elevation: new Float32Array(width * height),
    width,
    height,
  };
  for (const tile of tiles) {
    copyTileElevation(field, tile, {
      x: (tile.x - range.minX) * tileSize,
      y: (tile.y - range.minY) * tileSize,
    });
  }
  return { tileSize, width, height, elevation: field.elevation, range };
}

function bilinear(field: ElevationField, position: { x: number; y: number }): number {
  const { elevation, width, height } = field;
  const cx = Math.min(Math.max(position.x - 0.5, 0), width - 1);
  const cy = Math.min(Math.max(position.y - 0.5, 0), height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const top = elevation[y0 * width + x0]! * (1 - fx) + elevation[y0 * width + x1]! * fx;
  const bottom = elevation[y1 * width + x0]! * (1 - fx) + elevation[y1 * width + x1]! * fx;
  return top * (1 - fy) + bottom * fy;
}

function sampleMosaic(mosaic: Mosaic, lon: number, lat: number, zoom: number): number {
  const px = lonToTile(lon, zoom) * mosaic.tileSize - mosaic.range.minX * mosaic.tileSize;
  const py = latToTile(lat, zoom) * mosaic.tileSize - mosaic.range.minY * mosaic.tileSize;
  return bilinear(
    { elevation: mosaic.elevation, width: mosaic.width, height: mosaic.height },
    { x: px, y: py },
  );
}

interface GridSize {
  cols: number;
  rows: number;
}

function resolveGridSize(bbox: BBoxTuple, options: TerrainFetchOptions): GridSize {
  const midLat = (((bbox[1] + bbox[3]) / 2) * Math.PI) / 180;
  const width = (bbox[2] - bbox[0]) * KM_PER_DEGREE_LON * Math.cos(midLat);
  const height = (bbox[3] - bbox[1]) * METRES_PER_DEGREE_LAT;
  const scale = (options.size ?? DEFAULT_SIZE) / Math.max(width, height);
  const cols = options.cols ?? Math.max(2, Math.round(width * scale));
  const rows = options.rows ?? Math.max(2, Math.round(height * scale));
  return { cols, rows };
}

function minMax(heights: number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const value of heights) {
    if (value < min) {
      min = value;
    }
    if (value > max) {
      max = value;
    }
  }
  return { min, max };
}

/**
 * Fetch a terrain elevation grid for a bounding box from terrarium tiles.
 *
 * @param bbox Geographic bounds (tuple or object in degrees).
 * @param options Tile zoom, grid size, tile template, and fetch options.
 */
export async function fetchTerrainGrid(
  bbox: GeoBounds,
  options: TerrainFetchOptions = {},
): Promise<TerrainGrid> {
  const box = validatedBBox(bbox, 'fetchTerrainGrid()');
  const zoom = options.zoom ?? DEFAULT_ZOOM;
  const template = options.tileUrl ?? TERRARIUM_TILE_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const mosaic = await buildMosaic(box, zoom, template, fetchImpl);
  const { cols, rows } = resolveGridSize(box, options);
  const heights: number[] = new Array(cols * rows);
  const lonSpan = box[2] - box[0];
  const latSpan = box[3] - box[1];
  for (let row = 0; row < rows; row++) {
    const lat = box[3] - ((row + 0.5) / rows) * latSpan;
    for (let col = 0; col < cols; col++) {
      const lon = box[0] + ((col + 0.5) / cols) * lonSpan;
      heights[row * cols + col] = Math.round(sampleMosaic(mosaic, lon, lat, zoom));
    }
  }
  return { bbox: [box[0], box[1], box[2], box[3]], cols, rows, heights, ...minMax(heights) };
}
