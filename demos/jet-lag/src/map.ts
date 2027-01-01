/** @layout Jet Lag demo geography: Kansai prefecture team regions and real place labels */

import type { GeoJSONFeatureCollection, JetlagPlaceContent } from '@video/renderer';

const TEAM_PREFECTURES: Readonly<Record<string, readonly string[]>> = {
  red: ['Ōsaka', 'Nara'],
  blue: ['Kyōto', 'Shiga'],
  yellow: ['Hyōgo'],
  neutral: ['Mie', 'Fukui', 'Wakayama'],
};

export const TEAM_COLOURS: Readonly<Record<string, 'accent' | 'route' | 'emphasis' | 'border'>> = {
  red: 'accent',
  blue: 'route',
  yellow: 'emphasis',
  neutral: 'border',
};

export function teamRegions(prefectures: GeoJSONFeatureCollection): GeoJSONFeatureCollection {
  const teamOf = new Map<string, string>();
  for (const [team, names] of Object.entries(TEAM_PREFECTURES)) {
    for (const name of names) {
      teamOf.set(name, team);
    }
  }
  const features = prefectures.features.flatMap((feature) => {
    const team = teamOf.get(String(feature.properties?.name));
    if (team === undefined) {
      return [];
    }
    return [{ ...feature, properties: { ...feature.properties, layer: 'region', team } }];
  });
  return { type: 'FeatureCollection', features };
}

export const places: readonly JetlagPlaceContent[] = [
  { at: [135.8048, 34.6851], label: 'Nara' },
  { at: [135.8675, 35.0045], label: 'Otsu' },
  { at: [135.483, 34.5733], label: 'Sakai' },
  { at: [135.415, 34.733], label: 'Amagasaki' },
  { at: [135.58, 35.02], label: 'Kameoka' },
  { at: [135.34, 34.6], label: 'Osaka Bay' },
];
