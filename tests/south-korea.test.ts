import { describe, expect, test } from 'bun:test';

import { type BBox, isGraniteFeature, kigamCategory, loadGeology, loadWorldMap } from '@video/data';
import {
  camera3dAt,
  cameraForBounds,
  clipGeology,
  drawArrival,
  Frame,
  type GeoJSONFeature,
  type LonLat,
  markerEntries,
  pointAlongRoute,
  registerCanvasPlatform,
  resetCanvasPlatform,
  validateVideo,
  type Vec2,
  type VideoSpec,
  walkPath,
} from '@video/renderer';
import {
  captureFrame,
  createMockContext,
  frameAt,
  type FrameCapture,
  pinTip,
  resolveScene,
  sceneCameraAt,
} from '@video/renderer/testing';

import { loadBasemap } from '../videos/south-korea/src/data/basemap.ts';
import { flightAirports, flightTracks } from '../videos/south-korea/src/data/flight-tracks.ts';
import { loadKtxSceneData } from '../videos/south-korea/src/data/ktx-scene.ts';
import { loadLine4 } from '../videos/south-korea/src/data/line4.ts';
import flightsScene from '../videos/south-korea/src/flights.ts';
import geologyScene, {
  createGeologyStory,
  SCENE_EXTENT,
} from '../videos/south-korea/src/geology.ts';
import ktxScene from '../videos/south-korea/src/ktx.ts';
import { loadPinStyles } from '../videos/south-korea/src/pins.ts';
import arrivalScene from '../videos/south-korea/src/video.ts';
import walkScene from '../videos/south-korea/src/walk.ts';

const viewport = { width: 1920, height: 1080 };
const GEOLOGY_BBOX: BBox = [126.6, 37.35, 127.35, 37.85];

const basemap = await loadBasemap();
const line4Data = await loadLine4();
const pins = await loadPinStyles();
const world = await loadWorldMap();
const geologyData = await loadGeology(GEOLOGY_BBOX, {
  cache: new URL('../videos/south-korea/src/data/geology.json', import.meta.url),
});
const ktxData = await loadKtxSceneData();

const mapData = { basemap, line4: line4Data };
const [arrivalVideo, walkVideo, flightsVideo, geologyVideo, ktxVideo] = await Promise.all([
  resolveScene(arrivalScene, { data: { map: mapData, pins } }),
  resolveScene(walkScene, { data: { map: mapData, pins } }),
  resolveScene(flightsScene, { data: { world, pins } }),
  resolveScene(geologyScene, { data: { geology: geologyData } }),
  resolveScene(ktxScene, { data: { ktx: ktxData } }),
]);

const { buramsanStation, byeollaeByeolgaram, line4, line4Full } = line4Data;
const { path: ktxPath, route: ktxRoute, stops: ktxStops } = ktxData.ktx;
const story = createGeologyStory(geologyData);

const camera = cameraForBounds(
  { west: 127.07, south: 37.66, east: 127.125, north: 37.677 },
  viewport,
  0.08,
);

function markerMap(video: VideoSpec): Record<string, number> {
  return Object.fromEntries(markerEntries(video.markers));
}

function joinedText(capture: FrameCapture): string {
  return capture.texts.join('');
}

function makeFrame(time: number): {
  frame: Frame;
  calls: { name: string; args: unknown[] }[];
} {
  const { ctx, calls } = createMockContext();
  return { frame: new Frame(ctx, { ...viewport, time, camera }), calls };
}

function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const k =
    lengthSq > 0
      ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq))
      : 0;
  return Math.hypot(point[0] - (a[0] + dx * k), point[1] - (a[1] + dy * k));
}

function distanceToPolyline(point: Vec2, polyline: Vec2[]): number {
  let best = Infinity;
  for (let i = 1; i < polyline.length; i++) {
    best = Math.min(best, distanceToSegment(point, polyline[i - 1]!, polyline[i]!));
  }
  return best;
}

