/** @layout OSM Line 4 (Jinjeop Line) alignment and landmark coordinates */

import type { LonLat } from '@video/renderer';

/** Eastbound Line 4 track from Buramsan (409), around Mt. Buramsan, to ByeollaeByeolgaram (408). */
export const line4: LonLat[] = [
  [127.07844, 37.66958],
  [127.07891, 37.67011],
  [127.0798, 37.67105],
  [127.08152, 37.67501],
  [127.08314, 37.67871],
  [127.08376, 37.6789],
  [127.08441, 37.67898],
  [127.08776, 37.67805],
  [127.09128, 37.67587],
  [127.0978, 37.67247],
  [127.09836, 37.67218],
  [127.09888, 37.67191],
  [127.09937, 37.67165],
  [127.10032, 37.67116],
  [127.1085, 37.66689],
  [127.10946, 37.66651],
  [127.11056, 37.66625],
  [127.1137, 37.6667],
  [127.11486, 37.66719],
  [127.11695, 37.66809],
];

export const buramsanStation: LonLat = line4[0]!;
export const byeollaeByeolgaram: LonLat = line4[line4.length - 1]!;
export const mtBuramsan: LonLat = [127.1063, 37.67948];
