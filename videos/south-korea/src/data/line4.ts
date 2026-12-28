import { loadOsmRoute, type LonLat } from '@video/data';

const [jinjeopToSadang, buramsanToOido] = await Promise.all([
  loadOsmRoute(13938877, { cache: new URL('./route-13938877.json', import.meta.url) }),
  loadOsmRoute(2718884, { cache: new URL('./route-2718884.json', import.meta.url) }),
]);

/** Source attributions for the two OSM route relations. */
export const line4Attributions = [...jinjeopToSadang!.attribution, ...buramsanToOido!.attribution];

/** Index of Buramsan (409) in the full Jinjeop -> Oido alignment. */
const BURAMSAN_INDEX = 114;
/** Index of ByeollaeByeolgaram (408) in the full Jinjeop -> Oido alignment. */
const BYEOLLAE_BYEOLGARAM_INDEX = 53;

/**
 * Whole Line 4 track from Jinjeop (405) to Oido (456), combined from two OSM route relations:
 * - 13938877 "수도권 전철 4호선: 진접 → 사당" (Jinjeop -> Sadang)
 * - 2718884 "수도권 전철 4호선: 불암산 → 오이도" (Buramsan -> Oido)
 *
 * The Jinjeop -> Sadang relation continues past Buramsan; keep its prefix up to the
 * Buramsan vertex (index 114) and append the Buramsan -> Oido relation, which starts at
 * the same vertex.
 */
export const line4Full: LonLat[] = [
  ...jinjeopToSadang!.path.slice(0, BURAMSAN_INDEX),
  ...buramsanToOido!.path,
];

/** Buramsan (409) station location on the OSM alignment. */
export const buramsanStation: LonLat = line4Full[BURAMSAN_INDEX]!;

/** ByeollaeByeolgaram (408) station location on the OSM alignment. */
export const byeollaeByeolgaram: LonLat = line4Full[BYEOLLAE_BYEOLGARAM_INDEX]!;

/** Eastbound Line 4 track from Buramsan (409), around Mt. Buramsan, to ByeollaeByeolgaram (408). */
export const line4: LonLat[] = line4Full
  .slice(BYEOLLAE_BYEOLGARAM_INDEX, BURAMSAN_INDEX + 1)
  .reverse();
