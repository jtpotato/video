/** @layout Demo: quake-pulse — 30 days of USGS earthquakes rippling across the Pacific */

import { datasets, type EarthquakeRow } from '@video/data';
import { defineScene, type Frame, timeline, video, worldLayer } from '@video/renderer';

import { quakes } from './data/quakes.ts';

const cues = timeline({
  intro: 0,
  quakes: 1.6,
  sweep: ['quakes', 10.4],
  top: ['sweep', 0.5],
  outro: ['top', 3.0],
});

const END = cues.end(3.5);
const WIDTH = 1920;
const HEIGHT = 1080;
const MARGIN = 64;
const RING_LIFE = 1.7;
const SECOND_RING_DELAY = 0.3;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

interface QuakePulse {
  row: EarthquakeRow;
  born: number;
  size: number;
  reach: number;
  color: string;
}

interface QuakeLayout {
  pulses: QuakePulse[];
  top: EarthquakeRow[];
  firstTime: number;
  lastTime: number;
}

function depthColor(depthKm: number): string {
  if (depthKm < 70) {
    return '#ff6b3d';
  }
  return depthKm < 300 ? '#ffc857' : '#4fb7ff';
}

function timeMs(row: EarthquakeRow): number {
  return Date.parse(row.time);
}

function topRows(rows: EarthquakeRow[]): EarthquakeRow[] {
  return rows
    .slice()
    .sort((a, b) => b.mag - a.mag || timeMs(a) - timeMs(b))
    .slice(0, 3);
}

function quakeLayout(rows: EarthquakeRow[]): QuakeLayout {
  const sorted = rows.slice().sort((a, b) => timeMs(a) - timeMs(b));
  const firstTime = sorted.length > 0 ? timeMs(sorted[0]!) : Date.now() - 30 * 86_400_000;
  const lastTime = sorted.length > 0 ? timeMs(sorted[sorted.length - 1]!) : Date.now();
  const span = Math.max(1, lastTime - firstTime);
  const sweep = cues.sweep - cues.quakes;
  const pulses = sorted.map((row) => ({
    row,
    born: cues.quakes + ((timeMs(row) - firstTime) / span) * sweep,
    size: 1.8 + Math.max(0, row.mag - 4.5) * 1.4,
    reach: 14 + Math.max(0, row.mag - 4.5) * 10,
    color: depthColor(row.depthKm),
  }));
  return { pulses, top: topRows(rows), firstTime, lastTime };
}

function drawRing(f: Frame, at: [number, number], pulse: QuakePulse, age: number): void {
  if (age < 0 || age > RING_LIFE) {
    return;
  }
  const k = age / RING_LIFE;
  const radius = pulse.size + (1 - (1 - k) ** 3) * pulse.reach;
  const alpha = (1 - k) ** 2 * 0.85 * Math.min(1, age / 0.08);
  f.circle(at, radius, { stroke: pulse.color, lineWidth: 1.4 + (1 - k) * 1.4, alpha });
}

function drawPulse(f: Frame, pulse: QuakePulse): void {
  const age = f.time - pulse.born;
  if (age < 0) {
    return;
  }
  const at = f.screen([pulse.row.lon, pulse.row.lat]);
  const appear = Math.min(1, age / 0.25);
  f.circle(at, pulse.size, { fill: pulse.color, alpha: 0.9 * appear });
  drawRing(f, at, pulse, age);
  drawRing(f, at, pulse, age - SECOND_RING_DELAY);
}

function drawQuakes(f: Frame, layout: QuakeLayout): void {
  for (const pulse of layout.pulses) {
    drawPulse(f, pulse);
  }
}

