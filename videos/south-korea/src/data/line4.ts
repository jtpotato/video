/** @layout Lazy OSM route loader for Line 4 alignment, stations, and credits */

import {
  type Attribution,
  dataDir,
  joinRoutes,
  loadOsmRoutes,
  type LonLat,
  routeSegment,
  routeStation,
} from '@video/data';

/** Derived Line 4 geometry, station positions, and source attributions. */
export interface Line4Data {
  /** Whole Line 4 track from Jinjeop (405) to Oido (456), joined from two route relations. */
  line4Full: LonLat[];
  /** Eastbound Line 4 track from Buramsan (409) to ByeollaeByeolgaram (408). */
  line4: LonLat[];
  /** Buramsan (409) station location on the OSM alignment. */
  buramsanStation: LonLat;
  /** ByeollaeByeolgaram (408) station location on the OSM alignment. */
  byeollaeByeolgaram: LonLat;
  /** Source attributions for the two OSM route relations. */
  line4Attributions: Attribution[];
}

/**
 * Load the two Line 4 OSM route relations and derive the full track, the arrival
 * segment, and the station positions.
 *
 * - 13938877 "수도권 전철 4호선: 진접 → 사당" (Jinjeop -> Sadang)
 * - 2718884 "수도권 전철 4호선: 불암산 → 오이도" (Buramsan -> Oido)
 *
 * The Jinjeop -> Sadang relation continues past Buramsan; `joinRoutes()` keeps its
 * Jinjeop -> Buramsan segment and appends the Buramsan -> Oido relation from their
 * shared Buramsan vertex.
 */
export async function loadLine4(): Promise<Line4Data> {
  const routes = await loadOsmRoutes(
    { jinjeopToSadang: 13938877, buramsanToOido: 2718884 },
    { dir: dataDir(import.meta.url) },
  );
  return {
    line4Full: joinRoutes([
      routeSegment(routes.jinjeopToSadang, '405', '409'),
      routeSegment(routes.buramsanToOido, '409', '456'),
    ]),
    line4: routeSegment(routes.jinjeopToSadang, '409', '408').path,
    buramsanStation: routeStation(routes.jinjeopToSadang, '409'),
    byeollaeByeolgaram: routeStation(routes.jinjeopToSadang, '408'),
    line4Attributions: [
      ...routes.jinjeopToSadang.attribution,
      ...routes.buramsanToOido.attribution,
    ],
  };
}
