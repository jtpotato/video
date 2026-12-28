/** @layout OSM MRT route relations: North-South, East-West, and Thomson-East Coast lines */

import { loadOsmRoute, type LonLat, type OsmRoute, routeSegment } from '@video/data';

const [nsl, ewl, tel] = await Promise.all([
  loadOsmRoute(2312797, { cache: new URL('./route-2312797.json', import.meta.url) }),
  loadOsmRoute(2312796, { cache: new URL('./route-2312796.json', import.meta.url) }),
  loadOsmRoute(2383439, { cache: new URL('./route-2383439.json', import.meta.url) }),
]);

/** Source attributions for the OSM route relations. */
export const lineAttributions = [...nsl!.attribution, ...ewl!.attribution, ...tel!.attribution];

function routeStation(route: OsmRoute, name: string): LonLat {
  const station = route.stations.find((entry) => entry.name === name);
  if (!station) {
    throw new Error(`Station "${name}" not found on route "${route.name}"`);
  }
  return station.location;
}

/** OSM relation 2312797: North-South Line (Jurong East -> Marina South Pier). */
export const nslPath: LonLat[] = nsl!.path;

/** OSM relation 2312796: East-West Line (Pasir Ris -> Tuas Link). */
export const ewlPath: LonLat[] = ewl!.path;

/** OSM relation 2383439: Thomson-East Coast Line (Woodlands North -> Sungei Bedok). */
export const telPath: LonLat[] = tel!.path;

export const cityHall: LonLat = routeStation(nsl!, 'City Hall');
export const rafflesPlace: LonLat = routeStation(nsl!, 'Raffles Place');
export const shentonWay: LonLat = routeStation(tel!, 'Shenton Way');
export const marinaBay: LonLat = routeStation(tel!, 'Marina Bay');
export const boonLay: LonLat = routeStation(ewl!, 'Boon Lay');
export const pioneerLine: LonLat = routeStation(ewl!, 'Pioneer');

/** East-West Line track from Boon Lay (EW27) into Pioneer (EW28). */
export const pioneerApproach: LonLat[] = routeSegment(ewl!, 'Boon Lay', 'Pioneer').path;

/** Thomson-East Coast Line track from Marina Bay (TE20) into Maxwell (TE18). */
export const telApproach: LonLat[] = routeSegment(tel!, 'Marina Bay', 'Maxwell').path;
