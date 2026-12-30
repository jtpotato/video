/** @layout Synthetic benchmark workloads */

import {
  cameraForBounds,
  type CameraKeyframe,
  drawArrival,
  drawCallout,
  drawGeoJSON,
  drawGraticule,
  drawMarker,
  drawOsm,
  drawRoute,
  drawTrain,
  easeInOutQuad,
  type Frame,
  type GeoJSON,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  type GeologyCategory,
  type LonLat,
  type Position,
  reveal,
  scene,
  sequence,
  type ShapeStyle,
  stagger,
  tween,
  type VideoSpec,
} from '../index.ts';
import type { BenchmarkCase } from './benchmark.ts';

const viewport = { width: 1280, height: 720 };

const cameraTrack: CameraKeyframe[] = [
  {
    at: 0,
    value: cameraForBounds({ west: -170, south: -60, east: 170, north: 75 }, viewport, 0.04),
  },
  {
    at: 3,
    value: cameraForBounds({ west: -15, south: 35, east: 25, north: 60 }, viewport, 0.12),
    ease: easeInOutQuad,
  },
  {
    at: 6,
    value: cameraForBounds({ west: -6, south: 38, east: 18, north: 55 }, viewport, 0.15),
    ease: easeInOutQuad,
  },
];

function makeCase(
  name: string,
  render: VideoSpec['render'],
  camera?: CameraKeyframe[],
): BenchmarkCase {
  return {
    name,
    video: {
      name: `bench-${name}`,
      ...viewport,
      fps: 60,
      duration: 6,
      camera,
      render,
    },
  };
}

const drawPrimitives = (frame: Frame): void => {
  const { width, height, time } = frame;
  for (let i = 0; i < 120; i++) {
    const x = ((i * 97 + time * 40) % (width + 80)) - 40;
    const y = ((i * 53) % (height + 80)) - 40;
    frame.rect(
      { x, y, width: 44, height: 26 },
      { fill: '#1e3154', stroke: '#43618f', lineWidth: 1.5 },
    );
  }
  for (let i = 0; i < 80; i++) {
    const x = (i * 131) % width;
    const y = (i * 71 + time * 30) % height;
    frame.circle([x, y], 12 + (i % 5), {
      fill: '#58d5ff',
      alpha: 0.35,
      stroke: '#e2e8f0',
      lineWidth: 2,
    });
  }
  for (let i = 0; i < 40; i++) {
    const y = (i * 19) % height;
    frame.roundedRect({ x: 20 + i * 6, y, width: 160, height: 32 }, 8, { fill: '#2c4d7a' });
    frame.polyline(
      [
        [0, y],
        [width, y + 20],
      ],
      { stroke: '#43618f', lineWidth: 1, lineDash: [8, 6] },
    );
    frame.arrow([20, y + 16], [160, y + 16], { stroke: '#58d5ff' });
  }
};

const drawText = (frame: Frame): void => {
  for (let i = 0; i < 60; i++) {
    frame.text(
      `Label ${i} · ${frame.time.toFixed(2)}s`,
      40 + (i % 10) * 120,
      50 + Math.floor(i / 10) * 110,
      {
        fontSize: 18 + (i % 4) * 6,
        fontWeight: i % 3 === 0 ? 700 : 400,
        color: '#e2e8f0',
        strokeColor: '#081122',
        strokeWidth: 4,
        maxWidth: 100,
      },
    );
  }
  frame.text(
    'Wrapped benchmark copy for measuring multiline text layout and stroke.',
    40,
    frame.height - 60,
    {
      fontSize: 28,
      maxWidth: 600,
      lineHeight: 26,
    },
  );
};

function drawWorldGrid(frame: Frame): void {
  frame.withCamera(frame.camera, () => {
    for (let lon = -180; lon <= 180; lon += 10) {
      frame.line([lon * 10, -900], [lon * 10, 900], { stroke: '#43618f', lineWidth: 1 });
    }
    for (let lat = -75; lat <= 75; lat += 10) {
      frame.line([-1800, -lat * 10], [1800, -lat * 10], { stroke: '#43618f', lineWidth: 1 });
    }
    for (let i = 0; i < 30; i++) {
      const x = -1400 + (i % 6) * 480;
      const y = -600 + Math.floor(i / 6) * 280;
      frame.polygon(
        [
          [
            [x, y],
            [x + 220, y],
            [x + 220, y + 140],
            [x, y + 140],
          ],
        ],
        {
          fill: '#1e3154',
          alpha: 0.6,
        },
      );
    }
  });
}

