/** Synthetic high-zoom street grid around world x≈3.7e3 for camera precision checks. */

import {
  type Camera,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  video,
  worldToLonLat,
} from '@video/renderer';

export const HIGH_ZOOM_CENTER: [number, number] = [3696.4375, 2514];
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
  for (let i = -GRID_HALF; i <= GRID_HALF; i++) {
    const offset = i * GRID_STEP;
    const span = GRID_HALF * GRID_STEP;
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
