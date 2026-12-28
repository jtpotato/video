/** @layout Geology scene: 3D perspective tilt over Seoul's bedrock map with granite plutons highlighted */

import { isGraniteFeature, kigamCategories, kigamCategory, loadGeology } from '@video/data';
import { geologyStory, geologyVideo, peakLabels, placeLabels, timeline } from '@video/renderer';

import { theme } from './theme.ts';

const SEOUL_BBOX: [number, number, number, number] = [126.6, 37.35, 127.35, 37.85];
export const SCENE_EXTENT = { west: 126.8, south: 37.35, east: 127.22, north: 37.8 };
const DURATION = 18.6;

const geology = await loadGeology(SEOUL_BBOX, {
  cache: new URL('./data/geology.json', import.meta.url),
});

const cues = timeline({
  bukhansan: 1.8,
  seoulgranite: 6.4,
  gwanaksan: 11.0,
  granites: 15.4,
});

const towns = placeLabels([
  [126.978, 37.566, '서울', 'Seoul'],
  [127.047, 37.738, '의정부', 'Uijeongbu', { major: false }],
  [127.216, 37.636, '남양주', 'Namyangju'],
  [127.13, 37.594, '구리', 'Guri', { major: false }],
  [127.214, 37.539, '하남', 'Hanam', { major: false }],
  [127.137, 37.42, '성남', 'Seongnam'],
  [126.988, 37.429, '과천', 'Gwacheon', { major: false }],
  [126.866, 37.479, '광명', 'Gwangmyeong', { major: false }],
  [126.783, 37.504, '부천', 'Bucheon'],
  [126.833, 37.658, '고양', 'Goyang'],
]);

const peaks = peakLabels([
  [126.988, 37.658, '북한산', 'Bukhansan', 836, { group: 'bukhansan', primary: true }],
  [126.958, 37.579, '인왕산', 'Inwangsan', 338, { group: 'bukhansan' }],
  [127.111, 37.698, '불암산', 'Bulamsan', 508, { group: 'seoulgranite', primary: true }],
  [127.015, 37.7, '도봉산', 'Dobongsan', 740, { group: 'seoulgranite' }],
  [127.085, 37.698, '수락산', 'Suraksan', 638, { group: 'seoulgranite' }],
  [127.055, 37.573, '용마산', 'Yongmasan', 348, { group: 'seoulgranite' }],
  [126.965, 37.445, '관악산', 'Gwanaksan', 629, { group: 'gwanaksan', primary: true }],
  [126.945, 37.435, '삼성산', 'Samseongsan', 480, { group: 'gwanaksan' }],
  [126.988, 37.551, '남산', 'Namsan', 262],
  [127.055, 37.408, '청계산', 'Cheonggyesan', 618],
  [127.181, 37.479, '남한산성', 'Namhansanseong', 480],
]);

export const story = geologyStory({
  data: geology.lithology,
  categories: kigamCategories,
  classify: kigamCategory,
  extent: SCENE_EXTENT,
  markers: cues,
  duration: DURATION,
  camera: { pitch: 55, orbit: 22 },
  overview: { bounds: SCENE_EXTENT, pitch: 32, heading: -56, padding: 0.1 },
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
      heading: -44,
    },
    {
      key: 'seoulgranite',
      at: 'seoulgranite',
      select: 'Jsgr',
      around: '불암산',
      radiusKm: 14,
      padding: 0.26,
      heading: 4,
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
    swatchSize: 18,
    fontSize: 24,
    fade: [0.2, 0.6],
  },
});

export default geologyVideo(story, {
  name: 'south-korea-geology',
  duration: DURATION,
  markers: cues,
  theme,
  attribution: [
    { text: 'Geology: KIGAM 1:50,000', licence: 'CC BY-NC' },
    { text: 'Terrain: Mapzen / SRTM' },
    { text: 'Natural Earth' },
  ],
});
