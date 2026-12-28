/** @layout OSM Line 4 (Jinjeop Line) Buramsan -> ByeollaeByeolgaram segment */

import type { LonLat } from '@video/renderer';

import { line4Full } from './line4-full.ts';

/** Index of Buramsan (409) in the full Jinjeop -> Oido alignment. */
const BURAMSAN_INDEX = 114;
/** Index of ByeollaeByeolgaram (408) in the full Jinjeop -> Oido alignment. */
const BYEOLLAE_BYEOLGARAM_INDEX = 53;

/** Buramsan (409) station location on the OSM alignment. */
export const buramsanStation: LonLat = line4Full[BURAMSAN_INDEX]!;

/** ByeollaeByeolgaram (408) station location on the OSM alignment. */
export const byeollaeByeolgaram: LonLat = line4Full[BYEOLLAE_BYEOLGARAM_INDEX]!;

/** Eastbound Line 4 track from Buramsan (409), around Mt. Buramsan, to ByeollaeByeolgaram (408). */
export const line4: LonLat[] = line4Full
  .slice(BYEOLLAE_BYEOLGARAM_INDEX, BURAMSAN_INDEX + 1)
  .reverse();
