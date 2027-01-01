/** @layout Declarative film spec dispatcher across library-owned templates */

import { type MarkerSource, resolveMarkerTime } from '../../core/timeline.ts';
import type { VideoSpec } from '../../core/video.ts';
import type { DesignSystem } from '../../design/types.ts';
import type { FilmDuration, FilmSpec as RouteFilmSpec } from '../spec.ts';
import { film as routeFilm } from '../spec.ts';
import type { SlotName } from '../slots.ts';
import type { HudSlot } from './route.ts';
import {
  compileWalk,
  type WalkCameraKey,
  type WalkContent,
  type WalkTemplate,
} from './walk.ts';

export interface WalkFilmSpec {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly duration: FilmDuration;
  readonly beats: MarkerSource;
  readonly camera: readonly WalkCameraKey[];
  readonly content: WalkContent;
  readonly slots?: Partial<Record<SlotName, HudSlot>>;
  readonly template: WalkTemplate;
}

function durationSeconds(duration: FilmDuration, beats: MarkerSource, name: string): number {
  if (typeof duration === 'number') {
    return duration;
  }
  return resolveMarkerTime(duration.beat, beats, name) + (duration.plus ?? 0);
}


export function film(spec: RouteFilmSpec | WalkFilmSpec): VideoSpec {
  if (spec.template?.kind === 'walk') {
    const walk = spec as WalkFilmSpec;
    return compileWalk({
      name: walk.name,
      design: walk.design,
      width: walk.width ?? 1920,
      height: walk.height ?? 1080,
      ...(walk.fps === undefined ? {} : { fps: walk.fps }),
      duration: durationSeconds(walk.duration, walk.beats, walk.name),
      beats: walk.beats,
      camera: walk.camera,
      content: walk.content,
      slots: walk.slots ?? {},
      template: walk.template,
    });
  }
  return routeFilm(spec as RouteFilmSpec);
}
