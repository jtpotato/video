/** @layout Demo: Earth at night — NASA Black Marble night lights and Blue Marble day on the real terminator */

import {
  attachAttribution,
  datasets,
  type GibsRaster,
  gibsRasterSpec,
  type WithAttribution,
} from '@video/data';
import {
  createOffscreenSurface,
  defineScene,
  demoKit,
  demoTheme,
  earth,
  type EarthSunClock,
  filmLook,
  type Frame,
  type LoadedRaster,
  loadRaster,
  printDesign,
  timeline,
  titleBlock,
  video,
} from '@video/renderer';

import { PUSH_LENS, pushShot } from './camera.ts';
import { createCityLabels, drawChip, tagRect } from './labels.ts';

const WIDTH = 1920;
const HEIGHT = 1080;

const data = datasets(import.meta.url);
const nightDataset = data.define(gibsRasterSpec({ layer: 'VIIRS_Black_Marble', width: 8192 }));
const dayDataset = data.define(
  gibsRasterSpec({ layer: 'BlueMarble_ShadedRelief_Bathymetry', width: 8192 }),
);
const placesDataset = data.places({ minPopulation: 200_000 });

async function rasterFor(raster: WithAttribution<GibsRaster>): Promise<LoadedRaster> {
  const loaded = await loadRaster({
    width: raster.width,
    height: raster.height,
    bounds: [-180, -90, 180, 90],
    src: raster.source,
  });
  return attachAttribution(loaded, raster.attribution);
}

const cues = timeline({
  intro: 0,
  title: 0.25,
  dusk: 2.2,
  orbit: 6.2,
  labels: 7.4,
  push: 11.4,
  card: 14.2,
  outro: 15.8,
});
const DURATION = cues.end(0.8);

const SHOT_CUES = {
  intro: cues.intro,
  orbit: cues.orbit,
  push: cues.push,
  card: cues.card,
  end: DURATION,
};

const SUN: EarthSunClock = { at: '2026-12-30T07:30:00Z', speed: 3000 };

const { palette, fonts, type: typeScale } = demoKit;

const CREDIT_STYLE = {
  position: 'bottom-right' as const,
  margin: 36,
  fontSize: 24,
  color: palette.muted,
  outlineWidth: 0,
  showLicence: false,
};

const LOOK = filmLook({ lens: PUSH_LENS });

interface Star {
  x: number;
  y: number;
  r: number;
  a: number;
  color: string;
}

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeStars(count: number): Star[] {
  const random = seeded(173);
  const tints = ['#e8f0ff', '#ffffff', '#ffe8c8', '#c8dcff'];
  const stars: Star[] = [];
  for (let index = 0; index < count; index++) {
    stars.push({
      x: random() * WIDTH,
      y: random() * HEIGHT,
      r: 0.5 + random() * random() * 1.9,
      a: 0.12 + random() * random() * 0.75,
      color: tints[Math.floor(random() * tints.length)]!,
    });
  }
  return stars;
}

const STARS = makeStars(560);

let spaceLayer: { width: number; height: number; canvas: CanvasImageSource } | undefined;

function paintSpace(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#020308';
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(1140, 520, 120, 1140, 520, 1020);
  glow.addColorStop(0, 'rgba(22, 42, 88, 0.6)');
  glow.addColorStop(0.45, 'rgba(9, 18, 40, 0.38)');
  glow.addColorStop(1, 'rgba(2, 3, 8, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  for (const star of STARS) {
    ctx.globalAlpha = star.a;
    ctx.fillStyle = star.color;
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawSpace(f: Frame): void {
  if (!spaceLayer || spaceLayer.width !== f.width || spaceLayer.height !== f.height) {
    const surface = createOffscreenSurface(f.width, f.height);
    if (surface) {
      paintSpace(surface.ctx, f.width, f.height);
      spaceLayer = { width: f.width, height: f.height, canvas: surface.canvas };
    }
  }
  if (spaceLayer) {
    f.ctx.save();
    f.ctx.globalCompositeOperation = 'copy';
    f.ctx.drawImage(spaceLayer.canvas, 0, 0);
    f.ctx.restore();
    return;
  }
  paintSpace(f.ctx, f.width, f.height);
}

interface Scrim {
  width: number;
  height: number;
  canvas: CanvasImageSource;
}

let leftScrim: Scrim | undefined;
let bottomScrim: Scrim | undefined;

function scrimSurface(
  cached: Scrim | undefined,
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D) => void,
): Scrim | undefined {
  if (cached && cached.width === width && cached.height === height) {
    return cached;
  }
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  paint(surface.ctx);
  return { width, height, canvas: surface.canvas };
}

function drawScrim(f: Frame, scrim: Scrim | undefined, at: [number, number], alpha: number): void {
  if (!scrim) {
    return;
  }
  f.ctx.save();
  f.ctx.globalAlpha = alpha;
  f.ctx.drawImage(scrim.canvas, at[0], at[1]);
  f.ctx.restore();
}

function scrimLeft(f: Frame, alpha: number): void {
  leftScrim = scrimSurface(leftScrim, 820, f.height, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, 820, 0);
    gradient.addColorStop(0, 'rgba(3, 5, 11, 0.9)');
    gradient.addColorStop(0.6, 'rgba(3, 5, 11, 0.48)');
    gradient.addColorStop(1, 'rgba(3, 5, 11, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 820, f.height);
  });
  drawScrim(f, leftScrim, [0, 0], alpha);
}

