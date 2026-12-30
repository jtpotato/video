/** @layout Demo: city-sun — Midtown Manhattan shot like a golden-hour drone film */

import {
  clamp01,
  defineScene,
  demoKit,
  drawExtrude,
  easeInOutCubic,
  type Frame,
  type GeoJSONFeature,
  type LonLat,
  timeline,
  video,
  worldUnitsPerMetre,
} from '@video/renderer';

import { mixHex, rgba } from './color.ts';
import { city } from './data/city.ts';
import { type CityModel, type Landmark, prepare, type Road } from './model.ts';
import {
  drawBloom,
  drawGround,
  drawHaze,
  drawHorizonBand,
  drawSky,
  drawSkyline,
  horizonAt,
  type Look,
  lookAt,
} from './sky.ts';

const WIDTH = 1920;
const HEIGHT = 1080;
const FOV = 50;
const FOCAL = HEIGHT / 2 / Math.tan((FOV * Math.PI) / 360);
const METRES_LAT = 110574;
const CENTRE: LonLat = [-73.9855, 40.74825];

const cues = timeline({ intro: 0, plate: 5.6, card: 12.6, outro: 16.4 });

const GOLD = demoKit.palette.accent;
const CREAM = demoKit.palette.paper;
const MUTED = '#cdbbae';

function moveMetres(from: LonLat, heading: number, metres: number): LonLat {
  const rad = (heading * Math.PI) / 180;
  const dx = Math.sin(rad) * metres;
  const dy = -Math.cos(rad) * metres;
  const mLon = 111320 * Math.cos((from[1] * Math.PI) / 180);
  return [from[0] + dx / mLon, from[1] - dy / METRES_LAT];
}

function zoomForAltitude(altitude: number, pitch: number): number {
  const upm = worldUnitsPerMetre(CENTRE[1]);
  return (Math.cos((pitch * Math.PI) / 180) * FOCAL) / (upm * altitude);
}

interface ShotKey {
  distance: number;
  heading: number;
  pitch: number;
  altitude: number;
}

function cameraKey(shot: ShotKey) {
  const [lon, lat] = moveMetres(CENTRE, -60, shot.distance);
  return {
    lon,
    lat,
    zoom: zoomForAltitude(shot.altitude, shot.pitch),
    pitch: shot.pitch,
    heading: shot.heading,
    fov: FOV,
  };
}

const CAMERA_KEYS: [number, ReturnType<typeof cameraKey>, typeof easeInOutCubic][] = [
  [0, cameraKey({ distance: 130, heading: -58, pitch: 82.6, altitude: 122 }), easeInOutCubic],
  [
    cues.plate,
    cameraKey({ distance: 155, heading: -56.5, pitch: 82, altitude: 116 }),
    easeInOutCubic,
  ],
  [
    cues.card,
    cameraKey({ distance: 185, heading: -55, pitch: 81.6, altitude: 110 }),
    easeInOutCubic,
  ],
  [
    cues.outro,
    cameraKey({ distance: 210, heading: -54, pitch: 81.4, altitude: 106 }),
    easeInOutCubic,
  ],
];

function rollAt(time: number): number {
  return 0.75 * Math.sin(time * 0.52 + 0.35) + 0.35 * Math.sin(time * 0.21 + 1.1);
}

function traceRoad(f: Frame, road: Road): void {
  const { ctx } = f;
  ctx.beginPath();
  let open = false;
  for (const point of road.points) {
    const p = f.screen3d(point);
    if (!p.visible) {
      open = false;
      continue;
    }
    if (open) {
      ctx.lineTo(p.x, p.y);
    } else {
      ctx.moveTo(p.x, p.y);
      open = true;
    }
  }
}

function roadWidth(f: Frame, road: Road): number {
  const mid = road.points[Math.floor(road.points.length / 2)]!;
  const a = f.screen3d(mid);
  const b = f.screen3d(moveMetres(mid, 90, 20));
  if (!a.visible || !b.visible) {
    return 0;
  }
  const pxPerMetre = Math.hypot(b.x - a.x, b.y - a.y) / 20;
  return Math.min(80, (road.major ? 21 : 11) * pxPerMetre);
}