function createSyntheticWorld(): GeoJSON {
  const features: GeoJSONFeature[] = [];
  for (let i = 0; i < 240; i++) {
    const cx = -165 + (i % 24) * 14;
    const cy = -55 + Math.floor(i / 24) * 20;
    const ring: Position[] = Array.from({ length: 8 }, (_, corner) => {
      const angle = (corner / 8) * Math.PI * 2;
      return [cx + Math.cos(angle) * 5, cy + Math.sin(angle) * 5];
    });
    ring.push(ring[0]!);
    features.push({
      type: 'Feature',
      id: String(i),
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  }
  return { type: 'FeatureCollection', features };
}

const syntheticWorld = createSyntheticWorld();

const drawGeoJSONCase = (frame: Frame): void => {
  drawGraticule(frame, { step: 15, alpha: 0.45, labels: true });
  drawGeoJSON(frame, syntheticWorld, {
    fill: frame.theme.land,
    stroke: frame.theme.border,
    lineWidth: 1.2,
    featureStyle: (feature) =>
      Number(feature.id) % 17 === 0 ? { fill: '#2c4d7a', alpha: 0.8 } : undefined,
  });
};

const route: LonLat[] = [
  [-0.1276, 51.5072],
  [2.3522, 48.8566],
  [12.4964, 41.9028],
  [24.9384, 60.1699],
];

const drawOverlays = (frame: Frame): void => {
  drawRoute(frame, {
    points: route,
    progress: 0.3 + 0.7 * tween(frame.time, 0, 5),
    color: frame.theme.accent,
    width: 7,
    head: true,
  });
  for (let i = 0; i < 24; i++) {
    drawMarker(frame, {
      location: [-12 + (i % 8) * 5, 38 + Math.floor(i / 8) * 7] as LonLat,
      label: `City ${i}`,
      color: i % 2 === 0 ? '#58d5ff' : '#ffcf5c',
      pulse: (frame.time * 0.55 + i * 0.04) % 1,
    });
  }
  drawCallout(frame, { at: [frame.width * 0.5, frame.height * 0.5], text: 'Overlay benchmark' });
};

const drawSceneLayers = sequence(
  (frame) => {
    drawGraticule(frame, { step: 20, alpha: 0.4 });
  },
  scene({ in: 0, fadeIn: 0.5, out: 4, fadeOut: 0.6 }, drawPrimitives),
  scene({ in: 1, fadeIn: 0.4, out: 5, fadeOut: 0.6 }, drawText),
  scene({ in: 2, fadeIn: 0.5, out: 6, fadeOut: 0.5 }, (frame) => {
    for (let i = 0; i < 20; i++) {
      reveal(frame, { in: 2 + i * 0.1 }, () => {
        frame.circle(
          [100 + i * 55, frame.height - 80],
          14 + stagger(frame.time, { index: i, start: 2, step: 0.05, duration: 0.4 }) * 8,
          {
            fill: '#ffcf5c',
            stroke: '#081122',
            lineWidth: 2,
          },
        );
      });
    }
  }),
);

const transitTrack: LonLat[] = [
  [127.0794, 37.6696],
  [127.091, 37.6691],
  [127.104, 37.6684],
  [127.1163, 37.6678],
];

const transitCamera: CameraKeyframe[] = [
  {
    at: 0,
    value: cameraForBounds(
      { west: 127.07, south: 37.658, east: 127.125, north: 37.678 },
      viewport,
      0.08,
    ),
  },
  {
    at: 6,
    value: cameraForBounds(
      { west: 127.095, south: 37.661, east: 127.124, north: 37.675 },
      viewport,
      0.12,
    ),
    ease: easeInOutQuad,
  },
];

const drawTransit = (frame: Frame): void => {
  drawArrival(frame, {
    points: transitTrack,
    start: 0.4,
    duration: 4.4,
    label: 'ByeollaeByeolgaram',
    code: '408',
  });
  drawTrain(frame, {
    points: transitTrack,
    progress: 1 - tween(frame.time, 1, 4),
    color: '#ffcf5c',
  });
};

const geologyCategories: Record<string, GeologyCategory> = {
  granite: { label: 'Granite', color: '#e08a9b', extrude: 900 },
  schist: { label: 'Schist', color: '#8fb0d8', extrude: 400 },
  gneiss: { label: 'Gneiss', color: '#a8c6a1', extrude: 250 },
  sediment: { label: 'Sediment', color: '#e6cf9a', extrude: 0 },
};

function createSyntheticGeology(): GeoJSON {
  const units = Object.keys(geologyCategories);
  const features: GeoJSONFeature[] = [];
  for (let row = 0; row < 12; row++) {
    for (let col = 0; col < 16; col++) {
      const west = 126.9 + col * 0.01;
      const south = 37.48 + row * 0.01;
      const east = west + 0.009;
      const north = south + 0.009;
      const ring: Position[] = [
        [west, south],
        [east, south],
        [east + 0.001, north],
        [west, north],
        [west, south],
      ];
      features.push({
        type: 'Feature',
        id: `${row}-${col}`,
        properties: { unit: units[(row * 7 + col * 3) % units.length] },
        geometry: { type: 'Polygon', coordinates: [ring] },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

const syntheticGeology = createSyntheticGeology();

const drawGeologyCase = (frame: Frame): void => {
  frame.geology(syntheticGeology, { categories: geologyCategories, highlight: 'granite' });
  frame.geologyLegend(geologyCategories, { highlight: 'granite', title: 'Bedrock' });
};

const geologyCase: BenchmarkCase = {
  name: 'geology3d',
  video: {
    name: 'bench-geology3d',
    ...viewport,
    fps: 60,
    duration: 6,
    camera3d: [
      [0, { lon: 126.98, lat: 37.54, zoom: 500, pitch: 20, heading: 0 }],
      [6, { lon: 126.97, lat: 37.54, zoom: 900, pitch: 60, heading: 25 }],
    ],
    render: drawGeologyCase,
  },
};

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function boxRing(west: number, south: number, east: number, north: number): Position[] {
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

function cityFeature(layer: string, geometry: GeoJSONFeature['geometry']): GeoJSONFeature {
  return { type: 'Feature', properties: { layer }, geometry };
}

const CITY_BOUNDS = { west: 126.6, south: 37.3, east: 127.4, north: 37.8 };

function cityPolygons(layer: string, count: number, random: () => number): GeoJSONFeature[] {
  const features: GeoJSONFeature[] = [];
  for (let i = 0; i < count; i++) {
    const west = CITY_BOUNDS.west + random() * 0.79;
    const south = CITY_BOUNDS.south + random() * 0.49;
    const width = 0.00005 + random() * 0.00035;
    const height = 0.00004 + random() * 0.00025;
    features.push(
      cityFeature(layer, {
        type: 'Polygon',
        coordinates: [boxRing(west, south, west + width, south + height)],
      }),
    );
  }
  return features;
}

function cityLines(
  layer: string,
  count: number,
  random: () => number,
  lengthRange: [number, number],
): GeoJSONFeature[] {
  const features: GeoJSONFeature[] = [];
  for (let i = 0; i < count; i++) {
    const vertical = random() < 0.5;
    const x = CITY_BOUNDS.west + random() * 0.79;
    const y = CITY_BOUNDS.south + random() * 0.49;
    const length = lengthRange[0] + random() * (lengthRange[1] - lengthRange[0]);
    const end = vertical ? ([x, y + length] as Position) : ([x + length, y] as Position);
    features.push(cityFeature(layer, { type: 'LineString', coordinates: [[x, y], end] }));
  }
  return features;
}

function createSyntheticCity(): GeoJSONFeatureCollection {
  const random = seededRandom(417);
  const features = [
    ...cityPolygons('green', 100, random),
    ...cityPolygons('water', 10, random),
    ...cityPolygons('building', 12000, random),
    ...cityLines('road_major', 40, random, [0.08, 0.4]),
    ...cityLines('road_minor', 600, random, [0.008, 0.05]),
    ...cityLines('road_path', 800, random, [0.0005, 0.004]),
  ];
  return { type: 'FeatureCollection', features };
}

const syntheticCity = createSyntheticCity();

const cityZoomCamera: CameraKeyframe[] = [
  {
    at: 0,
    value: cameraForBounds({ west: 126.79, south: 37.46, east: 127.11, north: 37.64 }, viewport, 0),
  },
  {
    at: 3,
    value: cameraForBounds(
      { west: 126.9, south: 37.49375, east: 127.1, north: 37.60625 },
      viewport,
      0,
    ),
    ease: easeInOutQuad,
  },
  {
    at: 6,
    value: cameraForBounds(
      { west: 127.0, south: 37.471875, east: 127.1, north: 37.528125 },
      viewport,
      0,
    ),
    ease: easeInOutQuad,
  },
];

const cityStyles: Record<string, ShapeStyle> = {
  green: { fill: '#dbe7d5' },
  water: { fill: '#d8e4ec', stroke: '#a9c6d8', lineWidth: 2.2 },
  building: { fill: '#e6e3dc' },
  road_major: { stroke: '#ffffff', lineWidth: 5 },
  road_minor: { stroke: '#ffffff', lineWidth: 2.2 },
  road_path: { stroke: '#d8d3c8', lineWidth: 1.2 },
};

const cityLod = {
  layerMinSize: { building: 1.2, road_minor: 2.5, road_path: 2.5 },
};

const cityFeatureStyle = (feature: GeoJSONFeature): ShapeStyle | undefined =>
  cityStyles[String(feature.properties?.layer)];

const drawCityZoomCase = (frame: Frame): void => {
  drawGeoJSON(frame, syntheticCity, {
    featureStyle: cityFeatureStyle,
    lod: cityLod,
  });
};

const drawOsmCityCase = (frame: Frame): void => {
  drawOsm(frame, syntheticCity, { variant: 'light' });
};

/** Built-in deterministic workloads covering the main renderer hot paths. */
export function createDefaultCases(): BenchmarkCase[] {
  return [
    makeCase('primitives', drawPrimitives),
    makeCase('text', drawText),
    makeCase('camera', drawWorldGrid, cameraTrack),
    makeCase('geojson', drawGeoJSONCase, cameraTrack),
    makeCase('cityZoom', drawCityZoomCase, cityZoomCamera),
    makeCase('osmCity', drawOsmCityCase, cityZoomCamera),
    makeCase('overlays', drawOverlays, cameraTrack),
    makeCase('transit', drawTransit, transitCamera),
    geologyCase,
    makeCase('scenes', drawSceneLayers),
  ];
}
