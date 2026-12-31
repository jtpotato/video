/** @layout Lazy OSM MRT route loaders: North-South, East-West, and Thomson-East Coast lines */

import { dataDir, loadOsmRoutes, type LonLat, routeSegment, routeStation } from '@video/data';

export interface SingaporeLines {
  nslPath: LonLat[];
  ewlPath: LonLat[];
  telPath: LonLat[];
  cityHall: LonLat;
  rafflesPlace: LonLat;
  shentonWay: LonLat;
  marinaBay: LonLat;
  boonLay: LonLat;
  pioneerLine: LonLat;
  pioneerApproach: LonLat[];
  telApproach: LonLat[];
}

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
  };
}
