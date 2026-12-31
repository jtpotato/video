/** @layout Example: populated places fixture rendered as population-scaled points over the world map */

import {
  loadWorldMap,
  NATURAL_EARTH_ATTRIBUTION,
  type Place,
  placeLocation,
  type PlacesData,
  topPlaces,
} from '@video/data';
import { fixture } from '@video/data/testing';
import { defineScene, type Frame, timeline, video, worldLayer } from '@video/renderer';

export const title = 'Populated places';
export const summary =
  'A places() fixture renders as population-scaled points and labels over the bundled world map.';

const CITIES: Place[] = [
  {
    name: 'Tokyo',
    country: 'Japan',
    lon: 139.69,
    lat: 35.69,
    population: 35_676_000,
    capital: true,
  },
  {
    name: 'New York',
    country: 'United States',
    lon: -74.01,
    lat: 40.71,
    population: 19_040_000,
    capital: false,
  },
  {
    name: 'Mexico City',
    country: 'Mexico',
    lon: -99.13,
    lat: 19.43,
    population: 19_028_000,
    capital: true,
  },
  {
    name: 'São Paulo',
    country: 'Brazil',
    lon: -46.64,
    lat: -23.55,
    population: 18_845_000,
    capital: false,
  },
  {
    name: 'Delhi',
    country: 'India',
    lon: 77.23,
    lat: 28.61,
    population: 15_926_000,
    capital: true,
  },
  {
    name: 'Shanghai',
    country: 'China',
    lon: 121.47,
    lat: 31.23,
    population: 14_987_000,
    capital: false,
  },
  {
    name: 'Buenos Aires',
    country: 'Argentina',
    lon: -58.38,
    lat: -34.6,
    population: 12_795_000,
    capital: true,
  },
  {
    name: 'Cairo',
    country: 'Egypt',
    lon: 31.24,
    lat: 30.06,
    population: 11_893_000,
    capital: true,
  },
  {
    name: 'Moscow',
    country: 'Russia',
    lon: 37.62,
    lat: 55.75,
    population: 10_452_000,
    capital: true,
  },
  { name: 'Paris', country: 'France', lon: 2.35, lat: 48.86, population: 9_904_000, capital: true },
  {
    name: 'Jakarta',
    country: 'Indonesia',
    lon: 106.85,
    lat: -6.21,
    population: 9_653_000,
    capital: true,
  },
  {
    name: 'London',
    country: 'United Kingdom',
    lon: -0.13,
    lat: 51.51,
    population: 8_567_000,
    capital: true,
  },
  {
    name: 'Lagos',
    country: 'Nigeria',
    lon: 3.39,
    lat: 6.45,
    population: 8_048_430,
    capital: false,
  },
  {
    name: 'Nairobi',
    country: 'Kenya',
    lon: 36.82,
    lat: -1.29,
    population: 3_134_865,
    capital: true,
  },
  {
    name: 'Sydney',
    country: 'Australia',
    lon: 151.21,
    lat: -33.87,
    population: 3_730_000,
    capital: true,
  },
];

const PLACES: PlacesData = { resolution: '50m', places: CITIES };
const fixturePlaces = fixture(PLACES, [NATURAL_EARTH_ATTRIBUTION]);
const LABELS = new Set(topPlaces(CITIES, 10).map((place) => place.name));
const MAX_POPULATION = Math.max(...CITIES.map((place) => place.population));
const cues = timeline({ intro: 0, cities: 0.25, labels: 1.5, outro: 3.8 });

function radiusOf(place: Place): number {
  return 3 + 11 * Math.sqrt(place.population / MAX_POPULATION);
}

function drawPlace(f: Frame, place: Place, index: number): void {
  const at = f.screen(placeLocation(place));
  const appear = f.stagger(index, 'cities', 0.06, 0.5);
  const radius = radiusOf(place) * (0.4 + 0.6 * appear);
  f.circle(at, radius * 2.4, { fill: f.theme.accent, alpha: 0.12 * appear });
  f.circle(at, radius, { fill: place.capital ? '#ffcf5c' : f.theme.accent, alpha: 0.85 * appear });
  if (!LABELS.has(place.name)) {
    return;
  }
  const labelAlpha = f.tween(['labels', index * 0.05], 0.5);
  f.text(place.name, at[0] + radius + 8, at[1] - 2, {
    size: 20,
    weight: 600,
    align: 'left',
    strokeColor: f.theme.background,
    strokeWidth: 5,
    alpha: labelAlpha,
  });
}

export default defineScene({
  name: 'places',
  data: {
    world: () => loadWorldMap(),
    places: () => Promise.resolve(fixturePlaces),
  },
  build: ({ world, places }) =>
    video({
      name: 'places',
      width: 960,
      height: 540,
      markers: cues,
      duration: cues.end(0.6),
      camera: [[0, [-170, -58, 170, 75, 0.04]]],
      theme: {
        background: '#081122',
        water: '#0b1a33',
        land: '#1e3154',
        border: '#43618f',
        accent: '#58d5ff',
      },
      render: [
        (f) => f.clear(f.theme.water),
        worldLayer(world, { grid: { labels: false } }),
        (f) => f.credit(places),
        [
          'cities',
          'outro',
          (f) => places.places.forEach((place, index) => drawPlace(f, place, index)),
        ],
        (f) =>
          f.text('15 cities · point size = population', 40, 48, {
            size: 24,
            align: 'left',
            color: f.theme.muted,
          }),
      ],
    }),
});