describe('south-korea scene definitions', () => {
  test('all five scenes resolve with no error diagnostics', () => {
    for (const video of [arrivalVideo, walkVideo, flightsVideo, geologyVideo, ktxVideo]) {
      expect(validateVideo(video).filter((diagnostic) => diagnostic.severity === 'error')).toEqual(
        [],
      );
    }
  });
});

describe('south-korea arrival path', () => {
  test('arrival path is the drawn track segment from Buramsan to ByeollaeByeolgaram', () => {
    const start = line4Full.findIndex(
      ([lon, lat]) => lon === byeollaeByeolgaram[0] && lat === byeollaeByeolgaram[1],
    );
    const end = line4Full.findIndex(
      ([lon, lat]) => lon === buramsanStation[0] && lat === buramsanStation[1],
    );
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(line4).toEqual(line4Full.slice(start, end + 1).reverse());
    expect(line4[0]).toEqual(buramsanStation);
    expect(line4[line4.length - 1]).toEqual(byeollaeByeolgaram);
  });

  test('pin tip lies on the drawn Line 4 track at every progress', () => {
    const { frame: projection } = makeFrame(0);
    const drawn = line4Full.map((point) => projection.screen(point));
    for (const progress of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const { frame, calls } = makeFrame(progress * 4);
      drawArrival(frame, {
        points: line4,
        start: 0,
        duration: 4,
        track: false,
        pin: { size: 80 },
      });
      const tip = calls.find((call) => call.name === 'moveTo')!.args as Vec2;
      expect(distanceToPolyline(tip, drawn)).toBeLessThan(1e-3);
    }
  });

  test('pointAlongRoute stays on the drawn track in world space', () => {
    const { frame } = makeFrame(0);
    const drawn = line4Full.map((point) => frame.screen(point));
    for (const progress of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const at = frame.screen(pointAlongRoute(line4, progress));
      expect(distanceToPolyline(at, drawn)).toBeLessThan(1e-3);
    }
  });
});

const arrivalMarkers = markerMap(arrivalVideo);

describe('south-korea arrival scene', () => {
  test('declares ordered approach and arrival markers within the duration', () => {
    expect(arrivalMarkers.trainApproach!).toBeGreaterThan(0);
    expect(arrivalMarkers.trainArrives!).toBeGreaterThan(arrivalMarkers.trainApproach!);
    expect(arrivalVideo.duration).toBeGreaterThan(arrivalMarkers.trainArrives!);
  });

  test('labels Buramsan on departure and ByeollaeByeolgaram on arrival', () => {
    const start = captureFrame(arrivalVideo, 0);
    expect(start.texts).toContain('불암산');
    expect(joinedText(start)).toContain('Buramsan');
    const arrival = captureFrame(arrivalVideo, arrivalVideo.duration - 0.2);
    expect(arrival.texts).toContain('별내별가람');
    expect(joinedText(arrival)).toContain('Byeollae Byeolgaram');
    expect(joinedText(arrival)).toContain('OpenStreetMap');
  });
});

describe('south-korea arrival pin and framing', () => {
  test('pulls the pin into ByeollaeByeolgaram at arrival', () => {
    const tip = pinTip(captureFrame(arrivalVideo, arrivalVideo.duration - 0.2).calls);
    const expected = frameAt(arrivalVideo, arrivalVideo.duration).screen(byeollaeByeolgaram);
    expect(tip[0]).toBeCloseTo(expected[0], 3);
    expect(tip[1]).toBeCloseTo(expected[1], 3);
  });

  test('shares the arrival framing with the walk scene', () => {
    expect(sceneCameraAt(arrivalVideo, arrivalVideo.duration)).toEqual(sceneCameraAt(walkVideo, 0));
  });
});

const aegibongPeak: LonLat = [127.100058, 37.661156];
const walkLayers = ['road_path', 'road_minor'];
const walkMarkers = markerMap(walkVideo);
const walkStart = walkMarkers.walkStart!;
const walkArrives = walkMarkers.walkArrives!;

