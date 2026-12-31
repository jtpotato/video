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

export interface Line4Data {
  line4Full: LonLat[];
  line4: LonLat[];
  buramsanStation: LonLat;
  byeollaeByeolgaram: LonLat;
  line4Attributions: Attribution[];
}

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
