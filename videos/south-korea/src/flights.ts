/** @layout Flights scene: Melbourne → Taipei → Incheon on real flight tracks over a world map */

import { loadWorldMap } from "@video/data";
import {
  type Frame,
  type LonLat,
  pointAlongRoute,
  video,
} from "@video/renderer";

import timeline from "../flights-timeline.json";
import { flightTracks } from "./data/flight-tracks.ts";
import { flightPinStyle, stationStyle, theme, walkAmber } from "./theme.ts";

export const world = await loadWorldMap();

export const MEL: LonLat = [144.841, -37.669];
export const TPE: LonLat = [121.2328, 25.0777];
export const ICN: LonLat = [126.4407, 37.4602];

export const legRoutes = {
  melTpe: flightTracks.melTpe.route,
  tpeIcn: flightTracks.tpeIcn.route,
};

const legStyle = {
  color: walkAmber,
  width: 6,
  casing: { color: "#ffffff", width: 12 },
  glow: false,
};

function drawWorld(f: Frame): void {
  f.clear(f.theme.water);
  f.grid({ step: 10, alpha: 0.55, labels: true });
  f.geo(world.countries, {
    fill: f.theme.land,
    stroke: f.theme.border,
    width: 1.2,
  });
  f.geo(world.borders, { stroke: f.theme.border, width: 1.4, alpha: 0.85 });
}

function drawAttributions(f: Frame): void {
  f.attribution(...world.attribution, {
    text: "Flight tracks: FlightAware ADS-B",
    url: "https://www.flightaware.com",
  });
}

function drawLabels(f: Frame): void {
  const melbourne = f.station(MEL, undefined, {
    ...stationStyle,
    code: "YMML",
  });
  const taipei = f.station(TPE, undefined, { ...stationStyle, code: "RCTP" });
  const incheon = f.station(ICN, undefined, { ...stationStyle, code: "RKSI" });
  f.placeLabel(
    melbourne,
    { primary: "Melbourne", secondary: "YMML · MEL" },
    { offset: [0, 118] },
  );
  f.placeLabel(
    taipei,
    { primary: "Taipei", secondary: "RCTP · TPE" },
    {
      offset: [-210, -110],
      alpha: f.fade(timeline.arriveTpe - 1.4, undefined, 0.7),
    },
  );
  f.placeLabel(
    incheon,
    { primary: "Incheon", secondary: "RKSI · ICN" },
    {
      offset: [0, -152],
      alpha: f.fade(timeline.arriveIcn - 1.2, undefined, 0.7),
    },
  );
}

function drawLegCallouts(f: Frame, leg1: number, leg2: number): void {
  const first = f.screen(pointAlongRoute(legRoutes.melTpe, 0.42));
  const second = f.screen(pointAlongRoute(legRoutes.tpeIcn, 0.5));
  f.callout(first, "CI58 · YMML → RCTP", {
    offset: [-170, -120],
    color: walkAmber,
    size: 22,
    alpha:
      f.fade(timeline.departMel + 0.8, timeline.arriveTpe - 0.4, 0.5) *
      Math.min(1, leg1 * 4),
  });
  f.callout(second, "CI160 · RCTP → RKSI", {
    offset: [180, 90],
    color: walkAmber,
    size: 22,
    alpha:
      f.fade(timeline.departTpe + 0.4, timeline.arriveIcn - 0.8, 0.5) *
      Math.min(1, leg2 * 4),
  });
}

function drawFlights(f: Frame): void {
  const leg1 = f.tween("departMel", timeline.arriveTpe - timeline.departMel);
  const leg2 = f.tween("departTpe", timeline.arriveIcn - timeline.departTpe);
  if (leg1 > 0) {
    f.track(legRoutes.melTpe, { ...legStyle, progress: leg1 });
  }
  if (leg2 > 0) {
    f.track(legRoutes.tpeIcn, { ...legStyle, progress: leg2 });
  }
  drawLabels(f);
  drawLegCallouts(f, leg1, leg2);
  const onSecondLeg = f.time >= timeline.departTpe;
  const at = onSecondLeg
    ? pointAlongRoute(legRoutes.tpeIcn, leg2)
    : pointAlongRoute(legRoutes.melTpe, leg1);
  f.pin(at, undefined, flightPinStyle);
}

export default video({
  name: "south-korea-flights",
  duration: 14.5,
  markers: timeline,
  theme,
  camera: [
    [0, [138, -43, 152, -31, 0.16]],
    [timeline.departMel, [136, -42, 151, -30, 0.16]],
    [3.4, [120, -17, 146, -2, 0.14]],
    [5.2, [116, 10, 140, 26, 0.16]],
    [timeline.arriveTpe, [115, 15, 137, 29, 0.18]],
    [timeline.departTpe, [115, 16, 136, 29, 0.18]],
    [8.8, [116, 21, 133, 34, 0.18]],
    [timeline.arriveIcn, [118, 27, 134, 40, 0.2]],
    [14.5, [118, 27, 134, 40, 0.2]],
  ],
  render: [drawWorld, drawFlights, drawAttributions],
});