describe('south-korea walk route', () => {
  test('connects the station to Aegibong on footpaths and minor roads', () => {
    const route = walkPath(basemap, byeollaeByeolgaram, aegibongPeak, { layers: walkLayers });
    expect(route.connected).toBe(true);
    expect(route.points[0]).toEqual(byeollaeByeolgaram);
    expect(route.points.at(-1)).toEqual(aegibongPeak);
    expect(route.distanceMetres).toBeGreaterThan(2000);
    expect(route.distanceMetres).toBeLessThan(2500);
  });
});

describe('south-korea walk scene', () => {
  test('declares walk markers and a duration past arrival', () => {
    expect(walkStart).toBeGreaterThan(0);
    expect(walkArrives).toBeGreaterThan(walkStart);
    expect(walkVideo.duration).toBeGreaterThan(walkArrives);
  });

  test('labels the station and Aegibong peak', () => {
    const capture = captureFrame(walkVideo, walkArrives + 0.6);
    expect(capture.texts).toContain('별내별가람');
    expect(capture.texts).toContain('애기봉');
    expect(joinedText(capture)).toContain('Byeollae Byeolgaram');
    expect(joinedText(capture)).toContain('Aegibong · 204 m');
  });
});

describe('south-korea walk pin', () => {
  test('travels from the station to Aegibong', () => {
    const start = pinTip(captureFrame(walkVideo, 0).calls);
    const station = frameAt(walkVideo, 0).screen(byeollaeByeolgaram);
    expect(start[0]).toBeCloseTo(station[0], 3);
    expect(start[1]).toBeCloseTo(station[1], 3);
    const end = pinTip(captureFrame(walkVideo, walkArrives).calls);
    const peak = frameAt(walkVideo, walkArrives).screen(aegibongPeak);
    expect(end[0]).toBeCloseTo(peak[0], 3);
    expect(end[1]).toBeCloseTo(peak[1], 3);
  });

  test('stays on the projected route mid-walk', () => {
    const time = walkStart + (walkArrives - walkStart) / 2;
    const tip = pinTip(captureFrame(walkVideo, time).calls);
    const frame = frameAt(walkVideo, time);
    const route = walkPath(basemap, byeollaeByeolgaram, aegibongPeak, {
      layers: walkLayers,
    }).points.map((point) => frame.screen(point));
    expect(distanceToPolyline(tip, route)).toBeLessThan(1e-3);
  });
});

const flightMarkers = markerMap(flightsVideo);

function flightsPinTip(time: number): Vec2 {
  return pinTip(captureFrame(flightsVideo, time).calls);
}

function projectFlightsRoute(route: LonLat[], time: number): Vec2[] {
  const frame = frameAt(flightsVideo, time);
  return route.map((point) => frame.screen(point));
}

function flightsScreenAt(location: LonLat, time: number): Vec2 {
  return frameAt(flightsVideo, time).screen(location);
}

describe('south-korea flights markers and tracks', () => {
  test('declares ordered flight markers and a duration past arrival', () => {
    const { departMel, arriveTpe, departTpe, arriveIcn } = flightMarkers;
    expect(departMel!).toBeGreaterThan(0);
    expect(arriveTpe!).toBeGreaterThan(departMel!);
    expect(departTpe!).toBeGreaterThan(arriveTpe!);
    expect(arriveIcn!).toBeGreaterThan(departTpe!);
    expect(flightsVideo.duration).toBeGreaterThan(arriveIcn!);
  });

  test('uses real tracks that start at MEL, stop at TPE, and end at ICN', () => {
    const { melTpe, tpeIcn } = flightTracks;
    expect(melTpe.route[0]).toEqual(flightAirports.mel);
    expect(melTpe.route.at(-1)).toEqual(flightAirports.tpe);
    expect(tpeIcn.route[0]).toEqual(flightAirports.tpe);
    expect(tpeIcn.route.at(-1)).toEqual(flightAirports.icn);
    expect(melTpe.route.length).toBeGreaterThan(100);
    expect(tpeIcn.route.length).toBeGreaterThan(40);
    expect(Math.min(...melTpe.route.map(([, lat]) => lat))).toBeLessThan(-37);
    expect(Math.max(...melTpe.route.map(([, lat]) => lat))).toBeCloseTo(25.08, 1);
    expect(Math.max(...tpeIcn.route.map(([, lat]) => lat))).toBeCloseTo(37.46, 1);
  });
});

