/** @layout Lazy KTX route loader: Gyeongbu high-speed alignment, stations, and labels */

import {
  attachAttribution,
  dataFile,
  loadOsmRoute,
  type LonLat,
  type OsmRoute,
  routeStops,
  type WithAttribution,
} from '@video/data';

/** One KTX stop: resolved location, route fraction, and display labels. */
export interface KtxStop {
  /** Station name on the OSM route. */
  station: string;
  /** Korean station name. */
  korean: string;
  /** Latin station name. */
  latin: string;
  /** Plate label content. */
  label: { primary: string; secondary?: string };
  /** Route endpoint to use when the OSM station has no matching name. */
  fallback?: 'last';
  /** Stop location from the OSM route station node (or fallback endpoint). */
  at: LonLat;
  /** Nearest point on the route path. */
  location: LonLat;
  /** Distance along the route path as a fraction 0..1. */
  fraction: number;
}

/** Main KTX stations along the Gyeongbu ride. */
export interface KtxStops {
  seoul: KtxStop;
  daejeon: KtxStop;
  dongdaegu: KtxStop;
  busan: KtxStop;
}

/** Loaded KTX route data: parsed OSM route, tagged path, and stops. */
export interface KtxData {
  route: WithAttribution<OsmRoute>;
  path: WithAttribution<LonLat[]>;
  stops: KtxStops;
}

/** Station specifications snapped onto the KTX route by `routeStops()`. */
export const KTX_STOP_SPECS = {
  seoul: {
    station: '서울',
    korean: '서울',
    latin: 'Seoul',
    label: { primary: '서울', secondary: 'Seoul' },
  },
  daejeon: {
    station: '대전',
    korean: '대전',
    latin: 'Daejeon',
    label: { primary: '대전', secondary: 'Daejeon' },
  },
  dongdaegu: {
    station: '동대구',
    korean: '동대구',
    latin: 'Dongdaegu',
    label: { primary: '동대구', secondary: 'Dongdaegu' },
  },
  busan: {
    station: '부산',
    korean: '부산',
    latin: 'Busan',
    fallback: 'last' as const,
    label: { primary: '부산', secondary: 'Busan' },
  },
} as const;

/**
 * Load OSM relation 11214334 "경부선 KTX: 서울 → 부산" — the KTX service over the
 * Gyeongbu high-speed line (Seoul → Daejeon → Dongdaegu → Busan, 417 km) — and
 * snap its main stops onto the alignment.
 */
export async function loadKtxData(): Promise<KtxData> {
  const route = await loadOsmRoute(11214334, {
    cache: dataFile('ktx-route.json', import.meta.url),
  });
  const stops = routeStops(route, KTX_STOP_SPECS);
  return { route, path: attachAttribution(route.path, route.attribution), stops };
}
