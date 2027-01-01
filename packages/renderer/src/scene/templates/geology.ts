/** @layout Library-owned geology template: live 3D geology layer, labels, highlight timing, legend, credit */

import type { Camera3DKey } from '../../core/camera3d.ts';
import type { Frame } from '../../core/frame.ts';
import type { PhotoLens } from '../../core/photo.ts';
import type { Draw } from '../../core/scene.ts';
import type { MarkerSource } from '../../core/timeline.ts';
import { video } from '../../core/video.ts';
import type { DesignSystem } from '../../design/types.ts';
import type { AttributionItem } from '../../draw/attribution.ts';
import type { GeoJSON, GeoJSONFeature } from '../../map/geojson.ts';
import {
  type GeologyCameraDefaults,
  type GeologyOverview,
  geologyStory,
  type GeologyTarget,
  type GroundPlaceSpec,
  type PeakLabelSpec,
} from '../../map/geology-story.ts';
import type { GeologyCategory } from '../../map/geology.ts';
import type { BBox } from '../../map/projection.ts';
import type { SlotName } from '../slots.ts';
import { creditOptionsFor } from './fade.ts';
import { createGeologyLabels } from './geology-labels.ts';
import { createGeologyLayer } from './geology-layer.ts';
import type { HudSlot } from './route.ts';

const HIGHLIGHT = { dim: 0.5, stroke: '#ffffff', lineWidth: 4 } as const;
const LEGEND_TITLE = 'Bedrock geology';
const LEGEND_FADE_AT = 0.2;
const LEGEND_FADE_DURATION = 0.6;
const LENS_STOP = 5.6;
const LENS_MAX_BLUR = 6;

export interface GeologyStoryContent {
  readonly data: GeoJSON;
  readonly categories: Record<string, GeologyCategory>;
  readonly classify: (feature: GeoJSONFeature) => string | undefined;
  readonly attribution: AttributionItem | readonly AttributionItem[];
  readonly extent: BBox;
  readonly targets: readonly GeologyTarget[];
  readonly places: readonly GroundPlaceSpec[];
  readonly peaks: readonly PeakLabelSpec[];
  readonly camera: GeologyCameraDefaults;
  readonly overview?: GeologyOverview;
}

export type GeologyContent = GeologyStoryContent;

export interface GeologyTemplate {
  readonly kind: 'geology';
  readonly lens?: PhotoLens;
  readonly legendTitle?: string;
  readonly legendFadeAt?: number;
  readonly legendFadeDuration?: number;
}

export interface GeologyCompileInput {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width: number;
  readonly height: number;
  readonly fps?: number;
  readonly duration: number;
  readonly beats: MarkerSource;
  readonly content: GeologyContent;
  readonly slots: Partial<Record<SlotName, HudSlot>>;
  readonly template: GeologyTemplate;
}

function easedCameraKeys(design: DesignSystem, keys: readonly Camera3DKey[]): Camera3DKey[] {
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
  design: DesignSystem,
  story: ReturnType<typeof geologyStory>,
  categories: Record<string, GeologyCategory>,
  template: GeologyTemplate,
): Draw {
  const rows = legendRows(categories);
  const title = template.legendTitle ?? LEGEND_TITLE;
  const fadeAt = template.legendFadeAt ?? LEGEND_FADE_AT;
  const fadeDuration = template.legendFadeDuration ?? LEGEND_FADE_DURATION;
  return (frame: Frame): void => {
    const alpha = frame.fade(fadeAt, undefined, fadeDuration);
    if (alpha <= 0.004) {
      return;
    }
    const state = story.activeAt(frame.time);
    const legendKey = state && state.weight > 0.5 ? state.target.legend : undefined;
    const highlight =
      legendKey === undefined ? undefined : (categories[legendKey]?.label ?? legendKey);
    frame.withAlpha(alpha, () => {
      frame.components.legendCard({
        title,
        rows,
        position: 'bottom-left',
        ...(highlight === undefined ? {} : { highlight }),
      })(frame);
    });
  };
}

function storyFor(
  design: DesignSystem,
  input: GeologyCompileInput,
  viewport: { width: number; height: number },
) {
  const { content, beats, duration } = input;
  return geologyStory({
    data: content.data,
    categories: content.categories,
    classify: content.classify,
    extent: content.extent,
    markers: beats,
    duration,
    viewport,
    camera: content.camera,
    ...(content.overview === undefined ? {} : { overview: content.overview }),
    style: { ...HIGHLIGHT },
    targets: content.targets,
    labels: { places: content.places, peaks: content.peaks },
  });
}

function geologyLayers(
  design: DesignSystem,
  input: GeologyCompileInput,
  story: ReturnType<typeof geologyStory>,
): Draw[] {
  const { content, template } = input;
  return [
    createGeologyLayer({
      story,
      data: content.data,
      categories: content.categories,
      classify: content.classify,
      extent: content.extent,
    }),
    createGeologyLabels({
      places: content.places,
      peaks: content.peaks,
      activeAt: story.activeAt,
      design,
    }),
    createLegendLayer(design, story, content.categories, template),
  ];
}

export function compileGeology(input: GeologyCompileInput) {
  const { name, design, width, height, fps, beats, content, template } = input;
  const story = storyFor(design, input, { width, height });
  const lens = template.lens ?? {
    ...design.motion.camera.lens,
    stop: LENS_STOP,
    maxBlur: LENS_MAX_BLUR,
  };
  const preset = Array.isArray(content.attribution) ? content.attribution : [content.attribution];
  return video({
    name,
    width: story.viewport.width,
    height: story.viewport.height,
    ...(fps === undefined ? {} : { fps }),
    duration: story.duration,
    markers: beats,
    design,
    camera3d: easedCameraKeys(design, story.camera3d),
    look: { lens },
    attribution: [...preset, creditOptionsFor(design)],
    render: geologyLayers(design, input, story),
  });
}
