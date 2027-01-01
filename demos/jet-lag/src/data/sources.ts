/** @layout Jet Lag demo datasets: Kansai OSM basemap and Natural Earth prefecture boundaries */

import {
  type BBox,
  datasets,
  type GeoJSONFeatureCollection,
  NATURAL_EARTH_ATTRIBUTION,
} from '@video/data';

export const KANSAI_BBOX: BBox = [134.9, 34.48, 136.32, 35.2];

export const KANSAI_PREFECTURES = [
  'Ōsaka',
  'Kyōto',
  'Hyōgo',
  'Nara',
  'Shiga',
  'Mie',
  'Fukui',
  'Wakayama',
] as const;

const ADMIN1_URL =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson';

const data = datasets(import.meta.url);

export const basemap = data.osmBasemap({
  bbox: KANSAI_BBOX,
  layers: ['ocean', 'road_major', 'rail'],
  simplify: { tolerance: 0.0005 },
  persistSimplify: true,
  label: 'Kansai OSM basemap',
});

function isPrefectureCollection(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const collection = value as { type?: unknown; features?: unknown };
  return collection.type === 'FeatureCollection' && Array.isArray(collection.features);
}

export const prefectures = data.define<GeoJSONFeatureCollection>({
  kind: 'Kansai prefectures',
  slug: 'kansai-prefectures',
  label: 'Kansai prefecture boundaries',
  source: ADMIN1_URL,
  attribution: [NATURAL_EARTH_ATTRIBUTION],
  validate: isPrefectureCollection,
  fetch: async () => {
    const response = await fetch(ADMIN1_URL);
    if (!response.ok) {
      throw new Error(`Prefecture fetch failed: ${response.status} ${response.statusText}`);
    }
    const raw = (await response.json()) as GeoJSONFeatureCollection;
    const wanted = new Set<string>(KANSAI_PREFECTURES);
    const features = raw.features.filter(
      (feature) =>
        feature.properties?.admin === 'Japan' && wanted.has(String(feature.properties?.name)),
    );
    return { type: 'FeatureCollection', features };
  },
});
