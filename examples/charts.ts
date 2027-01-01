/** @layout Example: chart layers — bars, bar race, line/area charts, donut, color scale, choropleth */

import {
  areaChart,
  barRace,
  bars,
  choroplethStyle,
  colorScale,
  donut,
  type GeoJSONFeatureCollection,
  lineChart,
  progress,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Chart layers';
export const summary =
  'Plate-backed cards for bars, bar race, line/area charts, donut, colorScale, and choroplethStyle.';

const cues = timeline({
  bars: 0.3,
  race: 3.5,
  lines: 6.6,
  donut: 9.8,
  map: 12.8,
  outro: 15.8,
});

const BARS = [
  { label: 'China', value: 820 },
  { label: 'Europe', value: 610 },
  { label: 'USA', value: 540 },
  { label: 'India', value: 390 },
  { label: 'Japan', value: 250 },
];

const RACE_YEARS = [2019, 2020, 2021, 2022, 2023];
const RACE_ROWS = [
  {
    key: 'solar',
    label: 'Solar',
    values: { 2019: 100, 2020: 140, 2021: 190, 2022: 250, 2023: 330 },
  },
  { key: 'wind', label: 'Wind', values: { 2019: 80, 2020: 105, 2021: 135, 2022: 170, 2023: 210 } },
  {
    key: 'hydro',
    label: 'Hydro',
    values: { 2019: 150, 2020: 155, 2021: 162, 2022: 168, 2023: 175 },
  },
  {
    key: 'nuclear',
    label: 'Nuclear',
    values: { 2019: 120, 2020: 122, 2021: 124, 2022: 126, 2023: 128 },
  },
  { key: 'coal', label: 'Coal', values: { 2019: 260, 2020: 240, 2021: 210, 2022: 175, 2023: 140 } },
  { key: 'gas', label: 'Gas', values: { 2019: 200, 2020: 195, 2021: 185, 2022: 170, 2023: 150 } },
  { key: 'bio', label: 'Bio', values: { 2019: 60, 2020: 68, 2021: 75, 2022: 84, 2023: 92 } },
];

const LINE_SERIES = [
  {
    name: 'Active users',
    points: [
      [2018, 4.2],
      [2019, 4.8],
      [2020, 5.1],
      [2021, 5.9],
      [2022, 6.4],
      [2023, 7.1],
      [2024, 7.8],
      [2025, 8.6],
    ] as [number, number][],
  },
  {
    name: 'Paying users',
    points: [
      [2018, 1.4],
      [2019, 1.7],
      [2020, 1.9],
      [2021, 2.4],
      [2022, 2.7],
      [2023, 3.2],
      [2024, 3.6],
      [2025, 4.2],
    ] as [number, number][],
  },
];
const AREA_SERIES = [
  {
    name: 'Wind',
    points: [
      [2018, 120],
      [2019, 135],
      [2020, 150],
      [2021, 168],
      [2022, 180],
      [2023, 200],
      [2024, 220],
      [2025, 240],
    ] as [number, number][],
  },
];

const DONUT = [
  { label: 'Wind', value: 38 },
  { label: 'Solar', value: 27 },
  { label: 'Hydro', value: 19 },
  { label: 'Other', value: 16 },
];

const STOPS: [number, string][] = [
  [0, '#16305c'],
  [0.55, '#2f86d3'],
  [1, '#8fe9ff'],
];
const REGIONS: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: Array.from({ length: 8 }, (_, index) => {
    const column = index % 4;
    const row = Math.floor(index / 4);
    const west = -60 + column * 30;
    const north = 30 - row * 30;
    const ring: [number, number][] = [
      [west, north],
      [west + 28, north],
      [west + 28, north - 28],
      [west, north - 28],
      [west, north],
    ];
    return {
      type: 'Feature',
      properties: { name: `R${index + 1}` },
      geometry: { type: 'Polygon', coordinates: [ring] },
    };
  }),
};
const REGION_VALUES = { R1: 12, R2: 28, R3: 45, R4: 63, R5: 51, R6: 77, R7: 86, R8: 100 };
const GRADIENT = colorScale(STOPS, [0, 100]);
const REGION_STYLE = choroplethStyle(REGION_VALUES, { key: 'name', scale: GRADIENT });

