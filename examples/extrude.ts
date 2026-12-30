/** @layout Example: extruded 3D city blocks and a landmark prism over a camera3d orbit */

import { extrude, prism, progress, text, timeline, video } from '@video/renderer';

export const title = 'Extruded buildings';
export const summary =
  'prism and extrude raise lit 3D solids from footprints over a camera3d orbit, staggered by rise timing.';

const CENTER: [number, number] = [144.9631, -37.8136];
const METRES_LAT = 110574;
const METRES_LON = 111320 * Math.cos((CENTER[1] * Math.PI) / 180);
const PALETTE = ['#58d5ff', '#4e9bff', '#7c6bff', '#ff6b8b', '#ffcf5c'];

interface Building {
  footprint: [number, number][];
  height: number;
  fill: string;
}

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

function cityBuildings(): Building[] {
  const buildings: Building[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 6; col++) {
      const x = (col - 2.5) * 150;
      const y = (row - 2) * 150;
      const core = Math.max(0, 1 - Math.hypot(x, y) / 520) ** 1.4;
      buildings.push({
        footprint: block(x, y, 74, 62),
        height: 16 + 150 * core + ((row * 7 + col * 13) % 5) * 7,
        fill: PALETTE[row]!,
      });
    }
  }
  return buildings;
}

const BUILDINGS = cityBuildings();
const TOWER = block(0, 0, 52, 52);
const cues = timeline({ intro: 0, rise: 0.4, tower: 2.0, orbit: 2.8, outro: 3.8 });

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
    [0, { lon: CENTER[0], lat: CENTER[1], zoom: 5200, pitch: 30, heading: -34, fov: 42 }],
    ['rise', { zoom: 5900, pitch: 40, heading: -16 }],
    ['tower', { zoom: 5600, pitch: 49, heading: 8 }],
    ['orbit', { zoom: 5200, pitch: 56, heading: 30 }],
    ['outro', { zoom: 4500, pitch: 60, heading: 46 }],
  ],
  render: [
    (f) => f.clear(),
    extrude(BUILDINGS, {
      rise: { at: 'rise', duration: 1.2, stagger: 0.045 },
      lineWidth: 1.2,
      lighting: 0.45,
    }),
    prism(TOWER, {
      height: 230,
      fill: '#ffcf5c',
      at: 'tower',
      progress: progress('tower', 0.9),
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
