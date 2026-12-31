/** Synthetic high-zoom street grid and vector scenes for camera precision checks. */

import {
  type Camera,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  type GeoJSONStyle,
  type ShapeStyle,
  video,
  worldToLonLat,
} from '@video/renderer';

export const HIGH_ZOOM_CENTER: [number, number] = [3696, 2512];
export const HIGH_ZOOM_CAMERA: Camera = {
  x: HIGH_ZOOM_CENTER[0],
  y: HIGH_ZOOM_CENTER[1],
  zoom: 31400,
  rotation: 0,
};

const VIEW = { width: 320, height: 180 };
const GRID_STEP = 0.001;
const GRID_HALF = 4;

function lonLatAt(x: number, y: number): [number, number] {
  return worldToLonLat([x, y]);
}

function lineFeature(from: [number, number], to: [number, number], id: string): GeoJSONFeature {
  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'LineString',
      coordinates: [lonLatAt(from[0], from[1]), lonLatAt(to[0], to[1])],
    },
  };
}

function blockFeature(x: number, y: number, id: string): GeoJSONFeature {
  const w = GRID_STEP * 0.6;
  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          lonLatAt(x, y),
          lonLatAt(x + w, y),
          lonLatAt(x + w, y + w),
          lonLatAt(x, y + w),
          lonLatAt(x, y),
        ],
      ],
    },
  };
}

function buildGrid(): GeoJSONFeatureCollection {
  const [cx, cy] = HIGH_ZOOM_CENTER;
  const features: GeoJSONFeature[] = [];
  const span = GRID_HALF * GRID_STEP;
  for (let i = -GRID_HALF; i <= GRID_HALF; i++) {
    const offset = i * GRID_STEP;
    features.push(
      lineFeature([cx + offset, cy - span], [cx + offset, cy + span], `v${i}`),
      lineFeature([cx - span, cy + offset], [cx + span, cy + offset], `h${i}`),
    );
  }
  for (let i = -2; i <= 2; i++) {
    for (let j = -1; j <= 1; j++) {
      features.push(
        blockFeature(cx + i * GRID_STEP + 0.0002, cy + j * GRID_STEP + 0.0002, `b${i}:${j}`),
      );
    }
  }
  return { type: 'FeatureCollection', features };
}

export const highZoomGrid = buildGrid();

export function precisionScene(camera: Camera) {
  return video({
    name: 'camera-precision',
    width: VIEW.width,
    height: VIEW.height,
    fps: 60,
    duration: 1,
    camera: [[0, camera]],
    render: [
      (f) => f.clear('#101418'),
      (f) => f.geo(highZoomGrid, { stroke: '#f4efe6', fill: '#3b4d63', lineWidth: 2 }),
    ],
  });
}

function polygonFeature(cx: number, cy: number): GeoJSONFeature {
  return {
    type: 'Feature',
    properties: { kind: 'block' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          lonLatAt(cx - 0.0015, cy - 0.001),
          lonLatAt(cx + 0.0015, cy - 0.001),
          lonLatAt(cx + 0.0015, cy + 0.001),
          lonLatAt(cx - 0.0015, cy + 0.001),
          lonLatAt(cx - 0.0015, cy - 0.001),
        ],
      ],
    },
  };
}

function localFeatures(center: [number, number]): GeoJSONFeature[] {
  const [cx, cy] = center;
  return [
    polygonFeature(cx, cy),
    {
      ...lineFeature([cx - 0.003, cy - 0.0015], [cx + 0.003, cy + 0.0015], 'solid'),
      properties: { kind: 'solid' },
    },
    {
      ...lineFeature([cx - 0.003, cy + 0.0015], [cx + 0.003, cy - 0.0015], 'dash'),
      properties: { kind: 'dash' },
    },
    {
      type: 'Feature',
      properties: { kind: 'dot' },
      geometry: { type: 'Point', coordinates: lonLatAt(cx + 0.0005, cy + 0.0005) },
    },
  ];
}

function featureStyle(feature: GeoJSONFeature): ShapeStyle | undefined {
  const kind = feature.properties?.kind;
  if (kind === 'block') {
    return { fill: '#3b4d63' };
  }
  if (kind === 'dash') {
    return { stroke: '#f4efe6', lineWidth: 2, lineDash: [4, 4] };
  }
  if (kind === 'dot') {
    return { fill: '#ffcc44', stroke: '#f4efe6', lineWidth: 2 };
  }
  return { stroke: '#f4efe6', lineWidth: 2 };
}

export function vectorScene(center: [number, number], rotation: number) {
  const data: GeoJSONFeatureCollection = {
    type: 'FeatureCollection',
    features: localFeatures(center),
  };
  const style: GeoJSONStyle = { featureStyle, radius: 5 };
  return video({
    name: 'camera-vectors',
    width: VIEW.width,
    height: VIEW.height,
    fps: 60,
    duration: 1,
    camera: [[0, { x: center[0], y: center[1], zoom: HIGH_ZOOM_CAMERA.zoom, rotation }]],
    render: [(f) => f.clear('#101418'), (f) => f.geo(data, style)],
  });
}

export function graticuleScene(camera: Camera) {
  return video({
    name: 'camera-graticule',
    width: VIEW.width,
    height: VIEW.height,
    fps: 60,
    duration: 1,
    camera: [[0, camera]],
    render: [
      (f) => f.clear('#101418'),
      (f) => f.grid({ step: 15, labels: false, stroke: '#f4efe6', lineWidth: 2, alpha: 1 }),
    ],
  });
}
