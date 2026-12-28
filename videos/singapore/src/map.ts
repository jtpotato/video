/** @layout Shared basemap, MRT line tracks, and attribution layers for the singapore scenes */

import type { WithAttribution } from '@video/data';
import { type Frame, type LonLat, printStationStyle } from '@video/renderer';

import { maxwellBasemap, westBasemap } from './data/basemap.ts';
import {
  boonLay,
  cityHall,
  ewlPath,
  lineAttributions,
  marinaBay,
  nslPath,
  rafflesPlace,
  shentonWay,
  telPath,
} from './data/lines.ts';
import { ewlGreen, nslRed, paper, telBrown } from './theme.ts';

type Basemap = WithAttribution<Parameters<Frame['osm']>[0]>;

type StationLabel = {
  location: LonLat;
  name: string;
  code: string;
  color: string;
  labelOffset?: [number, number];
};

function drawLineStation(f: Frame, station: StationLabel): void {
  const { location, name, code, color, labelOffset } = station;
  f.station(location, name, {
    ...printStationStyle,
    color,
    code,
    radius: 9,
    ringWidth: 3.5,
    alpha: 0.95,
    labelOffset: labelOffset ?? [0, 40],
    labelStyle: {
      fontSize: 20,
      color: f.theme.muted,
      strokeColor: paper,
      strokeWidth: 4,
    },
  });
}

export function drawMaxwellBasemap(f: Frame): void {
  f.clear(f.theme.background);
  f.osm(maxwellBasemap, { variant: 'light' });
}

export function drawWestBasemap(f: Frame): void {
  f.clear(f.theme.background);
  f.osm(westBasemap, { variant: 'light' });
}

/** Highlight the North-South Line (red) with its downtown interchanges. */
export function drawNsl(f: Frame): void {
  f.track(nslPath, {
    color: nslRed,
    width: 12,
    casing: { color: '#ffffff', width: 18 },
  });
  drawLineStation(f, { location: cityHall, name: 'City Hall', code: 'NS25', color: nslRed });
  drawLineStation(f, {
    location: rafflesPlace,
    name: 'Raffles Place',
    code: 'NS26',
    color: nslRed,
  });
}

/** Highlight the Thomson-East Coast Line (brown) with its downtown stations. */
export function drawTel(f: Frame): void {
  f.track(telPath, {
    color: telBrown,
    width: 12,
    casing: { color: '#ffffff', width: 18 },
  });
  drawLineStation(f, {
    location: shentonWay,
    name: 'Shenton Way',
    code: 'TE19',
    color: telBrown,
  });
  drawLineStation(f, {
    location: marinaBay,
    name: 'Marina Bay',
    code: 'TE20',
    color: telBrown,
    labelOffset: [-115, 44],
  });
}

/** Highlight the East-West Line (green) with Boon Lay beyond Pioneer. */
export function drawEwl(f: Frame): void {
  f.track(ewlPath, {
    color: ewlGreen,
    width: 12,
    casing: { color: '#ffffff', width: 18 },
  });
  drawLineStation(f, { location: boonLay, name: 'Boon Lay', code: 'EW27', color: ewlGreen });
}

export function drawAttributions(f: Frame, basemap: Basemap): void {
  f.attribution(...basemap.attribution, ...lineAttributions);
}
