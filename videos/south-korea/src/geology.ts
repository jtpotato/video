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
  type Camera3D,
  type Camera3DKey,
  type Camera3DValue,
  clipGeology,
  defineScene,
  geologyStory,
  type GeologyTarget,
  type GroundPlaceSpec,
  type PeakLabelSpec,
  timeline,
  video,
} from '@video/renderer';

import { printLook } from './camera.ts';
import { createGeologyLabels } from './geology-labels.ts';
import {
  createGeologyLayer,
  GEOLOGY_HIGHLIGHT,
  type GeologyBlend,
  type GeologyView,
} from './geology-layer.ts';
import { creditOptions, theme } from './theme.ts';

const SEOUL_BBOX: BBox = [126.6, 37.35, 127.35, 37.85];
export const SCENE_EXTENT: BBox = [126.8, 37.35, 127.22, 37.8];
const GEOLOGY_LENS = { focal: 90, sensorHeight: 24, stop: 5.6, maxBlur: 6 } as const;
const FADE_HALF = 0.3;
const STEP_EPS = 0.001;
const cues = timeline({ bukhansan: 1.8, seoulgranite: 6.4, gwanaksan: 11.0, granites: 15.4 });

type GeologyTargetKey = 'bukhansan' | 'seoulgranite' | 'gwanaksan' | 'granites';
const VIEW_TARGETS: readonly (GeologyTargetKey | undefined)[] = [
  undefined,
  'bukhansan',
  'seoulgranite',
  'gwanaksan',
  'granites',
];
const VIEW_KEY_INDICES = [0, 1, 3, 5, 7] as const;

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

/** Pure story builder: data-gated tests can call this with loaded or fixture geology data. */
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
    legend: {
      title: 'Bedrock geology',
      position: 'bottom-left',
      margin: 36,
      swatchSize: 18,
      fontSize: 24,
      fade: { at: 0.2, duration: 0.6 },
    },
  });
}

function keyValue(key: Camera3DKey): Camera3DValue {
  return Array.isArray(key) ? key[1] : key.value;
}

function ramp(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function createViews(keys: readonly Camera3DKey[]): GeologyView[] {
  return VIEW_TARGETS.map((target, index) => ({
    key: target ?? 'overview',
    target,
    camera: keyValue(keys[VIEW_KEY_INDICES[index]!]!) as Camera3D,
  }));
}

function viewBlendsAt(
  time: number,
  views: readonly GeologyView[],
  boundaries: readonly number[],
): GeologyBlend[] {
  for (let index = 0; index < boundaries.length; index++) {
    const boundary = boundaries[index]!;
    if (time < boundary - FADE_HALF) {
      return [{ view: views[index]!, alpha: 1, labelAlpha: 1 }];
    }
    if (time <= boundary + FADE_HALF) {
      const u = ramp((time - (boundary - FADE_HALF)) / (2 * FADE_HALF));
      return [
        { view: views[index]!, alpha: 1 - u, labelAlpha: ramp(1 - 2 * u) },
        { view: views[index + 1]!, alpha: u, labelAlpha: ramp(2 * u - 1) },
      ];
    }
  }
  return [{ view: views[views.length - 1]!, alpha: 1, labelAlpha: 1 }];
}

function stepCameraKeys(
  views: readonly GeologyView[],
  boundaries: readonly number[],
  duration: number,
): Camera3DKey[] {
  const keys: Camera3DKey[] = [[0, views[0]!.camera]];
  boundaries.forEach((boundary, index) => {
    keys.push([boundary - STEP_EPS, views[index]!.camera]);
    keys.push([boundary + STEP_EPS, views[index + 1]!.camera]);
  });
  keys.push([duration, views[views.length - 1]!.camera]);
  return keys;
}

export default defineScene({
  name: 'south-korea-geology',
  data: {
    geology: () => loadGeology(SEOUL_BBOX, { cache: dataFile('geology.json', import.meta.url) }),
  },
  build: ({ geology }) => {
    const story = createGeologyStory(geology);
    const preset = kigamStoryData(geology);
    const views = createViews(story.camera3d);
    const boundaries = [cues.bukhansan, cues.seoulgranite, cues.gwanaksan, cues.granites];
    const blends = (time: number) => viewBlendsAt(time, views, boundaries);
    return video({
      name: 'south-korea-geology',
      width: story.viewport.width,
      height: story.viewport.height,
      duration: story.duration,
      markers: cues,
      theme,
      camera3d: stepCameraKeys(views, boundaries, story.duration),
      look: printLook({ lens: GEOLOGY_LENS }),
      attribution: [...preset.attribution, creditOptions],
      render: [
        createGeologyLayer({
          story,
          data: clipGeology(preset.data, SCENE_EXTENT),
          categories: preset.categories,
          classify: preset.classify,
          extent: SCENE_EXTENT,
          blends,
        }),
        createGeologyLabels({ places: PLACES, peaks: PEAKS, blends }),
        story.drawLegend,
      ],
    });
  },
});
