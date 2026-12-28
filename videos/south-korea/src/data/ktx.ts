/** @layout Gyeongbu high-speed railway (KTX Seoul → Busan) alignment and station positions */

import { loadOsmRoute, type LonLat } from '@video/data';
import { cumulativeLengths, lonLatToWorld } from '@video/renderer';

import { dataCache } from './cache.ts';

/**
 * OSM relation 11214334 "경부선 KTX: 서울 → 부산" — the KTX service over the Gyeongbu
 * high-speed line (Seoul → Daejeon → Dongdaegu → Busan, 417 km).
 */
export const ktxRoute = await loadOsmRoute(11214334, dataCache('ktx-route.json'));

/** Ordered lon/lat alignment from Seoul Station to Busan Station. */
export const ktxPath: LonLat[] = ktxRoute.path;

const world = ktxPath.map((location) => lonLatToWorld(location));
const { lengths, total } = cumulativeLengths(world);

/** A named stop snapped to the nearest vertex of the KTX alignment. */
export interface KtxStop {
  /** Korean station name. */
  korean: string;
  /** Latin station name. */
  latin: string;
  /** Station location on the alignment. */
  location: LonLat;
  /** Distance fraction along the alignment (0 at Seoul, 1 at Busan). */
  fraction: number;
}

function stopAlongPath(korean: string, latin: string, location: LonLat): KtxStop {
  const target = lonLatToWorld(location);
  let index = 0;
  let best = Infinity;
  world.forEach((point, i) => {
    const distance = (point[0] - target[0]) ** 2 + (point[1] - target[1]) ** 2;
    if (distance < best) {
      best = distance;
      index = i;
    }
  });
  return { korean, latin, location: ktxPath[index]!, fraction: lengths[index]! / total };
}

/** Main stations along the KTX ride (coordinates from the OSM stop nodes). */
export const ktxStops = {
  seoul: stopAlongPath('서울', 'Seoul Station', [126.9707, 37.5547]),
  daejeon: stopAlongPath('대전', 'Daejeon', [127.43611, 36.33054]),
  dongdaegu: stopAlongPath('동대구', 'Dongdaegu', [128.63003, 35.87993]),
  busan: stopAlongPath('부산', 'Busan Station', [129.0422, 35.115]),
} as const;