describe('south-korea flights pin', () => {
  test('stays on each drawn flight track', () => {
    const leg1At =
      flightMarkers.departMel! + (flightMarkers.arriveTpe! - flightMarkers.departMel!) * 0.4;
    const leg2At =
      flightMarkers.departTpe! + (flightMarkers.arriveIcn! - flightMarkers.departTpe!) * 0.4;
    const tip1 = flightsPinTip(leg1At);
    expect(
      distanceToPolyline(tip1, projectFlightsRoute(flightTracks.melTpe.route, leg1At)),
    ).toBeLessThan(1e-3);
    const tip2 = flightsPinTip(leg2At);
    expect(
      distanceToPolyline(tip2, projectFlightsRoute(flightTracks.tpeIcn.route, leg2At)),
    ).toBeLessThan(1e-3);
  });

  test('lands at Melbourne, Taipei, and Incheon', () => {
    const finalTime = flightsVideo.duration - 0.2;
    const checks: [number, LonLat][] = [
      [0, flightAirports.mel],
      [flightMarkers.arriveTpe!, flightAirports.tpe],
      [finalTime, flightAirports.icn],
    ];
    for (const [time, location] of checks) {
      const tip = flightsPinTip(time);
      const expected = flightsScreenAt(location, time);
      expect(tip[0]).toBeCloseTo(expected[0], 3);
      expect(tip[1]).toBeCloseTo(expected[1], 3);
    }
  });
});

describe('south-korea flights camera', () => {
  test('follows the pin and keeps it inside the frame without locking it to centre', () => {
    let offCentreFrames = 0;
    for (let time = 0; time <= flightsVideo.duration; time += 0.25) {
      const tip = flightsPinTip(time);
      expect(tip[0]).toBeGreaterThan(viewport.width * 0.05);
      expect(tip[0]).toBeLessThan(viewport.width * 0.95);
      expect(tip[1]).toBeGreaterThan(viewport.height * 0.05);
      expect(tip[1]).toBeLessThan(viewport.height * 0.95);
      const offset = Math.hypot(tip[0] - viewport.width / 2, tip[1] - viewport.height / 2);
      if (offset > 60) {
        offCentreFrames++;
      }
    }
    expect(offCentreFrames).toBeGreaterThan(10);
  });
});

describe('south-korea flights labels', () => {
  function flightsText(time: number): string {
    return joinedText(captureFrame(flightsVideo, time));
  }

  test('labels each city while it is on screen', () => {
    expect(flightsText(0.2)).toContain('Melbourne');
    expect(flightsText(0.2)).not.toContain('Taipei');
    expect(flightsText(flightMarkers.arriveTpe!)).toContain('Taipei');
    expect(flightsText(flightsVideo.duration - 0.2)).toContain('Incheon');
    for (const code of ['YMML', 'RCTP', 'RKSI']) {
      const seen = [0.2, flightMarkers.arriveTpe!, flightsVideo.duration - 0.2].some((time) =>
        flightsText(time).includes(code),
      );
      expect(seen).toBe(true);
    }
  });

  test('draws no HUD route chip', () => {
    const leg1 = flightMarkers.departMel! + 2;
    const leg2 = flightMarkers.departTpe! + 2;
    expect(flightsText(leg1)).not.toContain('CI58');
    expect(flightsText(leg2)).not.toContain('CI160');
  });
});

