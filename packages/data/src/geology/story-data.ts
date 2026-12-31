/** @layout Spreadable KIGAM geology story preset (data, categories, classifier, attribution) */

import type {
  Attribution,
  GeoJSONFeature,
  GeoJSONFeatureCollection,
  GeologyCategory,
} from '@video/renderer';

import { attachAttribution, KIGAM_ATTRIBUTION, type WithAttribution } from '../attribution.ts';
import { kigamCategories, type KigamCategory, kigamCategory } from './categories.ts';
import type { GeologyData } from './fetch.ts';

export interface KigamStoryData {
  data: WithAttribution<GeoJSONFeatureCollection>;
  categories: Record<KigamCategory, GeologyCategory>;
  classify: (feature: GeoJSONFeature) => KigamCategory;
  attribution: Attribution[];
}

export type KigamStorySource = Pick<GeologyData, 'lithology'> & {
  attribution?: readonly Attribution[];
};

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
