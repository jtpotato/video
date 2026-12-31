/** @layout Pure map layer builders, baked basemap plate, and shared stops for the singapore scenes */

import {
  type Camera,
  cameraForBounds,
  createBakedBasemap,
  type Draw,
  type LonLat,
  type LonLatBounds,
  screenToWorld,
  type Size,
  stationStop,
  transitLine,
  worldToLonLat,
} from '@video/renderer';

import type { MaxwellBasemap, WestBasemap } from './data/basemap.ts';
import type { SingaporeLines } from './data/lines.ts';
import { design } from './design.ts';
import { basemapOptions, codeStyle, ewlGreen, nslRed, stationStyle, telBrown } from './theme.ts';

const VIEWPORT: Size = { width: 1920, height: 1080 };
const PLATE_MARGIN = 0.03;
const lineLabelStyle = { fontSize: 24, color: design.colour.role.ink, strokeWidth: 4 };
const stopLabelOptions = design.components.label;
const stationOverride = {
  radius: stationStyle.radius,
  fill: stationStyle.fill,
  dotColor: stationStyle.dotColor,
  ringWidth: stationStyle.ringWidth,
  codeStyle,
};
const CORNERS: readonly [number, number][] = [
  [0, 0],
  [VIEWPORT.width, 0],
  [VIEWPORT.width, VIEWPORT.height],
  [0, VIEWPORT.height],
];

export interface PlateSpec {
  bounds: LonLatBounds;
  zoom: number;
}

export function cameraAtBounds(bounds: LonLatBounds, padding: number): Camera {
  return cameraForBounds(bounds, VIEWPORT, padding);
}

export function plateFor(cameras: readonly Camera[]): PlateSpec {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  let zoom = 0;
  for (const camera of cameras) {
    zoom = Math.max(zoom, camera.zoom);
    for (const corner of CORNERS) {
      const [lon, lat]: LonLat = worldToLonLat(screenToWorld(corner, camera, VIEWPORT));
      west = Math.min(west, lon);
      south = Math.min(south, lat);
      east = Math.max(east, lon);
      north = Math.max(north, lat);
    }
  }
  const padX = (east - west) * PLATE_MARGIN;
  const padY = (north - south) * PLATE_MARGIN;
  return {
    bounds: { west: west - padX, south: south - padY, east: east + padX, north: north + padY },
    zoom,
  };
}

export function pioneerStop(referenceZoom: number): ReturnType<typeof stationStop> {
  return stationStop({
    code: 'EW28',
    color: ewlGreen,
    codeStyle,
    mode: 'world',
    referenceZoom,
    label: { primary: 'Pioneer', secondary: 'Pioneer MRT · EW28' },
    labelOffset: [0, -150],
    labelSpace: 'map',
    labelOptions: stopLabelOptions,
  });
}

function basemapPlate(basemap: MaxwellBasemap | WestBasemap, plate: PlateSpec): Draw {
  return createBakedBasemap(plate.bounds, basemap, {
    ...basemapOptions,
    targetZoom: plate.zoom,
    oversample: 1.5,
    missingPlatform: 'silent',
  });
}

export function createMaxwellLayers({
  basemap,
  lines,
  plate,
}: {
  basemap: MaxwellBasemap;
  lines: SingaporeLines;
  plate: PlateSpec;
}): { basemap: Draw; nsl: Draw; tel: Draw } {
  return {
    basemap: basemapPlate(basemap, plate),
    nsl: transitLine({
      points: lines.nslPath,
      color: nslRed,
      width: design.components.track.width,
      casing: design.components.track.casing,
      stationStyle: stationOverride,
      labelStyle: lineLabelStyle,
      stations: [
        { at: lines.cityHall, label: 'City Hall', code: 'NS25' },
        { at: lines.rafflesPlace, label: 'Raffles Place', code: 'NS26' },
      ],
    }),
    tel: transitLine({
      points: lines.telPath,
      color: telBrown,
      width: design.components.track.width,
      casing: design.components.track.casing,
      stationStyle: stationOverride,
      labelStyle: lineLabelStyle,
      stations: [
        { at: lines.shentonWay, label: 'Shenton Way', code: 'TE19' },
        { at: lines.marinaBay, label: 'Marina Bay', code: 'TE20' },
      ],
    }),
  };
}

export function createWestLayers({
  basemap,
  lines,
  plate,
}: {
  basemap: WestBasemap;
  lines: SingaporeLines;
  plate: PlateSpec;
}): { basemap: Draw; ewl: Draw } {
  return {
    basemap: basemapPlate(basemap, plate),
    ewl: transitLine({
      points: lines.ewlPath,
      color: ewlGreen,
      width: design.components.track.width,
      casing: design.components.track.casing,
      stationStyle: stationOverride,
      labelStyle: lineLabelStyle,
      stations: [{ at: lines.boonLay, label: 'Boon Lay', code: 'EW27' }],
    }),
  };
}