const ktxMarkers = markerMap(ktxVideo);

function createBakeCtx(): CanvasRenderingContext2D {
  const { ctx } = createMockContext();
  return new Proxy(ctx, {
    get(target, name) {
      if (name === 'createImageData') {
        return (width: number, height: number) => ({
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4),
        });
      }
      if (name === 'putImageData') {
        return () => {};
      }
      return Reflect.get(target, name);
    },
  });
}

function captureKtx(time: number): FrameCapture {
  registerCanvasPlatform({
    createCanvas: () => ({ canvas: {} as CanvasImageSource, ctx: createBakeCtx() }),
  });
  try {
    return captureFrame(ktxVideo, time);
  } finally {
    resetCanvasPlatform();
  }
}

describe('south-korea ktx route', () => {
  test('uses the Gyeongbu high-speed alignment from Seoul to Busan', () => {
    expect(ktxPath.length).toBeGreaterThan(1500);
    expect(ktxPath[0]![0]).toBeCloseTo(126.97, 1);
    expect(ktxPath[0]![1]).toBeCloseTo(37.55, 1);
    expect(ktxPath.at(-1)![0]).toBeCloseTo(129.04, 1);
    expect(ktxPath.at(-1)![1]).toBeCloseTo(35.11, 1);
    expect(Math.max(...ktxPath.map(([, lat]) => lat))).toBeGreaterThan(37.5);
    expect(Math.min(...ktxPath.map(([, lat]) => lat))).toBeLessThan(35.2);
  });

  test('orders the main stations along the route', () => {
    const { seoul, daejeon, dongdaegu, busan } = ktxStops;
    expect(seoul.fraction).toBe(0);
    expect(daejeon.fraction).toBeGreaterThan(0.3);
    expect(daejeon.fraction).toBeLessThan(0.5);
    expect(dongdaegu.fraction).toBeGreaterThan(0.6);
    expect(dongdaegu.fraction).toBeLessThan(0.8);
    expect(busan.fraction).toBeGreaterThan(0.95);
  });

  test('locates stations from the OSM route station nodes', () => {
    const stops = [ktxStops.seoul, ktxStops.daejeon, ktxStops.dongdaegu, ktxStops.busan];
    for (const stop of stops) {
      expect(stop.korean.length).toBeGreaterThan(0);
      expect(stop.latin.length).toBeGreaterThan(0);
      const nearest = Math.min(
        ...ktxRoute.stations.map((station) =>
          Math.hypot(
            station.location[0] - stop.location[0],
            station.location[1] - stop.location[1],
          ),
        ),
      );
      expect(nearest).toBeLessThan(1e-4);
    }
  });
});

function ktxText(time: number): string {
  return joinedText(captureKtx(time));
}

describe('south-korea ktx scene', () => {
  test('declares ordered markers and a duration past arrival', () => {
    expect(ktxMarkers.departSeoul!).toBeGreaterThan(0);
    expect(ktxMarkers.arriveBusan!).toBeGreaterThan(ktxMarkers.departSeoul!);
    expect(ktxVideo.duration).toBeGreaterThan(ktxMarkers.arriveBusan!);
    expect(ktxVideo.duration).toBeLessThanOrEqual(16);
  });

  test('draws baked city basemaps at both ends of the ride', () => {
    for (const time of [0.2, ktxVideo.duration - 0.2]) {
      const images = captureKtx(time).calls.filter((call) => call.name === 'drawImage');
      expect(images).toHaveLength(2);
    }
  });

  test('draws a terrain hillshade through the middle of the ride', () => {
    const mid = (ktxMarkers.departSeoul! + ktxMarkers.arriveBusan!) / 2;
    const capture = captureKtx(mid);
    const images = capture.calls.filter((call) => call.name === 'drawImage');
    const attributed = joinedText(capture).includes('Terrain: Mapzen');
    expect(images).toHaveLength(attributed ? 1 : 0);
  });

  test('labels every station while it is in view and attributes OSM data', () => {
    const final = ktxText(ktxVideo.duration - 0.2);
    for (const label of ['부산', 'Busan', 'OpenStreetMap']) {
      expect(final).toContain(label);
    }
    for (const label of ['서울', 'Seoul']) {
      expect(ktxText(0.2)).toContain(label);
    }
    for (const label of ['대전', 'Daejeon']) {
      expect(ktxText(5.02)).toContain(label);
    }
    for (const label of ['동대구', 'Dongdaegu']) {
      expect(ktxText(6.23)).toContain(label);
    }
  });
});

