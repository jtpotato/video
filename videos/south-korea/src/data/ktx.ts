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

export interface KtxStop {
  station: string;
  korean: string;
  latin: string;
  label: { primary: string; secondary?: string };
  fallback?: 'last';
  at: LonLat;
  location: LonLat;
  fraction: number;
}

export interface KtxStops {
  seoul: KtxStop;
  daejeon: KtxStop;
  dongdaegu: KtxStop;
  busan: KtxStop;
}

export interface KtxData {
  route: WithAttribution<OsmRoute>;
  path: WithAttribution<LonLat[]>;
  stops: KtxStops;
}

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

export async function loadKtxData(): Promise<KtxData> {
  const route = await loadOsmRoute(11214334, {
    cache: dataFile('ktx-route.json', import.meta.url),
  });
  const stops = routeStops(route, KTX_STOP_SPECS);
  return { route, path: attachAttribution(route.path, route.attribution), stops };
}
