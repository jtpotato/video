/** @layout Geology scene: 3D perspective tilt over Seoul's bedrock map with granite plutons highlighted */

import {
  type BBox,
  dataFile,
  type GeologyData,
  isGraniteFeature,
  type KigamCategory,
  kigamStoryData,
  loadGeology,
} from '@video/data';
import {
  type Camera3DKey,
  clipGeology,
  defineScene,
  type Draw,
  type Frame,
  type GeologyCategory,
  geologyStory,
  type GeologyTarget,
  type GroundPlaceSpec,
  type PeakLabelSpec,
  timeline,
  video,
} from '@video/renderer';

import { design } from './design.ts';
import { createGeologyLabels } from './geology-labels.ts';
import { createGeologyLayer, GEOLOGY_HIGHLIGHT } from './geology-layer.ts';
import { creditOptions } from './theme.ts';

const SEOUL_BBOX: BBox = [126.6, 37.35, 127.35, 37.85];
export const SCENE_EXTENT: BBox = [126.8, 37.35, 127.22, 37.8];
const GEOLOGY_LENS = { ...design.motion.camera.lens, stop: 5.6, maxBlur: 6 } as const;
const LEGEND_FADE = { at: 0.2, duration: 0.6 } as const;
const cues = timeline({ bukhansan: 1.8, seoulgranite: 6.4, gwanaksan: 11.0, granites: 15.4 });

type GeologyTargetKey = 'bukhansan' | 'seoulgranite' | 'gwanaksan' | 'granites';

const TARGETS: readonly GeologyTarget<KigamCategory, GeologyTargetKey, GeologyTargetKey>[] = [
  { key: 'bukhansan', select: 'Jbgr', around: '북한산', radiusKm: 11, padding: 0.3, heading: -44 },
  {
    key: 'seoulgranite',
    select: 'Jsgr',
    around: '불암산',
    radiusKm: 14,
    padding: 0.26,
    heading: 4,
  },
  {
    key: 'gwanaksan',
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
    select: isGraniteFeature,
    legend: 'granite',
    padding: 0.02,
    pitch: 48,
    heading: 10,
    orbit: 24,
    endPitch: 42,
  },
];

const PLACES: readonly GroundPlaceSpec[] = [
  { at: [126.978, 37.566], name: '서울', detail: 'Seoul' },
  { at: [127.047, 37.738], name: '의정부', detail: 'Uijeongbu', major: false },
  { at: [127.216, 37.636], name: '남양주', detail: 'Namyangju' },
  { at: [127.13, 37.594], name: '구리', detail: 'Guri', major: false },
  { at: [127.214, 37.539], name: '하남', detail: 'Hanam', major: false },
  { at: [127.137, 37.42], name: '성남', detail: 'Seongnam' },
  { at: [126.988, 37.429], name: '과천', detail: 'Gwacheon', major: false },
  { at: [126.866, 37.479], name: '광명', detail: 'Gwangmyeong', major: false },
  { at: [126.783, 37.504], name: '부천', detail: 'Bucheon' },
  { at: [126.833, 37.658], name: '고양', detail: 'Goyang' },
];

const PEAKS: readonly PeakLabelSpec<GeologyTargetKey>[] = [
  {
    at: [126.988, 37.658],
    name: '북한산',
    latin: 'Bukhansan',
    metres: 836,
    group: 'bukhansan',
    primary: true,
  },
  { at: [126.958, 37.579], name: '인왕산', latin: 'Inwangsan', metres: 338, group: 'bukhansan' },
  {
    at: [127.111, 37.698],
    name: '불암산',
    latin: 'Bulamsan',
    metres: 508,
    group: 'seoulgranite',
    primary: true,
  },
  { at: [127.015, 37.7], name: '도봉산', latin: 'Dobongsan', metres: 740, group: 'seoulgranite' },
  { at: [127.085, 37.698], name: '수락산', latin: 'Suraksan', metres: 638, group: 'seoulgranite' },
  { at: [127.055, 37.573], name: '용마산', latin: 'Yongmasan', metres: 348, group: 'seoulgranite' },
  {
    at: [126.965, 37.445],
    name: '관악산',
    latin: 'Gwanaksan',
    metres: 629,
    group: 'gwanaksan',
    primary: true,
  },
  { at: [126.945, 37.435], name: '삼성산', latin: 'Samseongsan', metres: 480, group: 'gwanaksan' },
  { at: [126.988, 37.551], name: '남산', latin: 'Namsan', metres: 262 },
  { at: [127.055, 37.408], name: '청계산', latin: 'Cheonggyesan', metres: 618 },
  { at: [127.181, 37.479], name: '남한산성', latin: 'Namhansanseong', metres: 480 },
];

export function createGeologyStory(geology: GeologyData) {
  return geologyStory({
    ...kigamStoryData(geology),
    extent: SCENE_EXTENT,
    markers: cues,
    duration: cues.end(3.2),
    camera: { pitch: 55, orbit: 22 },
    overview: { pitch: 32, heading: -56, padding: 0.1 },
    style: { ...GEOLOGY_HIGHLIGHT },
    targets: TARGETS,
    labels: { places: PLACES, peaks: PEAKS },
  });
}

function easedCameraKeys(keys: readonly Camera3DKey[]): Camera3DKey[] {
  return keys.map((key) => {
    if (Array.isArray(key)) {
      return [key[0], key[1], key[2] ?? design.motion.ease.camera];
    }
    return { ...key, ease: key.ease ?? design.motion.ease.camera };
  });
}

function legendRows(
  categories: Record<string, GeologyCategory>,
): { label: string; colour: string }[] {
  return Object.entries(categories).map(([key, category]) => ({
    label: category.label ?? key,
    colour: category.color,
  }));
}

function createLegendLayer(
  story: ReturnType<typeof createGeologyStory>,
  categories: Record<string, GeologyCategory>,
): Draw {
  const rows = legendRows(categories);
  return (f: Frame): void => {
    const alpha = f.fade(LEGEND_FADE.at, undefined, LEGEND_FADE.duration);
    if (alpha <= 0.004) {
      return;
    }
    const state = story.activeAt(f.time);
    const legendKey = state && state.weight > 0.5 ? state.target.legend : undefined;
    const highlight =
      legendKey === undefined ? undefined : (categories[legendKey]?.label ?? legendKey);
    f.withAlpha(alpha, () => {
      f.components.legendCard({
        title: 'Bedrock geology',
        rows,
        position: 'bottom-left',
        ...(highlight === undefined ? {} : { highlight }),
      })(f);
    });
  };
}

export default defineScene({
  name: 'south-korea-geology',
  data: {
    geology: () => loadGeology(SEOUL_BBOX, { cache: dataFile('geology.json', import.meta.url) }),
  },
  build: ({ geology }) => {
    const story = createGeologyStory(geology);
    const preset = kigamStoryData(geology);
    return video({
      name: 'south-korea-geology',
      width: story.viewport.width,
      height: story.viewport.height,
      duration: story.duration,
      markers: cues,
      design,
      camera3d: easedCameraKeys(story.camera3d),
      look: { lens: GEOLOGY_LENS },
      attribution: [...preset.attribution, creditOptions],
      render: [
        createGeologyLayer({
          story,
          data: clipGeology(preset.data, SCENE_EXTENT),
          categories: preset.categories,
          classify: preset.classify,
          extent: SCENE_EXTENT,
        }),
        createGeologyLabels({ places: PLACES, peaks: PEAKS, activeAt: story.activeAt }),
        createLegendLayer(story, preset.categories),
      ],
    });
  },
});
