/** @layout Demo: world-cities — Natural Earth populated places glowing over a world map */

import { datasets, type Place, placeLocation } from '@video/data';
import { defineScene, type Frame, timeline, video, worldLayer } from '@video/renderer';

const data = datasets(import.meta.url);

const cues = timeline({ cities: 1.0, zoomAsia: 5.0, labels: 5.9, outro: 9.6 });

const CITY_LABELS = 48;

function cityColor(f: Frame, population: number): string {
  if (population >= 10_000_000) {
    return '#ffd166';
  }
  return population >= 5_000_000 ? '#ff9e6b' : f.theme.accent;
}

function cityRadius(population: number, maxPopulation: number): number {
  return 2 + 9 * Math.sqrt(population / maxPopulation);
}

interface CityStyle {
  radius: number;
  alpha: number;
  color: string;
}

function drawCity(f: Frame, place: Place, style: CityStyle): void {
  const at = f.screen(placeLocation(place));
  if (at[0] < -40 || at[0] > f.size.width + 40 || at[1] < -40 || at[1] > f.size.height + 40) {
    return;
  }
  if (place.population >= 5_000_000) {
    f.circle(at, style.radius * 2.6, { fill: style.color, alpha: style.alpha * 0.14 });
  }
  f.circle(at, style.radius, { fill: style.color, alpha: style.alpha });
}

function drawCities(f: Frame, places: readonly Place[], maxPopulation: number): void {
  const reveal = f.tween('cities', 3.6);
  const sweep = reveal * (places.length + 60);
  places.forEach((place, index) => {
    const appear = Math.max(0, Math.min(1, (sweep - index) / 40));
    if (appear <= 0) {
      return;
    }
    const radius = cityRadius(place.population, maxPopulation) * (0.45 + 0.55 * appear);
    const alpha = 0.6 * appear;
    drawCity(f, place, { radius, alpha, color: cityColor(f, place.population) });
  });
}

function drawRings(f: Frame, places: readonly Place[], maxPopulation: number): void {
  const alpha = f.tween('labels', 0.8);
  if (alpha <= 0) {
    return;
  }
  places
    .filter((place) => place.population >= 10_000_000)
    .forEach((place, index) => {
      const at = f.screen(placeLocation(place));
      const pulse = f.pulse(2.4, index * 0.35);
      f.circle(at, cityRadius(place.population, maxPopulation) * (1.6 + 1.8 * pulse), {
        stroke: '#ffd166',
        width: 2,
        alpha: (1 - pulse) * 0.7 * alpha,
      });
    });
}

interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function overlaps(box: LabelBox, placed: readonly LabelBox[]): boolean {
  return placed.some(
    (other) =>
      box.x < other.x + other.width &&
      box.x + box.width > other.x &&
      box.y < other.y + other.height &&
      box.y + box.height > other.y,
  );
}

function drawLabels(f: Frame, places: readonly Place[]): void {
  const alpha = f.tween('labels', 0.8);
  if (alpha <= 0) {
    return;
  }
  const placed: LabelBox[] = [];
  for (const place of places.slice(0, CITY_LABELS)) {
    const at = f.screen(placeLocation(place));
    if (at[0] < 150 || at[0] > f.size.width - 150 || at[1] < 160 || at[1] > f.size.height - 130) {
      continue;
    }
    const box: LabelBox = {
      x: at[0] + 10,
      y: at[1] - 30,
      width: place.name.length * 18 + 12,
      height: 34,
    };
    if (overlaps(box, placed)) {
      continue;
    }
    placed.push(box);
    f.text(place.name, at[0] + 16, at[1] - 12, {
      size: 28,
      weight: 600,
      strokeColor: f.theme.background,
      strokeWidth: 6,
      alpha,
    });
  }
}

function drawTitle(f: Frame, places: readonly Place[]): void {
  f.text('Where the world lives', 90, 108, {
    size: 64,
    weight: 700,
    align: 'left',
    outline: 8,
  });
  f.text(
    `${places.length.toLocaleString('en-US')} cities from Natural Earth, sized by population`,
    94,
    166,
    {
      size: 28,
      align: 'left',
      color: f.theme.muted,
      outline: 6,
    },
  );
}

export default defineScene({
  name: 'world-cities',
  data: {
    world: data.worldMap(),
    places: data.places({ resolution: '50m' }),
  },
  build: ({ world, places }) => {
    const list = places.places;
    const maxPopulation = Math.max(...list.map((place) => place.population), 1);
    return video({
      name: 'world-cities',
      width: 1920,
      height: 1080,
      markers: cues,
      duration: cues.end(1.0),
      theme: {
        background: '#081122',
        water: '#0b1a33',
        land: '#1e3154',
        border: '#43618f',
        accent: '#58d5ff',
        foreground: '#f4f7ff',
        muted: '#8fa7c7',
      },
      camera: [
        [0, [-170, -58, 170, 75, 0.04]],
        ['cities', [-160, -55, 160, 70, 0.06]],
        ['zoomAsia', [100, 8, 146, 48, 0.16]],
      ],
      render: [
        (f) => f.clear(f.theme.water),
        worldLayer(world, { grid: { labels: false } }),
        (f) => f.credit(places.attribution),
        ['cities', 'outro', (f) => drawCities(f, list, maxPopulation)],
        ['labels', 'outro', (f) => drawRings(f, list, maxPopulation)],
        ['labels', 'outro', (f) => drawLabels(f, list)],
        (f) => drawTitle(f, list),
      ],
    });
  },
});
