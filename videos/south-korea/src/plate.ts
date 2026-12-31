/** @layout Cached world-space plates, view-union bounds, and screen-space blits */

import {
  type BakedOsmBasemap,
  bakeOsmBasemap,
  basemapLayer,
  type BBox,
  type Camera,
  createOffscreenSurface,
  type Draw,
  Frame,
  isAttributed,
  lonLatToWorld,
  type Size,
  type Vec2,
  type WorldMapData,
  worldToLonLat,
} from '@video/renderer';

import { VIEWPORT } from './camera.ts';
import type { BasemapData } from './data/basemap.ts';
import { basemapOptions } from './theme.ts';

export interface WorldPlate {
  image: CanvasImageSource;
  at: Vec2;
  size: Size;
}

function blitPlate(frame: Frame, plate: WorldPlate, camera: Camera): void {
  if (camera.rotation !== 0) {
    frame.worldImage(plate.image, plate.at, plate.size, camera);
    return;
  }
  const [x, y] = frame.worldToScreen(plate.at, camera);
  frame.image(plate.image, [x, y], {
    width: plate.size.width * camera.zoom,
    height: plate.size.height * camera.zoom,
  });
}

export function drawPlate(frame: Frame, plate: WorldPlate, alpha = 1): void {
  const camera = frame.camera;
  if (alpha >= 1) {
    blitPlate(frame, plate, camera);
    return;
  }
  frame.withAlpha(alpha, () => blitPlate(frame, plate, camera));
}

export function viewUnion(cameras: readonly Camera[], margin = 1.06): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const camera of cameras) {
    const halfW = VIEWPORT.width / 2 / camera.zoom;
    const halfH = VIEWPORT.height / 2 / camera.zoom;
    minX = Math.min(minX, camera.x - halfW);
    maxX = Math.max(maxX, camera.x + halfW);
    minY = Math.min(minY, camera.y - halfH);
    maxY = Math.max(maxY, camera.y + halfH);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const halfW = ((maxX - minX) / 2) * margin;
  const halfH = ((maxY - minY) / 2) * margin;
  const [west, north] = worldToLonLat([cx - halfW, cy - halfH]);
  const [east, south] = worldToLonLat([cx + halfW, cy + halfH]);
  return [west, south, east, north];
}

export function maxZoom(cameras: readonly Camera[]): number {
  return cameras.reduce((peak, camera) => Math.max(peak, camera.zoom), 0);
}

function worldExtent(region: BBox): { minX: number; minY: number; width: number; height: number } {
  const [minX, maxY] = lonLatToWorld([region[0], region[1]]);
  const [maxX, minY] = lonLatToWorld([region[2], region[3]]);
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}

export function createBasemapPlate(
  data: BasemapData,
  cameras: readonly Camera[],
  zoom: number,
): Draw {
  const region = viewUnion(cameras);
  const extent = worldExtent(region);
  const width = Math.max(1, Math.round(extent.width * zoom));
  let plate: BakedOsmBasemap | null | undefined;
  let fallback: Draw | undefined;
  return (frame: Frame): void => {
    if (isAttributed(data)) {
      frame.credit(data);
    }
    if (plate === undefined) {
      plate =
        bakeOsmBasemap(region, data, { ...basemapOptions, width, viewport: VIEWPORT }) ?? null;
      fallback = plate === null ? basemapLayer(data, basemapOptions) : undefined;
    }
    if (plate) {
      drawPlate(frame, plate);
      return;
    }
    fallback?.(frame);
  };
}

export interface WorldPlateColors {
  land: string;
  border: string;
}

export function bakeWorldPlate(
  world: WorldMapData,
  region: BBox,
  zoom: number,
  colors: WorldPlateColors,
): WorldPlate | undefined {
  const extent = worldExtent(region);
  const width = Math.max(1, Math.round(extent.width * zoom));
  const height = Math.max(1, Math.round(extent.height * zoom));
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  const camera: Camera = {
    x: extent.minX + extent.width / 2,
    y: extent.minY + extent.height / 2,
    zoom: width / extent.width,
    rotation: 0,
  };
  const frame = new Frame(surface.ctx, { width, height, time: 0, camera });
  frame.geo(world.land ?? world.countries, { fill: colors.land, cull: false });
  frame.geo(world.borders, { stroke: colors.border, lineWidth: 1.3, alpha: 0.85, cull: false });
  return {
    image: surface.canvas,
    at: [extent.minX, extent.minY],
    size: { width: extent.width, height: extent.height },
  };
}