const geologyMarkers = markerMap(geologyVideo);

function geologyCameraAt(time: number) {
  return camera3dAt(geologyVideo, time)!;
}

function geologyText(time: number): string {
  return joinedText(captureFrame(geologyVideo, time));
}

describe('south-korea geology schedule', () => {
  test('declares ordered granite markers and a duration past the last one', () => {
    const { bukhansan, seoulgranite, gwanaksan, granites } = geologyMarkers;
    expect(bukhansan!).toBeGreaterThan(0);
    expect(seoulgranite!).toBeGreaterThan(bukhansan!);
    expect(gwanaksan!).toBeGreaterThan(seoulgranite!);
    expect(granites!).toBeGreaterThan(gwanaksan!);
    expect(geologyVideo.duration).toBeGreaterThan(granites!);
  });

  test('highlights granite regions in clockwise story order with fades', () => {
    const { bukhansan, seoulgranite, gwanaksan, granites } = geologyMarkers;
    expect(story.activeAt(bukhansan! - 0.5)).toBeUndefined();
    expect(story.activeAt(bukhansan! + 0.6)?.weight).toBe(1);
    expect(story.activeAt(bukhansan! + 0.6)?.target.key).toBe('bukhansan');
    expect(story.activeAt(seoulgranite! + 1.5)?.target.key).toBe('seoulgranite');
    expect(story.activeAt(gwanaksan! + 1.5)?.target.key).toBe('gwanaksan');
    expect(story.activeAt(granites! + 1.5)?.target.key).toBe('granites');
    expect(story.activeAt(seoulgranite!)).toBeUndefined();
    expect(story.activeAt(seoulgranite! - 0.2)?.weight).toBeLessThan(1);
    expect(story.activeAt(seoulgranite! - 0.2)?.weight).toBeGreaterThan(0);
  });
});

describe('south-korea geology classification', () => {
  test('classifies lithology codes into granite, gneiss, alluvium, and cover', () => {
    const feature = (code: string, era: string): GeoJSONFeature => ({
      type: 'Feature',
      properties: { code, era },
      geometry: null,
    });
    expect(kigamCategory(feature('Jbgr', '현생누대 중생대 쥐라기'))).toBe('Jbgr');
    expect(kigamCategory(feature('Jsgr', '현생누대 중생대 쥐라기'))).toBe('Jsgr');
    expect(kigamCategory(feature('Jdgr', '현생누대 중생대 쥐라기'))).toBe('Jdgr');
    expect(kigamCategory(feature('Jgbgr', '현생누대 중생대 쥐라기'))).toBe('granite');
    expect(kigamCategory(feature('Qa', '현생누대 신생대 제4기'))).toBe('alluvium');
    expect(kigamCategory(feature('수계', '시대 미상'))).toBe('water');
    expect(kigamCategory(feature('PCEbgn', '선캄브리아시대'))).toBe('gneiss');
    expect(kigamCategory(feature('Kct', '현생누대 중생대 백악기'))).toBe('other');
    expect(isGraniteFeature(feature('Jbgr', '현생누대 중생대 쥐라기'))).toBe(true);
    expect(isGraniteFeature(feature('Qa', '현생누대 신생대 제4기'))).toBe(false);
  });
});

