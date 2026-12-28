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

/** Main stations along the KTX ride (coordinates from the OSM stop nodes). */
export const ktxStops = routeStops(ktxPath, {
  seoul: { korean: '서울', latin: 'Seoul', at: [126.9707, 37.5547] },
  daejeon: { korean: '대전', latin: 'Daejeon', at: [127.43611, 36.33054] },
  dongdaegu: { korean: '동대구', latin: 'Dongdaegu', at: [128.63003, 35.87993] },
  busan: { korean: '부산', latin: 'Busan', at: [129.0422, 35.115] },
});
