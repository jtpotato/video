/**
 * @layout Spreadable KIGAM geology story preset (data, categories, classifier, attribution)
 */

import type {
  Attribution,
  GeoJSONFeature,
  GeoJSONFeatureCollection,
  GeologyCategory,
} from '@video/renderer';

import { attachAttribution, KIGAM_ATTRIBUTION, type WithAttribution } from '../attribution.ts';
import { kigamCategories, type KigamCategory, kigamCategory } from './categories.ts';
import type { GeologyData } from './fetch.ts';

/** Spreadable preset for `geologyStory()` built from loaded KIGAM geology. */
export interface KigamStoryData {
  /** Lithology polygons (shallow copy), carrying the source attribution non-enumerably. */
  data: WithAttribution<GeoJSONFeatureCollection>;
  /** Built-in KIGAM categories keyed by `KigamCategory`. */
  categories: Record<KigamCategory, GeologyCategory>;
  /** Built-in KIGAM feature classifier. */
  classify: (feature: GeoJSONFeature) => KigamCategory;
  /** KIGAM attribution entries (CC BY-NC). */
  attribution: Attribution[];
}

/** Accepted sources for `kigamStoryData()`: loaded geology data or `{ lithology, attribution? }`. */
export type KigamStorySource = Pick<GeologyData, 'lithology'> & {
  attribution?: readonly Attribution[];
};

/**
 * Build a spreadable preset for `geologyStory()` from loaded KIGAM geology.
 *
 * Accepts `GeologyData` (from `loadGeology()` / `fetchKigamGeology()`),
 * `WithAttribution<GeologyData>`, or any `{ lithology, attribution? }` object. The
 * returned `data` is a shallow copy of `lithology` carrying non-enumerable KIGAM credits;
 * `attribution` holds the same credits as a plain array (from `source.attribution` when
 * non-empty, otherwise `[KIGAM_ATTRIBUTION]`).
 *
 * @param source Loaded geology data or `{ lithology, attribution? }`.
 */
export function kigamStoryData(source: KigamStorySource): KigamStoryData {
  const credits: Attribution[] =
    source.attribution && source.attribution.length > 0
      ? [...source.attribution]
      : [{ ...KIGAM_ATTRIBUTION }];
  const data = attachAttribution({ ...source.lithology }, credits);
  return {
    data,
    categories: kigamCategories,
    classify: kigamCategory,
    attribution: credits,
  };
}
