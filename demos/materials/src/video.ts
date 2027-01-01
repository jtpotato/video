/** @layout Demo: materials — PBR metal, rough ceramic and painted card on a plinth under a moving key light */

import {
  box,
  componentsFor,
  cylinder,
  defineScene,
  filmLook,
  type Frame,
  type MaterialLight,
  type MaterialObject,
  materials,
  type MaterialSpec,
  plane,
  type RasterPixels,
  sphere,
  timeline,
  video,
} from '@video/renderer';

import { design } from './design.ts';

const WIDTH = 1920;
const HEIGHT = 1080;
const cues = timeline({ open: 0, sweep: 1.2, close: 7.2 });
const DURATION = cues.end(0.8);

const NORMAL_SIZE = 256;
const OCTAVE_PERIODS = [8, 16, 32] as const;

function lattice(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function periodicNoise(x: number, y: number, period: number): number {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const tx = x - fx;
  const ty = y - fy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const wrap = (v: number): number => ((v % period) + period) % period;
  const x0 = wrap(fx);
  const x1 = wrap(fx + 1);
  const y0 = wrap(fy);
  const y1 = wrap(fy + 1);
  const top = lattice(x0, y0) * (1 - sx) + lattice(x1, y0) * sx;
  const bottom = lattice(x0, y1) * (1 - sx) + lattice(x1, y1) * sx;
  return top * (1 - sy) + bottom * sy;
}

function heightAt(x: number, y: number): number {
  let height = 0;
  let amplitude = 0.5;
  for (const period of OCTAVE_PERIODS) {
    height +=
      periodicNoise((x / NORMAL_SIZE) * period, (y / NORMAL_SIZE) * period, period) * amplitude;
    amplitude *= 0.5;
  }
  return height;
}

function normalMap(): RasterPixels {
  const data = new Uint8ClampedArray(NORMAL_SIZE * NORMAL_SIZE * 4);
  const at = (x: number, y: number): number =>
    heightAt((x + NORMAL_SIZE) % NORMAL_SIZE, (y + NORMAL_SIZE) % NORMAL_SIZE);
  for (let y = 0; y < NORMAL_SIZE; y++) {
    for (let x = 0; x < NORMAL_SIZE; x++) {
      const dx = at(x + 1, y) - at(x - 1, y);
      const dy = at(x, y + 1) - at(x, y - 1);
      const nx = -dx * 9;
      const ny = -dy * 9;
      const nz = 1;
      const length = Math.hypot(nx, ny, nz);
      const offset = (y * NORMAL_SIZE + x) * 4;
      data[offset] = (nx / length) * 127.5 + 127.5;
      data[offset + 1] = (ny / length) * 127.5 + 127.5;
      data[offset + 2] = (nz / length) * 127.5 + 127.5;
      data[offset + 3] = 255;
    }
  }
  return { width: NORMAL_SIZE, height: NORMAL_SIZE, data };
}

const WOVEN = normalMap();

const FLOOR = plane({ width: 40, height: 40 });
const PLINTH = box({ width: 6.6, height: 0.34, depth: 2.8 });
const SPHERE = sphere({ radius: 1, widthSegments: 64, heightSegments: 48 });
const CARD = box({ width: 1.3, height: 1.75, depth: 0.16 });
const CYLINDER = cylinder({ radiusTop: 0.42, radiusBottom: 0.42, height: 1.35, segments: 64 });

const METAL: MaterialSpec = { colour: 'plate', roughness: 0.16, metalness: 1 };
const CERAMIC: MaterialSpec = {
  colour: 'land',
  roughness: 0.86,
  metalness: 0,
  normalMap: WOVEN,
  normalStrength: 0.35,
  uvScale: 5,
};
const PAINTED: MaterialSpec = {
  colour: 'accent',
  roughness: 0.42,
  metalness: 0,
  normalMap: WOVEN,
  normalStrength: 0.5,
  uvScale: 2,
};
const RIM: MaterialSpec = { colour: 'emphasis', roughness: 0.28, metalness: 0.9 };

const OBJECTS: readonly MaterialObject[] = [
  { geometry: FLOOR, material: { colour: 'water', roughness: 0.5, metalness: 0.1 } },
  {
    geometry: PLINTH,
    material: { colour: 'plateTint', roughness: 0.72, metalness: 0 },
    transform: { translate: [0, 0.17, 0] },
  },
  {
    geometry: SPHERE,
    material: METAL,
    transform: { translate: [-2.2, 1.3, 0.05], rotate: [0, 0.4, 0] },
  },
  {
    geometry: SPHERE,
    material: CERAMIC,
    transform: { translate: [-0.1, 1.16, 0.2] },
  },
  {
    geometry: CARD,
    material: PAINTED,
    transform: { translate: [1.5, 1.22, 0.1], rotate: [0, 0.34, 0.02] },
  },
  {
    geometry: CYLINDER,
    material: RIM,
    transform: { translate: [2.75, 1.02, -0.45], rotate: [0, 0.3, 0] },
  },
];

function lightsAt(f: Frame): readonly MaterialLight[] {
  const sweep = f.time * 0.62;
  const keyAngle = -0.5 + sweep;
  const orbit = 0.4 + f.time * 0.55;
  return [
    {
      kind: 'directional',
      direction: [-0.62 + Math.sin(keyAngle) * 0.75, -0.82, -0.5 + Math.cos(keyAngle) * 0.3],
      colour: 'land',
      intensity: 1.3,
    },
    {
      kind: 'point',
      position: [Math.cos(orbit) * 4.6, 3.4, Math.sin(orbit) * 3.6 + 1.2],
      colour: 'context',
      intensity: 10,
    },
    {
      kind: 'point',
      position: [-3.8, 1.8, -2.6],
      colour: 'emphasis',
      intensity: 8,
    },
  ];
}

function backdrop(f: Frame): void {
  const gradient = f.ctx.createRadialGradient(960, 470, 60, 960, 520, 1180);
  gradient.addColorStop(0, design.colour.role.plateTint);
  gradient.addColorStop(0.55, design.colour.role.water);
  gradient.addColorStop(1, design.colour.role.canvas);
  f.ctx.save();
  f.ctx.fillStyle = gradient;
  f.ctx.fillRect(0, 0, f.width, f.height);
  f.ctx.restore();
}

const kit = componentsFor(design);

function overlay(f: Frame): void {
  const alpha = f.tween(cues.open, 0.9) * (1 - f.tween(cues.close, 0.7));
  f.withAlpha(alpha, () => {
    kit.titleBlock({ title: 'Physically based materials', at: [96, 84], scale: 0.72 })(f);
    kit.textLabel({
      text: 'COOK-TORRANCE GGX · METAL · CERAMIC · PAINTED CARD',
      at: [102, 196],
      style: { ...design.type.role.label, fontSize: 22, align: 'left', baseline: 'top' },
    })(f);
  });
}

export default defineScene({
  name: 'materials',
  build: () =>
    video({
      name: 'materials',
      design,
      width: WIDTH,
      height: HEIGHT,
      duration: DURATION,
      markers: cues,
      look: filmLook(),
      render: [
        backdrop,
        materials({
          design,
          camera: {
            position: [0, 2.15, 8.4],
            target: [0, 0.98, 0],
            fov: 34,
          },
          lights: lightsAt,
          objects: OBJECTS,
          environment: { sky: 'border', ground: 'canvas', intensity: 0.5 },
        }),
        overlay,
      ],
    }),
});