describe('south-korea geology clipping', () => {
  test('drops lithology polygons outside the scene extent', () => {
    const polygon = (west: number, south: number, east: number, north: number): GeoJSONFeature => ({
      type: 'Feature',
      properties: { code: 'Jbgr', era: '현생누대 중생대 쥐라기' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [west, south],
            [east, south],
            [east, north],
            [west, north],
            [west, south],
          ],
        ],
      },
    });
    const clipped = clipGeology(
      {
        type: 'FeatureCollection',
        features: [polygon(126.9, 37.5, 127.0, 37.6), polygon(126.6, 37.8, 126.7, 37.85)],
      },
      SCENE_EXTENT,
    );
    expect(clipped.type).toBe('FeatureCollection');
    if (clipped.type === 'FeatureCollection') {
      expect(clipped.features).toHaveLength(1);
    }
  });
});

describe('south-korea geology scene', () => {
  test('tilts and pushes the 3D camera toward the highlighted pluton', () => {
    const intro = geologyCameraAt(0.1);
    const bukhansan = geologyCameraAt(geologyMarkers.bukhansan! + 1.5);
    const bounds = story.targets.find((target) => target.key === 'bukhansan')!.bounds;
    expect(intro.pitch).toBeLessThan(bukhansan.pitch);
    expect(bukhansan.pitch).toBeGreaterThan(50);
    expect(bukhansan.zoom).toBeGreaterThan(intro.zoom);
    expect(bukhansan.lon).toBeGreaterThan(bounds.west);
    expect(bukhansan.lon).toBeLessThan(bounds.east);
    expect(bukhansan.lat).toBeGreaterThan(bounds.south);
    expect(bukhansan.lat).toBeLessThan(bounds.north);
  });

  test('labels the highlighted mountains, legend, and data credits', () => {
    const joined = geologyText(geologyMarkers.gwanaksan! + 1.5);
    for (const label of [
      '관악산',
      'Gwanaksan · 629 m',
      '삼성산',
      '서울 Seoul',
      'Bedrock geology',
      'Daebo granite',
      'KIGAM',
    ]) {
      expect(joined).toContain(label);
    }
    expect(joined).not.toContain('Jdgr');
  });
});

describe('south-korea geology credits and legend', () => {
  test('credits the geology loader and emphasizes other granites in the legend', () => {
    expect(story.targets.find((target) => target.key === 'granites')?.legend).toBe('granite');
    const joined = geologyText(geologyMarkers.granites! + 1.5);
    expect(joined).toContain('KIGAM 1:50,000');
    expect(joined).toContain('CC BY-NC');
    expect(joined).toContain('Other Jurassic granites');
    expect(joined).not.toContain('Terrain: Mapzen');
    expect(joined).not.toContain('Natural Earth');
  });
});

describe('south-korea geology mountains', () => {
  test('shows only primary peaks in the overview and reveals each group when framed', () => {
    const joined = geologyText(0.5);
    for (const label of ['북한산', '불암산', '관악산']) {
      expect(joined).toContain(label);
    }
    for (const label of ['인왕산', '도봉산', '수락산', '삼성산', '남한산성']) {
      expect(joined).not.toContain(label);
    }
    const framed = geologyText(geologyMarkers.seoulgranite! + 1.5);
    for (const label of ['도봉산', '수락산', '용마산']) {
      expect(framed).toContain(label);
    }
  });
});

describe('south-korea geology towns and Bulamsan', () => {
  test('highlights Bulamsan with the place label and labels nearby towns', () => {
    const joined = geologyText(geologyMarkers.seoulgranite! + 1.5);
    for (const label of [
      '불암산',
      'Bulamsan · 508 m',
      '도봉산',
      '수락산',
      '용마산',
      '서울 Seoul',
    ]) {
      expect(joined).toContain(label);
    }
    expect(joined).not.toContain('Jsgr');
  });
});
