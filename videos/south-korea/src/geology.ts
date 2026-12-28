/** @layout Geology scene: 3D perspective tilt over Seoul's bedrock map with granite plutons highlighted */

import {
  isGraniteFeature,
  kigamCategories,
  kigamCategory,
  loadGeology,
  loadTerrain,
} from '@video/data';
import { geologyStory, type GroundLabel, timeline, video } from '@video/renderer';

import { theme } from './theme.ts';

const SEOUL_BBOX: [number, number, number, number] = [126.6, 37.35, 127.35, 37.85];
export const SCENE_EXTENT = { west: 126.8, south: 37.35, east: 127.22, north: 37.8 };
const DURATION = 18.6;

const geology = await loadGeology(SEOUL_BBOX, {
  cache: new URL('./data/geology.json', import.meta.url),
});
const terrain = await loadTerrain(SEOUL_BBOX, {
  cache: new URL('./data/terrain.json', import.meta.url),
});

const cues = timeline({
  bukhansan: 1.8,
  seoulgranite: 6.4,
  gwanaksan: 11.0,
  granites: 15.4,
});

const towns: GroundLabel[] = [
  { at: [126.978, 37.566], name: '서울', detail: 'Seoul' },
  { at: [127.047, 37.738], name: '의정부', detail: 'Uijeongbu' },
  { at: [127.216, 37.636], name: '남양주', detail: 'Namyangju' },
  { at: [127.13, 37.594], name: '구리', detail: 'Guri' },
  { at: [127.214, 37.539], name: '하남', detail: 'Hanam' },
  { at: [127.137, 37.42], name: '성남', detail: 'Seongnam' },
  { at: [126.988, 37.429], name: '과천', detail: 'Gwacheon' },
  { at: [126.866, 37.479], name: '광명', detail: 'Gwangmyeong' },
  { at: [126.783, 37.504], name: '부천', detail: 'Bucheon' },
  { at: [126.833, 37.658], name: '고양', detail: 'Goyang' },
];

const peaks: GroundLabel[] = [
  {
    at: [126.988, 37.658],
    name: '북한산',
    detail: 'Bukhansan · 836 m',
    kind: 'peak',
    group: 'bukhansan',
    primary: true,
  },
  {
    at: [126.958, 37.579],
    name: '인왕산',
    detail: 'Inwangsan · 338 m',
    kind: 'peak',
    group: 'bukhansan',
  },
  {
    at: [127.111, 37.698],
    name: '불암산',
    detail: 'Bulamsan · 508 m',
    kind: 'peak',
    group: 'seoulgranite',
    primary: true,
  },
  {
    at: [127.015, 37.7],
    name: '도봉산',
    detail: 'Dobongsan · 740 m',
    kind: 'peak',
    group: 'seoulgranite',
  },
  {
    at: [127.085, 37.698],
    name: '수락산',
    detail: 'Suraksan · 638 m',
    kind: 'peak',
    group: 'seoulgranite',
  },
  {
    at: [127.055, 37.573],
    name: '용마산',
    detail: 'Yongmasan · 348 m',
    kind: 'peak',
    group: 'seoulgranite',
  },
  {
    at: [126.965, 37.445],
    name: '관악산',
    detail: 'Gwanaksan · 629 m',
    kind: 'peak',
    group: 'gwanaksan',
    primary: true,
  },
  {
    at: [126.945, 37.435],
    name: '삼성산',
    detail: 'Samseongsan · 480 m',
    kind: 'peak',
    group: 'gwanaksan',
    offset: [0, 30],
  },
  { at: [126.988, 37.551], name: '남산', detail: 'Namsan · 262 m', kind: 'peak', offset: [0, 30] },
  { at: [127.055, 37.408], name: '청계산', detail: 'Cheonggyesan · 618 m', kind: 'peak' },
  { at: [127.181, 37.479], name: '남한산성', detail: 'Namhansanseong · 480 m', kind: 'peak' },
];

export const story = geologyStory({
  data: geology.lithology,
  categories: kigamCategories,
  classify: kigamCategory,
  extent: SCENE_EXTENT,
  markers: cues,
  duration: DURATION,
  overview: { bounds: SCENE_EXTENT, pitch: 32, heading: -56 },
  style: { dim: 0.5, stroke: '#ffffff', lineWidth: 4, glow: 'rgba(255, 255, 255, 0.9)' },
  bokeh: { maxBlur: 8 },
  targets: [
    {
      key: 'bukhansan',
      at: 'bukhansan',
      select: 'Jbgr',
      around: '북한산',
      radiusKm: 11,
      padding: 0.3,
      pitch: 55,
      heading: -44,
      orbit: 22,
    },
    {
      key: 'seoulgranite',
      at: 'seoulgranite',
      select: 'Jsgr',
      around: '불암산',
      radiusKm: 14,
      padding: 0.26,
      pitch: 55,
      heading: 4,
      orbit: 22,
    },
    {
      key: 'gwanaksan',
      at: 'gwanaksan',
      select: 'Jdgr',
      around: '관악산',
      radiusKm: 8,
      padding: 0.32,
      pitch: 54,
      heading: 8,
      orbit: -22,
    },
    {
      key: 'granites',
      at: 'granites',
      select: isGraniteFeature,
      padding: 0.02,
      pitch: 48,
      heading: 10,
      orbit: 24,
      endPitch: 42,
    },
  ],
  labels: [...towns, ...peaks],
  legend: {
    title: 'Bedrock geology',
    position: 'bottom-left',
    margin: 36,
    swatchSize: 16,
    fontSize: 21,
    fade: [0.2, 0.6],
  },
});

export default video({
  name: 'south-korea-geology',
  duration: DURATION,
  markers: cues,
  theme,
  camera3d: story.camera3d,
  render: [
    story.drawMap,
    story.drawLabels,
    story.drawLegend,
    (f) =>
      f.attribution(...geology.attribution, ...terrain.attribution, { maxWidth: 1160, margin: 24 }),
  ],
});
