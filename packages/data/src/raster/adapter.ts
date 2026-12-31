/** @layout Adapter: stitch NASA GIBS WMTS tiles into one encoded geo-raster */

import type { RasterImage } from '@video/renderer';

import type { Adapter, AdapterContext } from '../adapters/types.ts';
import { isBbox } from '../adapters/validate.ts';
import { type BBoxTuple } from '../bounds.ts';
import type { CacheParams } from '../cache.ts';
import {
  GIBS_ENDPOINT,
  gibsAttribution,
  type GibsGrid,
  gibsGrid,
  type GibsLayer,
  gibsLayer,
  gibsTiles,
  gibsTileUrl,
} from './gibs.ts';
import { decodePng, encodePng, type PngImage } from './png.ts';

export interface RasterData extends RasterImage {
  layer: string;
  date?: string;
  zoom: number;
  tiles: number;
}

interface DecodedTile extends PngImage {
  x: number;
  y: number;
}

interface RasterRequest {
  layer: GibsLayer;
  date?: string;
  bbox: BBoxTuple;
  zoom: number;
  endpoint: string;
}

export function rasterRequest(params: CacheParams): RasterRequest {
  if (!isBbox(params['bbox'])) {
    throw new Error('GIBS raster adapter requires a bbox param');
  }
  const layer = gibsLayer(String(params['layer'] ?? ''));
  const zoom = Number(params['zoom']);
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > layer.maxZoom) {
    throw new Error(`GIBS zoom must be an integer between 0 and ${layer.maxZoom}`);
  }
  const request: RasterRequest = {
    layer,
    bbox: params['bbox'],
    zoom,
    endpoint: typeof params['endpoint'] === 'string' ? params['endpoint'] : GIBS_ENDPOINT,
  };
  const date = params['date'];
  if (typeof date === 'string') {
    request.date = date;
  }
  return request;
}

function isImageBytes(bytes: Uint8Array, layer: GibsLayer): boolean {
  if (layer.extension === 'png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  return bytes[0] === 0xff && bytes[1] === 0xd8;
}

async function fetchTile(
  request: RasterRequest,
  tile: { zoom: number; row: number; col: number },
  ctx: AdapterContext,
): Promise<Uint8Array> {
  const url = gibsTileUrl(request.layer, {
    date: request.date,
    zoom: tile.zoom,
    row: tile.row,
    col: tile.col,
    endpoint: request.endpoint,
  });
  const fetchImpl = ctx.fetchImpl ?? fetch;
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(
      `NASA GIBS tile request failed (${response.status}) for ${request.layer.id} at zoom ${tile.zoom} row ${tile.row} col ${tile.col}: ${url}`,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!isImageBytes(bytes, request.layer)) {
    throw new Error(
      `NASA GIBS returned non-image data for ${request.layer.id} (${url}); check the layer date "${request.date ?? 'default'}"`,
    );
  }
  return bytes;
}

async function pool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await worker(item);
    }
  });
  await Promise.all(runners);
}

type TileBytes = { zoom: number; row: number; col: number; x: number; y: number };

async function decodeTile(bytes: Uint8Array, layer: GibsLayer): Promise<PngImage> {
  const pngBytes = layer.extension === 'png' ? bytes : await new Bun.Image(bytes).png().bytes();
  return await decodePng(pngBytes);
}

function blitTile(target: Uint8Array, targetWidth: number, tile: DecodedTile): void {
  const rowBytes = tile.width * 4;
  for (let row = 0; row < tile.height; row++) {
    const offset = ((tile.y + row) * targetWidth + tile.x) * 4;
    target.set(tile.data.subarray(row * rowBytes, (row + 1) * rowBytes), offset);
  }
}

async function encodeRaster(
  layer: GibsLayer,
  width: number,
  height: number,
  pixels: Uint8Array,
): Promise<Uint8Array> {
  const png = await encodePng(width, height, pixels);
  if (layer.output === 'png') {
    return png;
  }
  return new Bun.Image(png).jpeg({ quality: 92 }).bytes();
}

async function stitchRaster(
  request: RasterRequest,
  grid: GibsGrid,
  tiles: TileBytes[],
  ctx: AdapterContext,
): Promise<RasterData> {
  const collected = new Map<string, Uint8Array>();
  await pool(tiles, 4, async (tile) => {
    const key = `${tile.zoom}/${tile.row}/${tile.col}`;
    collected.set(key, await fetchTile(request, tile, ctx));
  });
  const pixels = new Uint8Array(grid.width * grid.height * 4);
  for (const tile of tiles) {
    const bytes = collected.get(`${tile.zoom}/${tile.row}/${tile.col}`)!;
    const image = await decodeTile(bytes, request.layer);
    blitTile(pixels, grid.width, { ...image, x: tile.x, y: tile.y });
  }
  const encoded = await encodeRaster(request.layer, grid.width, grid.height, pixels);
  const mime = request.layer.output === 'png' ? 'image/png' : 'image/jpeg';
  const payload: RasterData = {
    width: grid.width,
    height: grid.height,
    bounds: grid.bounds,
    projection: 'equirectangular',
    src: `data:${mime};base64,${Buffer.from(encoded).toString('base64')}`,
    layer: request.layer.id,
    zoom: request.zoom,
    tiles: tiles.length,
  };
  if (request.date !== undefined) {
    payload.date = request.date;
  }
  return payload;
}

function hasRasterShape(data: Partial<RasterData>): boolean {
  const image = typeof data.src === 'string' && data.src.startsWith('data:image/');
  const size = typeof data.width === 'number' && typeof data.height === 'number';
  return image && size && Array.isArray(data.bounds) && data.bounds.length === 4;
}

function isRasterData(value: unknown, params: CacheParams): value is RasterData {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const data = value as Partial<RasterData>;
  return hasRasterShape(data) && data.layer === params['layer'] && data.zoom === params['zoom'];
}

async function adaptRaster(params: CacheParams, ctx: AdapterContext): Promise<RasterData> {
  const request = rasterRequest(params);
  const grid = gibsGrid(request.bbox, request.zoom);
  const tiles = gibsTiles(grid);
  return stitchRaster(request, grid, tiles, ctx);
}

export const gibsRasterAdapter: Adapter = {
  kind: 'NASA GIBS raster',
  slug: 'raster',
  attribution: [gibsAttribution(gibsLayer('VIIRS_Black_Marble'))],
  validate: isRasterData,
  adapt: adaptRaster,
};
