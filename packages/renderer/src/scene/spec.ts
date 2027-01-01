/** @layout Declarative FilmSpec compiled to a VideoSpec through library-owned templates */

import { type MarkerSource, resolveMarkerTime } from '../core/timeline.ts';
import type { VideoSpec } from '../core/video.ts';
import { video } from '../core/video.ts';
import type { DesignSystem } from '../design/types.ts';
import type { SlotName } from './slots.ts';
import {
  compileRoute,
  type FilmCameraKey,
  type HudSlot,
  type RouteContent,
  type RouteTemplate,
} from './templates/route.ts';

export type FilmDuration = number | { readonly beat: string; readonly plus?: number };

export type WithDesign<T extends VideoSpec = VideoSpec> = T & {
  readonly design: DesignSystem;
};

export interface FilmSpec {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly duration: FilmDuration;
  readonly beats: MarkerSource;
  readonly camera: readonly FilmCameraKey[];
  readonly content: RouteContent;
  readonly slots: Partial<Record<SlotName, HudSlot>>;
  readonly template?: RouteTemplate;
}

function durationSeconds(duration: FilmDuration, beats: MarkerSource, name: string): number {
  if (typeof duration === 'number') {
    return duration;
  }
  return resolveMarkerTime(duration.beat, beats, name) + (duration.plus ?? 0);
}

export function film(spec: FilmSpec): WithDesign<VideoSpec> {
  const width = spec.width ?? 1920;
  const height = spec.height ?? 1080;
  const template = spec.template ?? { kind: 'route' };
  switch (template.kind) {
    case 'route': {
      const compiled = compileRoute({
        design: spec.design,
        viewport: { width, height },
        beats: spec.beats,
        camera: spec.camera,
        content: spec.content,
        slots: spec.slots,
        template,
      });
      return video({
        name: spec.name,
        width,
        height,
        ...(spec.fps === undefined ? {} : { fps: spec.fps }),
        duration: durationSeconds(spec.duration, spec.beats, spec.name),
        markers: spec.beats,
        design: spec.design,
        attribution: compiled.attribution,
        camera: [...compiled.camera],
        render: compiled.render,
      }) as WithDesign<VideoSpec>;
    }
  }
}
