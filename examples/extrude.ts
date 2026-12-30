/** @layout Example: GeoJSON building footprints extruded to 3D over an orbiting camera3d */

import {
  extrude,
  type GeoJSON,
  type GeoJSONFeature,
  mix,
  prism,
  progress,
  text,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Extruded buildings';
export const summary =
  'extrude() raises GeoJSON building footprints to lit 3D solids with sun lighting, window facades, shadows, per-feature wall colours, and distance fog while prism() grows a landmark bar over a camera3d orbit.';

const CENTER: [number, number] = [144.9631, -37.8136];
const METRES_LAT = 110574;
const METRES_LON = 111320 * Math.cos((CENTER[1] * Math.PI) / 180);
const PALETTE = ['#58d5ff', '#4e9bff', '#7c6bff', '#ff6b8b', '#ffcf5c'];

function toLonLat([x, y]: [number, number]): [number, number] {
  return [CENTER[0] + x / METRES_LON, CENTER[1] + y / METRES_LAT];
}

function block(x: number, y: number, width: number, depth: number): [number, number][] {
  return [
    toLonLat([x - width / 2, y - depth / 2]),
    toLonLat([x + width / 2, y - depth / 2]),
    toLonLat([x + width / 2, y + depth / 2]),
    toLonLat([x - width / 2, y + depth / 2]),
  ];
}

function building(ring: [number, number][], properties: Record<string, unknown>): GeoJSONFeature {
  return {
    type: 'Feature',
    properties,
    geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]!]] },
  };
}

function cityData(): GeoJSON {
  const features: GeoJSONFeature[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 6; col++) {
      const x = (col - 2.5) * 150;
      const y = (row - 2) * 150;
      const core = Math.max(0, 1 - Math.hypot(x, y) / 520) ** 1.4;
      const height = 18 + 150 * core + ((row * 7 + col * 13) % 5) * 8;
      const properties: Record<string, unknown> = { tone: row, height: `${Math.round(height)} m` };
      if ((row + col) % 3 === 1) {
        properties['building:levels'] = String(Math.round(height / 3.2));
        delete properties.height;
      }
      if ((row + col) % 5 === 2) {
        properties.tags = { height };
        delete properties.height;
      }
      features.push(building(block(x, y, 74, 62), properties));
    }
  }
  return { type: 'FeatureCollection', features };
}

const CITY = cityData();
const TOWER = block(0, 0, 52, 52);
const cues = timeline({ intro: 0, rise: 0.4, tower: 1.9, orbit: 2.8, outro: 3.8 });

export default video({
  name: 'extrude',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(1.2),
  theme: {
    background: '#070d1a',
    accent: '#58d5ff',
    grid: '#1b2a45',
  },
  camera3d: [
    [0, { lon: CENTER[0], lat: CENTER[1], zoom: 5000, pitch: 30, heading: -34, fov: 42 }],
    ['rise', { zoom: 5600, pitch: 40, heading: -16 }],
    ['tower', { zoom: 5400, pitch: 49, heading: 8 }],
    ['orbit', { zoom: 5000, pitch: 56, heading: 30 }],
    ['outro', { zoom: 4500, pitch: 60, heading: 46 }],
  ],
  render: [
    (f) => f.clear(),
    extrude(CITY, {
      roof: (feature) => PALETTE[Number(feature.properties?.tone ?? 0) % PALETTE.length]!,
      wall: (feature) => PALETTE[(Number(feature.properties?.tone ?? 0) + 2) % PALETTE.length]!,
      shadows: { azimuth: 315, elevation: 38, alpha: 0.32, blur: 2 },
      fog: { color: '#0d1830', near: 600, far: 1700, strength: 0.85 },
      lighting: { sunHeading: 315, sunElevation: 30, sun: '#ffcf96', sky: '#7fa2d8' },
      facade: { floorHeight: 3.5, bayWidth: 3.5, glass: '#16243a', litAmount: 0.12 },
      lineWidth: 1.1,
    }),
    prism({
      base: TOWER,
      height: mix(30, 230, progress('tower', 1)),
      roof: '#ffcf5c',
      shadows: false,
      at: 'tower',
      enter: 'fade',
    }),
    text('CITY RISING', {
      x: 56,
      y: 84,
      size: 40,
      weight: 700,
      color: '#f4f7ff',
      align: 'left',
      at: 'intro',
      enter: 'fade',
    }),
  ],
});
