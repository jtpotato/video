/** @layout Jet Lag demo geography: synthetic Benelux-style basemap and team region polygons */

import type { GeoJSONFeatureCollection } from '@video/renderer';

const line = (
  layer: string,
  coordinates: [number, number][],
): GeoJSONFeatureCollection['features'][number] => ({
  type: 'Feature',
  properties: { layer },
  geometry: { type: 'LineString', coordinates },
});

const polygon = (
  layer: string,
  coordinates: [number, number][],
  extra: Record<string, string> = {},
): GeoJSONFeatureCollection['features'][number] => ({
  type: 'Feature',
  properties: { layer, ...extra },
  geometry: { type: 'Polygon', coordinates: [[...coordinates, coordinates[0]!]] },
});

const roads: [number, number][][] = [
  [
    [2.0, 50.1],
    [3.1, 50.6],
    [4.2, 51.2],
    [5.4, 51.9],
  ],
  [
    [2.2, 51.9],
    [3.5, 51.5],
    [4.8, 51.0],
    [6.2, 50.6],
  ],
  [
    [3.0, 49.5],
    [3.6, 50.4],
    [4.4, 51.2],
    [5.2, 52.1],
  ],
  [
    [2.1, 50.8],
    [3.8, 50.4],
    [5.4, 50.5],
    [6.3, 51.3],
  ],
];

const minor: [number, number][][] = [
  [
    [2.4, 50.0],
    [2.6, 51.0],
    [2.3, 51.7],
  ],
  [
    [3.6, 49.6],
    [3.8, 50.8],
    [4.0, 52.0],
  ],
  [
    [4.9, 49.7],
    [5.1, 50.7],
    [5.3, 51.8],
  ],
  [
    [5.8, 50.0],
    [5.9, 51.0],
    [6.0, 51.9],
  ],
  [
    [2.5, 50.5],
    [4.0, 50.6],
    [5.6, 50.3],
  ],
  [
    [2.8, 51.4],
    [4.4, 51.5],
    [6.0, 51.4],
  ],
];

export const basemap: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    polygon('ocean', [
      [2.0, 51.9],
      [2.7, 52.2],
      [2.0, 52.2],
    ]),
    polygon('ocean', [
      [5.7, 49.4],
      [6.4, 49.4],
      [6.4, 50.1],
      [6.0, 49.8],
    ]),
    polygon('green', [
      [3.2, 50.9],
      [3.7, 50.9],
      [3.7, 51.25],
      [3.2, 51.25],
    ]),
    polygon('green', [
      [4.7, 50.2],
      [5.2, 50.2],
      [5.2, 50.5],
      [4.7, 50.5],
    ]),
    polygon('water', [
      [2.6, 51.7],
      [3.0, 51.5],
      [3.4, 51.55],
      [3.9, 51.35],
      [4.5, 51.45],
      [5.0, 51.25],
    ]),
    ...roads.map((path) => line('road_major', path)),
    ...minor.map((path) => line('road_minor', path)),
    polygon('building', [
      [3.9, 51.1],
      [4.05, 51.1],
      [4.05, 51.2],
      [3.9, 51.2],
    ]),
    polygon('building', [
      [4.4, 50.7],
      [4.55, 50.7],
      [4.55, 50.8],
      [4.4, 50.8],
    ]),
  ],
};

export const regions: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    polygon(
      'region',
      [
        [2.0, 50.4],
        [3.6, 50.4],
        [4.2, 50.9],
        [4.0, 51.7],
        [2.7, 52.2],
        [2.0, 52.2],
      ],
      { team: 'red' },
    ),
    polygon(
      'region',
      [
        [4.2, 50.9],
        [6.4, 50.6],
        [6.4, 51.5],
        [5.2, 52.1],
        [4.0, 51.7],
      ],
      { team: 'blue' },
    ),
    polygon(
      'region',
      [
        [3.6, 49.4],
        [6.4, 49.4],
        [6.4, 50.6],
        [4.2, 50.9],
        [3.6, 50.4],
        [3.0, 49.8],
      ],
      { team: 'yellow' },
    ),
  ],
};
