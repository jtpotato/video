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
  'Declarative bars, bar-race, line/area charts, donut, colorScale, and choroplethStyle layers.';

const cues = timeline({
  bars: 0.3,
  race: 3.5,
  raceEnd: ['race', 2.8],
  lines: 6.8,
  donut: 10,
  map: 13,
  outro: 16,
});

const BARS = [
  { label: 'China', value: 820 },
  { label: 'Europe', value: 610 },
  { label: 'USA', value: 540 },
  { label: 'India', value: 390 },
  { label: 'Japan', value: 250 },
];
const BAR_FORMAT = (value: number): string => `${value}k`;

const RACE_STEPS = ['2019', '2020', '2021', '2022', '2023'];
const RACE = [
  { label: 'Solar', values: [100, 140, 190, 250, 330] },
  { label: 'Wind', values: [80, 105, 135, 170, 210] },
  { label: 'Hydro', values: [150, 155, 162, 168, 175] },
  { label: 'Nuclear', values: [120, 122, 124, 126, 128] },
  { label: 'Coal', values: [260, 240, 210, 175, 140] },
  { label: 'Gas', values: [200, 195, 185, 170, 150] },
  { label: 'Bio', values: [60, 68, 75, 84, 92] },
];

const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8'];
const LINE_SERIES = [
  { label: 'Active users', values: [4.2, 4.8, 5.1, 5.9, 6.4, 7.1, 7.8, 8.6] },
  { label: 'Paying users', values: [1.4, 1.7, 1.9, 2.4, 2.7, 3.2, 3.6, 4.2] },
];
const AREA_SERIES = [
  { label: 'Wind', values: [120, 135, 150, 168, 180, 200, 220, 240] },
  { label: 'Solar', values: [70, 82, 96, 110, 130, 150, 172, 195] },
  { label: 'Hydro', values: [150, 152, 155, 158, 160, 163, 166, 168] },
];

const DONUT = [
  { label: 'Wind', value: 38 },
  { label: 'Solar', value: 27 },
  { label: 'Hydro', value: 19 },
  { label: 'Other', value: 16 },
];
const PERCENT_FORMAT = (value: number): string => `${value}%`;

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
const REGION_STYLE = choroplethStyle(REGION_VALUES, {
  stops: STOPS,
  domain: [0, 100],
  property: 'name',
  base: { stroke: '#081122', lineWidth: 3 },
});
const GRADIENT = colorScale(STOPS, [0, 100]);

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
      (f) => f.text('Bars', 44, 40, { size: 34, weight: 700, align: 'left', baseline: 'top' }),
    ],
    [
      'bars',
      'race',
      (f) =>
        f.text('Horizontal', 500, 40, { size: 34, weight: 700, align: 'left', baseline: 'top' }),
    ],
    bars({
      rect: [40, 100, 420, 396],
      data: BARS,
      fontSize: 18,
      valueFormat: BAR_FORMAT,
      reveal: { at: 'bars', duration: 0.9, stagger: 0.12 },
      at: 'bars',
      until: 'race',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    bars({
      rect: [500, 100, 420, 396],
      data: BARS,
      orientation: 'horizontal',
      valueFormat: BAR_FORMAT,
      progress: progress('bars', 1.1),
      at: 'bars',
      until: 'race',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    [
      'race',
      'lines',
      (f) => f.text('Bar race', 64, 40, { size: 38, weight: 700, align: 'left', baseline: 'top' }),
    ],
    barRace({
      rect: [64, 100, 832, 396],
      data: RACE,
      steps: RACE_STEPS,
      start: 'race',
      end: 'raceEnd',
      top: 6,
      at: 'race',
      until: 'lines',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    [
      'lines',
      'donut',
      (f) =>
        f.text('Line chart', 44, 40, { size: 34, weight: 700, align: 'left', baseline: 'top' }),
    ],
    [
      'lines',
      'donut',
      (f) =>
        f.text('Stacked area', 500, 40, { size: 34, weight: 700, align: 'left', baseline: 'top' }),
    ],
    lineChart({
      rect: [40, 100, 420, 390],
      series: LINE_SERIES,
      labels: QUARTERS,
      smooth: true,
      points: true,
      valueFormat: (value) => `${value}M`,
      reveal: { at: 'lines', duration: 1.1, stagger: 0.25 },
      at: 'lines',
      until: 'donut',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    areaChart({
      rect: [500, 100, 420, 390],
      series: AREA_SERIES,
      labels: QUARTERS,
      stacked: true,
      smooth: true,
      valueFormat: (value) => `${value}GWh`,
      reveal: { at: 'lines', duration: 1.1, stagger: 0.25 },
      at: 'lines',
      until: 'donut',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    [
      'donut',
      'map',
      (f) => f.text('Donut', 64, 40, { size: 38, weight: 700, align: 'left', baseline: 'top' }),
    ],
    donut({
      center: [310, 292],
      radius: 128,
      thickness: 0.38,
      data: DONUT,
      centerLabel: 'Renewables',
      centerValue: '73%',
      legendAt: [520, 292],
      valueFormat: PERCENT_FORMAT,
      progress: progress('donut', 1.2),
      at: 'donut',
      until: 'map',
      enter: { type: 'fade', duration: 0.25 },
      exit: 'fade',
    }),
    [
      'map',
      'outro',
      (f) =>
        f.text('Choropleth', 44, 40, { size: 34, weight: 700, align: 'left', baseline: 'top' }),
    ],
    [
      'map',
      'outro',
      (f) => {
        f.geo(REGIONS, { featureStyle: REGION_STYLE });
        f.text('choroplethStyle + colorScale', 896, 46, {
          size: 22,
          align: 'right',
          baseline: 'top',
          color: f.theme.muted,
        });
        for (let index = 0; index < 24; index++) {
          f.rect([44 + index * 14, 476, 14, 22], { fill: GRADIENT((index / 23) * 100) });
        }
        f.text('0', 44, 506, {
          size: 20,
          color: f.theme.muted,
          align: 'left',
          baseline: 'top',
        });
        f.text('100', 44 + 24 * 14, 506, {
          size: 20,
          color: f.theme.muted,
          align: 'right',
          baseline: 'top',
        });
      },
    ],
  ],
});
