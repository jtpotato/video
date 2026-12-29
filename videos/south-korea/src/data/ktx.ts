/** @layout Gyeongbu high-speed railway (KTX Seoul → Busan) alignment and station positions */

import { loadOsmRoute, type LonLat } from '@video/data';
import { routeStops } from '@video/renderer';

/**
 * OSM relation 11214334 "경부선 KTX: 서울 → 부산" — the KTX service over the Gyeongbu
 * high-speed line (Seoul → Daejeon → Dongdaegu → Busan, 417 km).
 */
export const ktxRoute = await loadOsmRoute(11214334, {
  cache: new URL('./ktx-route.json', import.meta.url),
});

/** Ordered lon/lat alignment from Seoul Station to Busan Station. */
export const ktxPath: LonLat[] = ktxRoute.path;

/** Korean and Latin labels for a KTX station, plus a fallback when OSM omits its name. */
interface KtxStopSpec {
  korean: string;
  latin: string;
  /** Route endpoint to use when the OSM station has no matching name. */
  fallback?: 'start' | 'end';
}

const KTX_STOP_SPECS = {
  seoul: { korean: '서울', latin: 'Seoul' },
  daejeon: { korean: '대전', latin: 'Daejeon' },
  dongdaegu: { korean: '동대구', latin: 'Dongdaegu' },
  busan: { korean: '부산', latin: 'Busan', fallback: 'end' },
} as const satisfies Record<string, KtxStopSpec>;

type KtxStopKey = keyof typeof KTX_STOP_SPECS;

function routeStationLocation(spec: KtxStopSpec): LonLat {
  const names = new Set([spec.korean, spec.latin]);
  const station = ktxRoute.stations.find((entry) => names.has(entry.name));
  if (station) {
    return station.location;
  }
  const endpoint =
    spec.fallback === 'start'
      ? ktxRoute.stations[0]
      : spec.fallback === 'end'
        ? ktxRoute.stations.at(-1)
        : undefined;
  if (endpoint) {
    return endpoint.location;
  }
  throw new Error(`KTX route is missing station "${spec.korean}"`);
}

function stop(key: KtxStopKey) {
  const { korean, latin } = KTX_STOP_SPECS[key];
  return { korean, latin, at: routeStationLocation(KTX_STOP_SPECS[key]) };
}

/** Main stations along the KTX ride, located from the OSM route station nodes. */
export const ktxStops = routeStops(ktxPath, {
  seoul: stop('seoul'),
  daejeon: stop('daejeon'),
  dongdaegu: stop('dongdaegu'),
  busan: stop('busan'),
});
