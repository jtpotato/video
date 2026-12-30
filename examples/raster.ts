/** @layout Example: NASA GIBS satellite imagery as a photoreal globe and a true-colour map */

import { type Dataset, datasets, type RasterData, type WithAttribution } from '@video/data';
import { fixture, hasCaches } from '@video/data/testing';
import {
  defineScene,
  earth,
  keys,
  type LoadedRaster,
  loadRaster,
  pin,
  raster,
  type RasterImage,
  type RasterPixels,
  rect,
  route,
  text,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Satellite imagery';
export const summary =
  'datasets().raster() caches NASA GIBS tiles; earth() drapes Blue Marble and Black Marble under the live terminator, and raster() lays true-colour imagery under map vectors.';

const data = datasets(import.meta.url, { dir: new URL('./.cache/', import.meta.url) });
const sources = {
  earth: data.raster({ layer: 'BlueMarble_ShadedRelief_Bathymetry', zoom: 2 }),
  night: data.raster({ layer: 'VIIRS_Black_Marble', zoom: 2 }),
  region: data.raster({
    layer: 'MODIS_Terra_CorrectedReflectance_TrueColor',
    date: '2026-05-05',
    bbox: [122, 30, 146, 46],
    zoom: 4,
  }),
};
const cached = hasCaches(sources);

const FALLBACK_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAYAAACinX6EAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAVRSURBVGiBvVnva1tlFH5ue9akWRfXpqXYZRiwVLpQOwrLWLuWobN+6AYqm9NN2bpRcTJB92HgnyAoqIhKJ9OJus1plcr00zZo17oFLMRuRLqixZVCKWlrkNSWN5kf7k1zf7y/1iYeyIfc+55znnvu+57znHMNf3XsPgTSESXAB+AhALXAyGUmWurUe5aAGgBVAAwASwAWAKQALAIjv6rtdHSTqbNk2agCRn7R8w8AHU8TUGth9wFgANIA5oGRHwt2CCt8Ay07CGm3P8Fat4xcYmg5SeIFCjstRwnpFOd6D2H8e70gpAXXx79z6hM4779hLyHFsyDcKxxHHzE0nPEGYWZU/gANbxBSi5IFmhjGB00/DW+aGGbe4fs1/MHCEajsI3ObzlshZHAcAVQDSx/rb8O1SuVLFg7XEUANgBCAILD0fnFwGIG32u+jEkAWwD/mOc1dERsvO0XmW8hYgUoB+Nva1huA3O3SBqjsMAFB0xdWLN/5l5Yxd0jud30MtMH2Z/kbS9EvVsh9yuA7ITnf7YTlMT0AvlYy32gIwCZg+ZxaLzfA4Dsm8Q9gWYIfAHyPk/myswBttt2YldstODjPUH9QvFhlp34LAeWcG32E2c/UQVj+kqG+d23+6zut42UJ1doVla5tay8zRJ/ke5LZiT5KwL8Su7r+rUBF9xUw3LmnDt7sMEN0W0HHeMKVA0YvlT7JtUesHbAJjiOAcpjBWQRGB/8fHIa/zkmEunpIWAWGNGvweqSrj4BFSKvA0NfFw+Eog3mJ7SFhGUQAiL+rByB2mhxMMH5BU09RBuOKPBHbRSZWFxOMv+fVI3BszasQKp6j8QWTCrvtNHYTJn9SByH+OUPjfkkmU5gQ4W88TpjsdzPBMu/CyWvmourtAhAcHbtwWKy27iqGKwzV7U7/Cz+wdfuvPkBYGCgEwZA1Q2sVUjRDTKMZWjcGSTOEFMAsSm5stFWBbH/pgZVHrTIoqQJZDS6wLgxtNiK00X7nsJl80tf1AASfIgcVTmvU4exdhuBWOVNKV2j4PkEeKpxO6uHO3mYIRkwMVMMDwGNpLokcIE+20dEDgPQMQ0QSBJWdyBG+bs0jhKlpzXb5HkOkgfgBmMrKldt6yWw8OADG/tADMDXF0NbifZCxr9T6PMyr97YQxv7Sw1ADwPA//GBJsPNVeTeIIDAcL30u6TzpPQL5bhABYPg3PQxFrwK7u6wOT1AFblwtfXB2x/hEyF4FbuSrgL9KHIDW7c6ZYEKTgrY+Ly+DiZtqO6093plgYkg/eK37xGUwYeMBhBzfQDhGSLn9Cda6JXGRIfyaJNMr7ISPEVIcNhN+hjA9oBeExCBD+LgXw/S3bibIwRnYQ5jnzAQDrxMymiOx6X6GwGmv8UycgefTLjIqHugjZDR5gttO5pzXt6cbLJN0g/lmKPdhicdeB9UzwdwnRZoJ+sP6SbDiCAEBSKvAyt3SJ7mKXpLOBBEAVu5oVoGtNio894WeUt1RkpbBOc0SVBd1zgR1/QNAXa+4DM4pyFDdNhsVto/E5jSdz51naJbMBFV2mgUzwdpeQlLzfNcKricVD9/smgmWbQaQ/+16jsxzr/FLXmCw6+Z/yTGm1OXprWJ4UQ9D8qzXf/JPte/kdaee0c35LjAk+S5QDOl6TD0THNL8DrleHI6R2E7Fl6FbF0sPaucp9UzwVhHbZcMf8FaBpr3ymeDE23oAms4UZoITHzwY6Kb9XiaYD8DEWbmtpk4+FZ7gfB8kGF4DE1cZQjskbIWjY5fQIZMK28lc6GVzd6V+1guEdKwm8R9qI6Fu6BVCyhW8/wBKO0IiPT9vJQAAAABJRU5ErkJggg==';

const FALLBACK: RasterImage = {
  width: 64,
  height: 32,
  bounds: [-180, -90, 180, 90],
  src: `data:image/png;base64,${FALLBACK_PNG}`,
};

async function load(source: Dataset<WithAttribution<RasterData>>): Promise<LoadedRaster> {
  if (!cached) {
    return loadRaster(fixture(FALLBACK));
  }
  return loadRaster(await source());
}

const cues = timeline({ intro: 0, spin: 0.4, map: 3.4, route: 3.9, outro: 5.4 });
const SPIN = keys<number>([
  ['intro', -8],
  ['map', 46],
]);

const GLOBE_SUN = {
  at: '2026-12-30T08:30:00Z',
  speed: 1800,
  softness: 4,
};
const ROUTE_STOPS: readonly { at: [number, number]; name: string }[] = [
  { at: [126.98, 37.57], name: 'Seoul' },
  { at: [139.69, 35.69], name: 'Tokyo' },
];

function pixelsOf(raster: LoadedRaster): RasterPixels {
  return { width: raster.width, height: raster.height, data: raster.pixels().data };
}

function globeScreen(day: RasterPixels, night: RasterPixels) {
  return earth({
    day,
    night,
    sun: GLOBE_SUN,
    center: [8, 22],
    rotation: SPIN,
    tilt: 14,
    radius: 292,
    x: 880,
    y: 368,
    nightGain: 1.5,
    dayGain: 1.05,
    ambient: 0.022,
    atmosphere: 0.55,
    at: 'intro',
    until: 'map',
    exit: { type: 'fade', duration: 0.45 },
  });
}

function globeTitle() {
  const timing = {
    at: 'intro' as const,
    until: 'map' as const,
    exit: { type: 'fade' as const, duration: 0.35 },
  };
  return [
    rect([88, 282, 64, 3], {
      fill: '#ffb65c',
      ...timing,
      enter: { type: 'wipe', direction: 'right', duration: 0.55 },
    }),
    text('Earth, lit', {
      x: 88,
      y: 374,
      size: 98,
      weight: 700,
      align: 'left',
      ...timing,
      enter: { type: 'rise', duration: 0.7 },
    }),
    text('Blue Marble + Black Marble · live solar terminator', {
      x: 90,
      y: 446,
      size: 26,
      color: '#93a2be',
      align: 'left',
      ...timing,
      at: 'spin',
      enter: 'fade',
    }),
  ];
}

function routeLayers() {
  return [
    route(
      ROUTE_STOPS.map((stop) => stop.at),
      { color: '#ffb65c', width: 3.4, progress: (f) => f.tween('route', 1.2), at: 'route' },
    ),
    ...ROUTE_STOPS.map((stop) =>
      pin(stop.at, stop.name, {
        color: '#ffb65c',
        at: 'route',
        enter: { type: 'pop', duration: 0.5 },
      }),
    ),
  ];
}

function mapTitle() {
  return [
    rect([88, 500, 56, 3], {
      fill: '#ffb65c',
      at: 'map',
      enter: { type: 'wipe', direction: 'right', duration: 0.5 },
    }),
    text('Seoul to Tokyo', {
      x: 88,
      y: 588,
      size: 64,
      weight: 700,
      align: 'left',
      at: 'map',
      enter: { type: 'rise', duration: 0.6 },
    }),
    text('MODIS Terra true colour · 5 May 2026', {
      x: 90,
      y: 640,
      size: 24,
      color: '#93a2be',
      align: 'left',
      at: 'map',
      enter: 'fade',
    }),
  ];
}

function mapShot(region: LoadedRaster) {
  return [
    raster(region, {
      saturate: 1.07,
      contrast: 1.04,
      at: 'map',
      enter: { type: 'fade', duration: 0.7 },
    }),
    ...routeLayers(),
    ...mapTitle(),
  ];
}

export default defineScene({
  name: 'raster',
  data: {
    earth: () => load(sources.earth),
    night: () => load(sources.night),
    region: () => load(sources.region),
  },
  build: ({ earth, night, region }) =>
    video({
      name: 'raster',
      width: 1280,
      height: 720,
      markers: cues,
      duration: cues.end(0.6),
      theme: {
        background: '#03060d',
        foreground: '#f2f5fb',
        muted: '#93a2be',
        accent: '#ffb65c',
        water: '#040912',
      },
      camera: [
        [0, [122, 30, 146, 46, 0]],
        ['map', [122, 30, 146, 46, 0]],
        ['route', [125.5, 33.5, 140, 41.5, 0]],
      ],
      render: [
        (f) => f.clear(),
        (f) => {
          if (earth.attribution) {
            f.credit(earth.attribution);
          }
          if (night.attribution) {
            f.credit(night.attribution);
          }
        },
        globeScreen(pixelsOf(earth), pixelsOf(night)),
        ...globeTitle(),
        ...mapShot(region),
      ],
    }),
});