function drawOpening(f: Frame): void {
  const enter = f.tween(cues.title, 0.9);
  const exit = 1 - f.tween(cues.orbit, 0.7);
  const alpha = Math.min(enter, exit);
  if (alpha <= 0.005) {
    return;
  }
  scrimLeft(f, alpha);
  titleBlock(f, 'Earth at night', 'NASA Black Marble · VIIRS city lights', {
    x: 96,
    y: 268,
    titleSize: 96,
    subtitleSize: 32,
    alpha,
  });
}

function drawCaption(f: Frame): void {
  const alpha = f.tween(cues.dusk, 0.8) * (1 - f.tween(cues.push, 0.7));
  if (alpha <= 0.005) {
    return;
  }
  f.withAlpha(alpha, () => {
    f.text('THE TERMINATOR, 30 DECEMBER 2026', 100, 934, {
      font: fonts.mono,
      size: typeScale.label,
      color: palette.accent,
      letterSpacing: 3,
      align: 'left',
    });
    f.text('Twilight sweeps west and cities light up one by one.', 98, 992, {
      font: fonts.sans,
      size: 34,
      color: palette.paper,
      align: 'left',
    });
  });
}

function scrimBottom(f: Frame, alpha: number): void {
  const height = f.height - 520;
  bottomScrim = scrimSurface(bottomScrim, f.width, height, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, 'rgba(3, 5, 11, 0)');
    gradient.addColorStop(0.55, 'rgba(3, 5, 11, 0.62)');
    gradient.addColorStop(1, 'rgba(3, 5, 11, 0.9)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, f.width, height);
  });
  drawScrim(f, bottomScrim, [0, 520], alpha);
}

function drawEndCard(f: Frame, placeCount: number): void {
  const alpha = f.tween(cues.card, 0.8);
  if (alpha <= 0.005) {
    return;
  }
  scrimLeft(f, alpha);
  scrimBottom(f, alpha);
  f.text(placeCount.toLocaleString('en-US'), 96, 772, {
    font: fonts.display,
    size: 132,
    color: palette.accent,
    align: 'left',
    baseline: 'alphabetic',
    alpha,
  });
  f.text('CITIES, LIT FROM SPACE', 100, 818, {
    font: fonts.mono,
    size: typeScale.label,
    color: palette.muted,
    align: 'left',
    letterSpacing: 3,
    alpha,
  });
  titleBlock(f, 'Earth at night', 'NASA Black Marble · VIIRS · Blue Marble', {
    x: 96,
    y: 966,
    titleSize: 96,
    subtitleSize: 32,
    ruleColor: palette.accent,
    alpha,
  });
}

const BADGE = 'EARTH AT NIGHT · 2026';

function drawBadge(f: Frame): void {
  const alpha = 0.85 * f.tween(cues.title, 0.7) * (1 - f.tween(cues.card, 0.5));
  if (alpha <= 0.005) {
    return;
  }
  drawChip(f, BADGE, tagRect(f, BADGE, f.width - 64, 54), {
    alpha,
    border: 'rgba(245, 240, 230, 0.22)',
  });
}

function earthLayer(rasters: { day: LoadedRaster; night: LoadedRaster }) {
  return earth({
    day: rasters.day,
    night: rasters.night,
    sun: SUN,
    center: (f) => pushShot(f, SHOT_CUES).center,
    radius: (f) => pushShot(f, SHOT_CUES).radius,
    distance: (f) => pushShot(f, SHOT_CUES).distance,
    x: (f) => pushShot(f, SHOT_CUES).x,
    y: (f) => pushShot(f, SHOT_CUES).y,
    tilt: (f) => pushShot(f, SHOT_CUES).tilt,
    dayGain: 0.94,
    nightGain: 1.0,
    bloom: 0.45,
    atmosphere: 1,
  });
}

export default defineScene({
  name: 'earth-at-night',
  data: {
    night: nightDataset,
    day: dayDataset,
    places: placesDataset,
    rasters: async () => {
      const [night, day] = await Promise.all([nightDataset(), dayDataset()]);
      return { night: await rasterFor(night), day: await rasterFor(day) };
    },
  },
  build: ({ rasters, places }) => {
    const drawLabels = createCityLabels(places.places, {
      cues,
      sun: SUN,
      view: (f) => pushShot(f, SHOT_CUES),
    });
    const drawCard = (f: Frame) => drawEndCard(f, places.places.length);
    return video({
      design: printDesign,
      name: 'earth-at-night',
      width: WIDTH,
      height: HEIGHT,
      markers: cues,
      duration: DURATION,
      theme: demoTheme(),
      attribution: CREDIT_STYLE,
      look: LOOK,
      render: [
        drawSpace,
        earthLayer(rasters),
        drawLabels,
        drawOpening,
        drawCaption,
        drawCard,
        drawBadge,
      ],
    });
  },
});
