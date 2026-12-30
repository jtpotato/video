/** @layout Lazy OSM MRT route loaders: North-South, East-West, and Thomson-East Coast lines */

import {
  type Attribution,
  dataDir,
  loadOsmRoutes,
  type LonLat,
  routeSegment,
  routeStation,
} from '@video/data';

/** Derived geometry and credits for the three MRT route relations used by the scenes. */
export interface SingaporeLines {
  /** OSM relation 2312797: North-South Line (Jurong East -> Marina South Pier). */
  nslPath: LonLat[];
  /** OSM relation 2312796: East-West Line (Pasir Ris -> Tuas Link). */
  ewlPath: LonLat[];
  /** OSM relation 2383439: Thomson-East Coast Line (Woodlands North -> Sungei Bedok). */
  telPath: LonLat[];
  cityHall: LonLat;
  rafflesPlace: LonLat;
  shentonWay: LonLat;
  marinaBay: LonLat;
  boonLay: LonLat;
  pioneerLine: LonLat;
  /** East-West Line track from Boon Lay (EW27) into Pioneer (EW28). */
  pioneerApproach: LonLat[];
  /** Thomson-East Coast Line track from Marina Bay (TE20) into Maxwell (TE18). */
  telApproach: LonLat[];
  /** Source attributions for the OSM route relations. */
  lineAttributions: Attribution[];
}

/** Load the MRT route relations and derive station coordinates and approach tracks. */
export async function loadLines(): Promise<SingaporeLines> {
  const routes = await loadOsmRoutes(
    { nsl: 2312797, ewl: 2312796, tel: 2383439 },
    { dir: dataDir(import.meta.url) },
  );
  return {
    nslPath: routes.nsl.path,
    ewlPath: routes.ewl.path,
    telPath: routes.tel.path,
    cityHall: routeStation(routes.nsl, 'City Hall'),
    rafflesPlace: routeStation(routes.nsl, 'Raffles Place'),
    shentonWay: routeStation(routes.tel, 'Shenton Way'),
    marinaBay: routeStation(routes.tel, 'Marina Bay'),
    boonLay: routeStation(routes.ewl, 'Boon Lay'),
    pioneerLine: routeStation(routes.ewl, 'Pioneer'),
    pioneerApproach: routeSegment(routes.ewl, 'Boon Lay', 'Pioneer').path,
    telApproach: routeSegment(routes.tel, 'Marina Bay', 'Maxwell').path,
    lineAttributions: [
      ...routes.nsl.attribution,
      ...routes.ewl.attribution,
      ...routes.tel.attribution,
    ],
  };
}
