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

function normalMap(): RasterPixels {
  const data = new Uint8ClampedArray(NORMAL_SIZE * NORMAL_SIZE * 4);
  const heightAt = (x: number, y: number): number =>
    Math.sin((x / NORMAL_SIZE) * Math.PI * 12) * 0.5 +
    Math.sin((y / NORMAL_SIZE) * Math.PI * 9 + Math.sin(x * 0.11) * 1.4) * 0.5;
  for (let y = 0; y < NORMAL_SIZE; y++) {
    for (let x = 0; x < NORMAL_SIZE; x++) {
      const dx = heightAt(x + 1, y) - heightAt(x - 1, y);
      const dy = heightAt(x, y + 1) - heightAt(x, y - 1);
      const nx = -dx * 1.6;
      const ny = -dy * 1.6;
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
  normalStrength: 0.55,
  uvScale: 3,
};
const PAINTED: MaterialSpec = {
  colour: 'accent',
  roughness: 0.42,
  metalness: 0,
  normalMap: WOVEN,
  normalStrength: 0.3,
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
    transform: { translate: [-1.9, 1.3, 0.05], rotate: [0, 0.4, 0] },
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
      intensity: 2.6,
    },
    {
      kind: 'point',
      position: [Math.cos(orbit) * 4.6, 3.4, Math.sin(orbit) * 3.6 + 1.2],
      colour: 'context',
      intensity: 22,
    },
    {
      kind: 'point',
      position: [-3.8, 1.8, -2.6],
      colour: 'emphasis',
      intensity: 12,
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