function drawRoad(f: Frame, road: Road, look: Look, width: number): void {
  const { ctx } = f;
  const pal = look.palette;
  const asphalt = mixHex(pal.ground, '#141a26', 0.32);
  traceRoad(f, road);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  ctx.strokeStyle = mixHex(asphalt, pal.haze, 0.28);
  ctx.globalAlpha = road.major ? 0.94 : 0.86;
  ctx.stroke();
  if (road.major && width > 7) {
    ctx.setLineDash([width * 1.3, width * 2.6]);
    ctx.lineWidth = Math.max(1, width * 0.06);
    ctx.strokeStyle = rgba(mixHex(pal.haze, '#fff1c8', 0.55), 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;
}

function drawGreens(f: Frame, model: CityModel, look: Look): void {
  const { ctx } = f;
  const green = mixHex(mixHex(look.palette.ground, '#3c523e', 0.72), look.palette.haze, 0.12);
  for (const ring of model.greens) {
    ctx.beginPath();
    let open = false;
    for (const point of ring) {
      const p = f.screen3d(point);
      if (!p.visible) {
        open = false;
        continue;
      }
      if (open) {
        ctx.lineTo(p.x, p.y);
      } else {
        ctx.moveTo(p.x, p.y);
        open = true;
      }
    }
    ctx.closePath();
    ctx.fillStyle = rgba(green, 0.85);
    ctx.fill();
  }
}

function drawRoads(f: Frame, roads: Road[], look: Look): void {
  for (const road of roads) {
    const width = roadWidth(f, road);
    if (width >= 1.2) {
      drawRoad(f, road, look, width);
    }
  }
}

function cityStyle(look: Look) {
  const pal = look.palette;
  return {
    shadows: {
      azimuth: look.sunHeading,
      elevation: look.sunElevation,
      color: pal.shadow,
      alpha: 0.56,
      blur: 3,
    },
    fog: { color: pal.haze, near: 140, far: 1400, strength: 0.95 },
    lighting: {
      sunHeading: look.sunHeading,
      sunElevation: look.sunElevation,
      sun: pal.lightSun,
      sky: pal.lightSky,
      bounce: pal.haze,
      ambient: 0.68,
      bounceAmount: 0.24,
      sunGain: 1.55,
      ao: 0.3,
    },
    facade: {
      floorHeight: 3.3,
      bayWidth: 3.0,
      glass: '#0f1b2e',
      lit: '#ffc777',
      litAlt: '#ff9f52',
      litAmount: look.lit,
      seed: 11,
      pane: [0.12, 0.88, 0.28, 0.82] as const,
    },
  };
}

function drawCity(f: Frame, model: CityModel, look: Look): void {
  const shadow = model.field.shadow({ heading: look.sunHeading, elevation: look.sunElevation });
  drawExtrude(
    f,
    { type: 'FeatureCollection', features: model.features as GeoJSONFeature[] },
    {
      ...cityStyle(look),
      height: (feature) => model.heights.get(feature) ?? 12,
      base: (feature) => model.bases.get(feature) ?? 0,
      roof: (feature) => model.roofs.get(feature) ?? '#4a4e56',
      wall: (feature) => model.walls.get(feature) ?? '#b5aa98',
      lineWidth: 0.8,
      occlusion: shadow,
    },
  );
}

function drawScene(f: Frame, model: CityModel, look: Look): void {
  const horizon = horizonAt(f);
  const { ctx } = f;
  const roll = (rollAt(f.time) * Math.PI) / 180;
  ctx.save();
  ctx.translate(f.width / 2, f.height / 2);
  ctx.rotate(roll);
  ctx.translate(-f.width / 2, -f.height / 2);
  drawSky(f, look, horizon);
  drawGround(f, look, horizon);
  drawHorizonBand(f, look, horizon);
  drawSkyline(f, model.far, look);
  drawGreens(f, model, look);
  drawRoads(f, model.roads, look);
  drawCity(f, model, look);
  drawHaze(f, look, horizon);
  drawBloom(f, look, horizon);
  ctx.restore();
  f.vignette({ strength: 0.42 });
  f.grain({ amount: 0.05 });
}

function drawTitle(f: Frame, alpha: number): void {
  if (alpha <= 0) {
    return;
  }
  const haze = f.ctx.createLinearGradient(0, 0, 980, 520);
  haze.addColorStop(0, rgba('#060a14', 0.55 * alpha));
  haze.addColorStop(1, rgba('#060a14', 0));
  f.ctx.fillStyle = haze;
  f.ctx.fillRect(0, 0, 1100, 560);
  f.withAlpha(alpha, () => {
    f.text('MIDTOWN MANHATTAN', 96, 132, {
      font: demoKit.fonts.mono,
      size: 30,
      weight: 700,
      letterSpacing: 7,
      color: GOLD,
      align: 'left',
    });
    f.text('CITY SUN', 92, 268, {
      font: demoKit.fonts.display,
      size: 140,
      color: CREAM,
      align: 'left',
    });
    f.text('One square kilometre, one setting sun', 96, 328, {
      font: demoKit.fonts.sans,
      size: 32,
      color: MUTED,
      align: 'left',
    });
  });
}

function platePoint(f: Frame, landmark: Landmark): [number, number] | undefined {
  const top = f.screen3d(landmark.at, landmark.height);
  if (!top.visible) {
    return undefined;
  }
  return [top.x, Math.max(150, top.y)];
}

function drawLandmarkText(f: Frame, landmark: Landmark, [bx, by]: [number, number]): void {
  f.text('LANDMARK', bx + 36, by + 58, {
    font: demoKit.fonts.mono,
    size: 28,
    weight: 700,
    letterSpacing: 6,
    color: GOLD,
    align: 'left',
  });
  f.text(`${Math.round(landmark.height)} m`, bx + 32, by + 142, {
    font: demoKit.fonts.display,
    size: 92,
    color: CREAM,
    align: 'left',
  });
  f.text(`${landmark.floors} floors above the street`, bx + 36, by + 190, {
    font: demoKit.fonts.sans,
    size: 30,
    color: MUTED,
    align: 'left',
  });
}

function drawLandmark(f: Frame, landmark: Landmark, time: number): void {
  const appear = clamp01((time - (cues.plate - 0.4)) / 0.6);
  const leave = clamp01((cues.card - time) / 0.35);
  const alpha = Math.min(appear, leave);
  if (alpha <= 0) {
    return;
  }
  const anchor = platePoint(f, landmark);
  if (anchor === undefined) {
    return;
  }
  const boxW = 480;
  const boxH = 214;
  const onLeft = anchor[0] > f.width * 0.52;
  const bx = onLeft ? 96 : f.width - boxW - 96;
  const by = onLeft ? 430 : 250;
  const box: [number, number, number, number] = [bx, by, boxW, boxH];
  const edgeX = anchor[0] < bx ? bx : bx + boxW;
  const edgeY = Math.max(by + 36, Math.min(by + boxH - 36, anchor[1]));
  f.withAlpha(alpha, () => {
    f.withAlpha(0.85, () => {
      f.line(anchor, [edgeX, edgeY], { stroke: GOLD, width: 2.5 });
    });
    f.circle(anchor, 10, { fill: GOLD, stroke: '#0a0d14', width: 3 });
    f.plate(box, {
      radius: 18,
      blur: 22,
      tint: '#0a0d15',
      tintAlpha: 0.82,
      border: '#3a3340',
      shadowBlur: 30,
    });
    drawLandmarkText(f, landmark, [bx, by]);
  });
}

function drawScrim(f: Frame, alpha: number): void {
  const scrim = f.ctx.createLinearGradient(0, 0, 1220, 0);
  scrim.addColorStop(0, rgba('#05070d', 0.94 * alpha));
  scrim.addColorStop(0.55, rgba('#05070d', 0.72 * alpha));
  scrim.addColorStop(1, rgba('#05070d', 0));
  f.ctx.fillStyle = scrim;
  f.ctx.fillRect(0, 0, 1220, f.height);
}

function drawEndCard(f: Frame, model: CityModel, time: number): void {
  const alpha = clamp01((time - cues.card - 0.22) / 0.72);
  if (alpha <= 0) {
    return;
  }
  drawScrim(f, alpha);
  const x = 90 - 42 * (1 - alpha);
  const { height, floors } = model.landmark;
  const sub = `${Math.round(height)} m · ${floors} floors at the top`;
  f.withAlpha(alpha, () => {
    f.text('ONE SQUARE KILOMETRE', x + 6, 388, {
      font: demoKit.fonts.mono,
      size: 30,
      weight: 700,
      letterSpacing: 7,
      color: GOLD,
      align: 'left',
    });
    f.text(`${model.count} buildings`, x, 534, {
      font: demoKit.fonts.display,
      size: 120,
      color: CREAM,
      align: 'left',
    });
    f.text('one sun', x, 664, {
      font: demoKit.fonts.display,
      size: 120,
      color: GOLD,
      align: 'left',
    });
    f.text(sub, x + 6, 748, {
      font: demoKit.fonts.sans,
      size: 34,
      color: MUTED,
      align: 'left',
    });
  });
}

function renderFrame(f: Frame, model: CityModel): void {
  const look = lookAt(f.time);
  drawScene(f, model, look);
  const end = clamp01((f.time - cues.card) / 0.3);
  drawTitle(f, 1 - end);
  drawLandmark(f, model.landmark, f.time);
  drawEndCard(f, model, f.time);
  f.credit({
    text: '© OpenStreetMap contributors',
    url: 'https://www.openstreetmap.org/copyright',
    licence: 'ODbL',
  });
  f.drawCredits({ fontSize: 26 });
}

export default defineScene({
  name: 'city-sun',
  data: { city },
  build: ({ city: collection }) => {
    const model = prepare({ collection, centre: CENTRE });
    return video({
      name: 'city-sun',
      width: WIDTH,
      height: HEIGHT,
      fps: 30,
      markers: cues,
      duration: cues.end(0.6),
      theme: {
        background: '#070a12',
        foreground: CREAM,
        muted: MUTED,
        accent: GOLD,
        grid: '#1a2030',
      },
      camera3d: CAMERA_KEYS,
      render: [(f) => renderFrame(f, model)],
    });
  },
});
