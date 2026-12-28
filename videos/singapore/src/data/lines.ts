/** @layout OSM MRT route relations: North-South Line and East-West Line */

import { loadOsmRoute, type LonLat, type OsmRoute, routeSegment } from '@video/data';

import { dataCache } from './cache.ts';

const [nsl, ewl] = await Promise.all([
  loadOsmRoute(2312797, dataCache('route-2312797.json')),
  loadOsmRoute(2312796, dataCache('route-2312796.json')),
]);

/** Source attributions for both OSM route relations. */
export const lineAttributions = [...nsl!.attribution, ...ewl!.attribution];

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

export const cityHall: LonLat = routeStation(nsl!, 'City Hall');
export const rafflesPlace: LonLat = routeStation(nsl!, 'Raffles Place');
export const boonLay: LonLat = routeStation(ewl!, 'Boon Lay');
export const pioneerLine: LonLat = routeStation(ewl!, 'Pioneer');

/** East-West Line track from Boon Lay (EW27) into Pioneer (EW28). */
export const pioneerApproach: LonLat[] = routeSegment(ewl!, 'Boon Lay', 'Pioneer').path;