export default video({
  name: 'charts',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  theme: { background: '#081122' },
  camera: [[0, [-64, -36, 64, 36, 0.1]]],
  render: [
    (f) => f.clear(),
    [
      'bars',
      'race',
      (f) => f.text('Bars', 36, 22, { size: 30, weight: 700, align: 'left', baseline: 'top' }),
    ],
    [
      'bars',
      'race',
      (f) =>
        f.text('Horizontal', 518, 22, { size: 30, weight: 700, align: 'left', baseline: 'top' }),
    ],
    bars({
      data: BARS,
      unit: 'k',
      orientation: 'vertical',
      fontSize: 17,
      corner: 'bottom-left',
      inset: 24,
      width: 424,
      height: 426,
      reveal: { at: 'bars', duration: 0.9, stagger: 0.12 },
      at: 'bars',
      until: 'race',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    bars({
      data: BARS,
      unit: 'k',
      corner: 'bottom-right',
      inset: 24,
      width: 424,
      height: 426,
      reveal: progress('bars', 1.1),
      stagger: 0.25,
      at: 'bars',
      until: 'race',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    [
      'race',
      'lines',
      (f) => f.text('Bar race', 36, 22, { size: 30, weight: 700, align: 'left', baseline: 'top' }),
    ],
    barRace({
      rows: RACE_ROWS,
      years: RACE_YEARS,
      rect: [36, 68, 888, 444],
      at: 'race',
      duration: 2.7,
      top: 6,
      until: 'lines',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    [
      'lines',
      'donut',
      (f) =>
        f.text('Line chart', 36, 22, { size: 30, weight: 700, align: 'left', baseline: 'top' }),
    ],
    [
      'lines',
      'donut',
      (f) =>
        f.text('Area chart', 500, 22, { size: 30, weight: 700, align: 'left', baseline: 'top' }),
    ],
    lineChart({
      series: LINE_SERIES,
      axes: { x: 'Year', y: 'Users (M)' },
      rect: [28, 66, 436, 446],
      smooth: true,
      points: true,
      reveal: { at: 'lines', duration: 1.1, stagger: 0.25 },
      at: 'lines',
      until: 'donut',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    areaChart({
      series: AREA_SERIES,
      axes: { x: 'Year', y: 'GWh' },
      rect: [496, 66, 436, 446],
      smooth: true,
      reveal: { at: 'lines', duration: 1.1, stagger: 0.25 },
      at: 'lines',
      until: 'donut',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    [
      'donut',
      'map',
      (f) => f.text('Donut', 36, 22, { size: 30, weight: 700, align: 'left', baseline: 'top' }),
    ],
    donut({
      data: DONUT,
      center: [292, 306],
      radius: 118,
      thickness: 0.38,
      centerLabel: 'Renewables',
      centerValue: '73%',
      unit: '%',
      legendAt: [500, 306],
      reveal: progress('donut', 1.2),
      at: 'donut',
      until: 'map',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    [
      'map',
      'outro',
      (f) =>
        f.text('Choropleth', 36, 22, { size: 30, weight: 700, align: 'left', baseline: 'top' }),
    ],
    [
      'map',
      'outro',
      (f) => {
        f.geo(REGIONS, REGION_STYLE);
        f.text('choroplethStyle + colorScale', 896, 28, {
          size: 20,
          align: 'right',
          baseline: 'top',
          color: f.theme.muted,
        });
        for (let index = 0; index < 24; index++) {
          f.rect([44 + index * 14, 474, 14, 22], { fill: GRADIENT((index / 23) * 100) });
        }
        f.text('0', 44, 504, {
          size: 18,
          color: f.theme.muted,
          align: 'left',
          baseline: 'top',
        });
        f.text('100', 44 + 24 * 14, 504, {
          size: 18,
          color: f.theme.muted,
          align: 'right',
          baseline: 'top',
        });
      },
    ],
  ],
});
