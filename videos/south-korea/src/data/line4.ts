import { loadOsmRoute, type LonLat, routeSegment, routeStation } from '@video/data';

const [jinjeopToSadang, buramsanToOido] = await Promise.all([
  loadOsmRoute(13938877, { cache: new URL('./route-13938877.json', import.meta.url) }),
  loadOsmRoute(2718884, { cache: new URL('./route-2718884.json', import.meta.url) }),
]);

/** Source attributions for the two OSM route relations. */
export const line4Attributions = [...jinjeopToSadang.attribution, ...buramsanToOido.attribution];

const STATION_CODES = {
  jinjeop: '405',
  byeollaeByeolgaram: '408',
  buramsan: '409',
  oido: '456',
} as const;

/**
 * Whole Line 4 track from Jinjeop (405) to Oido (456), combined from two OSM route relations:
 * - 13938877 "수도권 전철 4호선: 진접 → 사당" (Jinjeop -> Sadang)
 * - 2718884 "수도권 전철 4호선: 불암산 → 오이도" (Buramsan -> Oido)
 *
 * The Jinjeop -> Sadang relation continues past Buramsan; keep its Jinjeop -> Buramsan
 * segment and append the Buramsan -> Oido relation from their shared Buramsan vertex.
 */
const toBuramsan = routeSegment(jinjeopToSadang, STATION_CODES.jinjeop, STATION_CODES.buramsan);
const fromBuramsan = routeSegment(buramsanToOido, STATION_CODES.buramsan, STATION_CODES.oido);
const junction = toBuramsan.path.at(-1);
const join = fromBuramsan.path[0];
if (!junction || !join || junction[0] !== join[0] || junction[1] !== join[1]) {
  throw new Error('Line 4 route relations do not meet at Buramsan');
}

export const line4Full: LonLat[] = [...toBuramsan.path, ...fromBuramsan.path.slice(1)];

/** Buramsan (409) station location on the OSM alignment. */
export const buramsanStation: LonLat = routeStation(jinjeopToSadang, STATION_CODES.buramsan);

/** ByeollaeByeolgaram (408) station location on the OSM alignment. */
export const byeollaeByeolgaram: LonLat = routeStation(
  jinjeopToSadang,
  STATION_CODES.byeollaeByeolgaram,
);

/** Eastbound Line 4 track from Buramsan (409), around Mt. Buramsan, to ByeollaeByeolgaram (408). */
export const line4: LonLat[] = routeSegment(
  jinjeopToSadang,
  STATION_CODES.buramsan,
  STATION_CODES.byeollaeByeolgaram,
).path;