function sweepDate(layout: QuakeLayout, now: number): string {
  const k = Math.max(0, Math.min(1, (now - cues.quakes) / (cues.sweep - cues.quakes)));
  const date = new Date(layout.firstTime + k * (layout.lastTime - layout.firstTime));
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function drawCounter(f: Frame, layout: QuakeLayout): void {
  const seen = layout.pulses.filter((pulse) => pulse.born <= f.time).length;
  f.plate([MARGIN, MARGIN, 420, 150], { radius: 22 }, () => {
    f.text('M4.5+ · last 30 days', MARGIN + 28, MARGIN + 48, {
      size: 26,
      weight: 700,
      align: 'left',
    });
    f.text(`${seen} earthquakes`, MARGIN + 28, MARGIN + 94, {
      size: 34,
      weight: 700,
      color: f.theme.accent,
      align: 'left',
    });
    f.text(sweepDate(layout, f.time), MARGIN + 28, MARGIN + 128, {
      size: 22,
      color: f.theme.muted,
      align: 'left',
    });
  });
}

function drawTitle(f: Frame): void {
  f.text('30 days of earthquakes', WIDTH / 2, 430, {
    size: 104,
    align: 'center',
    weight: 700,
    outline: 10,
  });
  f.text('Every magnitude 4.5+ quake, in the order it struck', WIDTH / 2, 520, {
    size: 40,
    align: 'center',
    color: f.theme.muted,
  });
}

function onScreen(at: [number, number]): boolean {
  return at[0] > 40 && at[0] < WIDTH - 40 && at[1] > 40 && at[1] < HEIGHT - 40;
}

function highlightTop(f: Frame, layout: QuakeLayout): void {
  layout.top.forEach((row, index) => {
    const at = f.screen([row.lon, row.lat]);
    if (!onScreen(at)) {
      return;
    }
    const appear = f.tween(cues.top + index * 0.3, 0.4);
    const ring = 18 + row.mag * 4 + Math.sin(f.time * 3 + index) * 3;
    f.circle(at, ring, { stroke: '#f2f6ff', lineWidth: 2.5, alpha: appear * 0.9 });
  });
}

function topPlate(f: Frame, row: EarthquakeRow, index: number): void {
  const alpha = f.tween(cues.top + index * 0.35, 0.45);
  const x = WIDTH - MARGIN - 580;
  const y = 232 + index * 116;
  f.withAlpha(alpha, () => {
    f.plate([x, y, 580, 96], { radius: 20 }, () => {
      f.circle([x + 46, y + 48], 26, '#ff7a45');
      f.text(`${index + 1}`, x + 46, y + 57, { size: 28, weight: 700, align: 'center' });
      f.text(`M ${row.mag.toFixed(1)}`, x + 90, y + 42, {
        size: 30,
        weight: 700,
        align: 'left',
      });
      f.text(row.place, x + 90, y + 76, {
        size: 22,
        color: f.theme.muted,
        align: 'left',
        maxWidth: 470,
      });
    });
  });
}

function drawTopThree(f: Frame, layout: QuakeLayout): void {
  highlightTop(f, layout);
  layout.top.forEach((row, index) => topPlate(f, row, index));
}

function drawFinal(f: Frame, layout: QuakeLayout): void {
  const centerX = WIDTH / 2;
  f.plate([centerX - 380, 548, 760, 168], { radius: 28 }, () => {
    f.text(`${layout.pulses.length} earthquakes`, centerX, 618, {
      size: 64,
      align: 'center',
      weight: 700,
    });
    f.text('M4.5+ · last 30 days', centerX, 680, {
      size: 32,
      align: 'center',
      color: f.theme.muted,
    });
  });
  f.plate([centerX - 260, 740, 520, 58], { radius: 18 }, () => {
    f.text('Source: USGS Earthquake Hazards Program', centerX, 777, {
      size: 22,
      align: 'center',
      color: f.theme.muted,
    });
  });
}

export default defineScene({
  name: 'quake-pulse',
  data: {
    quakes,
    world: datasets(import.meta.url).worldMap(),
  },
  build: ({ quakes: rows, world }) => {
    const layout = quakeLayout(rows);
    return video({
      name: 'quake-pulse',
      width: WIDTH,
      height: HEIGHT,
      markers: cues,
      duration: END,
      theme: {
        background: '#050b16',
        water: '#07152b',
        land: '#13253c',
        border: '#2a456b',
        accent: '#ff7a45',
        foreground: '#f2f6ff',
        muted: '#8299bd',
      },
      camera: [
        [0, [-170, -58, 178, 76, 0.04]],
        ['sweep', [95, -40, 180, 55, 0.06]],
      ],
      render: [
        (f) => f.clear(f.theme.water),
        (f) => f.credit(rows),
        worldLayer(world, {
          grid: { labels: false },
          land: { fill: '#10233c', stroke: '#1c3557', lineWidth: 1 },
          borders: { stroke: '#2b4a73', lineWidth: 1.3 },
        }),
        ['quakes', (f) => drawQuakes(f, layout)],
        ['quakes', 'outro', (f) => drawCounter(f, layout), [0.4, 0.4]],
        ['intro', 'quakes', drawTitle, [0.5, 0.5]],
        ['top', 'outro', (f) => drawTopThree(f, layout), [0.3, 0.4]],
        ['outro', END, (f) => drawFinal(f, layout), [0.5, 0]],
      ],
    });
  },
});
