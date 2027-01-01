/** @layout Declarative FilmSpec compiled to a VideoSpec through library-owned templates */

import { type MarkerSource, resolveMarkerTime } from '../core/timeline.ts';
import type { VideoSpec } from '../core/video.ts';
import { video } from '../core/video.ts';
import type { DesignSystem } from '../design/types.ts';
import type { SlotName } from './slots.ts';
import { compileFlights, type FlightsContent, type FlightsTemplate } from './templates/flights.ts';
import { compileGeology, type GeologyContent, type GeologyTemplate } from './templates/geology.ts';
import { compileKtx, type KtxContent, type KtxTemplate } from './templates/ktx.ts';
import {
  compileRoute,
  type FilmCameraKey,
  type HudSlot,
  type RouteContent,
  type RouteTemplate,
} from './templates/route.ts';
import {
  compileWalk,
  type WalkCameraKey,
  type WalkContent,
  type WalkTemplate,
} from './templates/walk.ts';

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
  readonly slots?: Partial<Record<SlotName, HudSlot>>;
  readonly template?: RouteTemplate;
}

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

export interface FlightsFilmSpec {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly duration: FilmDuration;
  readonly beats: MarkerSource;
  readonly content: FlightsContent;
  readonly slots?: Partial<Record<SlotName, HudSlot>>;
  readonly template: FlightsTemplate;
}

export interface KtxFilmSpec<K extends string = string> {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly duration: FilmDuration;
  readonly beats: MarkerSource;
  readonly content: KtxContent<K>;
  readonly slots?: Partial<Record<SlotName, HudSlot>>;
  readonly template: KtxTemplate;
}

export interface GeologyFilmSpec {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly duration: FilmDuration;
  readonly beats: MarkerSource;
  readonly content: GeologyContent;
  readonly slots?: Partial<Record<SlotName, HudSlot>>;
  readonly template: GeologyTemplate;
}

export type FilmSpecInput =
  FilmSpec | WalkFilmSpec | FlightsFilmSpec | KtxFilmSpec<string> | GeologyFilmSpec;

function durationSeconds(duration: FilmDuration, beats: MarkerSource, name: string): number {
  if (typeof duration === 'number') {
    return duration;
  }
  return resolveMarkerTime(duration.beat, beats, name) + (duration.plus ?? 0);
}

interface FilmBase {
  readonly width: number;
  readonly height: number;
  readonly slots: Partial<Record<SlotName, HudSlot>>;
  readonly duration: number;
}

function baseFor(spec: FilmSpecInput): FilmBase {
  return {
    width: spec.width ?? 1920,
    height: spec.height ?? 1080,
    slots: spec.slots ?? {},
    duration: durationSeconds(spec.duration, spec.beats, spec.name),
  };
}

function routeFilm(spec: FilmSpec, base: FilmBase, template: RouteTemplate): WithDesign<VideoSpec> {
  const compiled = compileRoute({
    design: spec.design,
    viewport: { width: base.width, height: base.height },
    beats: spec.beats,
    camera: spec.camera,
    content: spec.content,
    slots: base.slots,
    template,
  });
  return video({
    name: spec.name,
    width: base.width,
    height: base.height,
    ...(spec.fps === undefined ? {} : { fps: spec.fps }),
    duration: base.duration,
    markers: spec.beats,
    design: spec.design,
    attribution: compiled.attribution,
    camera: [...compiled.camera],
    render: compiled.render,
  }) as WithDesign<VideoSpec>;
}

function walkFilm(
  spec: WalkFilmSpec,
  base: FilmBase,
  template: WalkTemplate,
): WithDesign<VideoSpec> {
  return compileWalk({
    name: spec.name,
    design: spec.design,
    width: base.width,
    height: base.height,
    ...(spec.fps === undefined ? {} : { fps: spec.fps }),
    duration: base.duration,
    beats: spec.beats,
    camera: spec.camera,
    content: spec.content,
    slots: base.slots,
    template,
  }) as WithDesign<VideoSpec>;
}

function flightsFilm(
  spec: FlightsFilmSpec,
  base: FilmBase,
  template: FlightsTemplate,
): WithDesign<VideoSpec> {
  return compileFlights({
    name: spec.name,
    design: spec.design,
    width: base.width,
    height: base.height,
    ...(spec.fps === undefined ? {} : { fps: spec.fps }),
    duration: base.duration,
    beats: spec.beats,
    content: spec.content,
    slots: base.slots,
    template,
  }) as WithDesign<VideoSpec>;
}

function ktxFilm(
  spec: KtxFilmSpec<string>,
  base: FilmBase,
  template: KtxTemplate,
): WithDesign<VideoSpec> {
  return compileKtx({
    name: spec.name,
    design: spec.design,
    width: base.width,
    height: base.height,
    ...(spec.fps === undefined ? {} : { fps: spec.fps }),
    duration: base.duration,
    beats: spec.beats,
    content: spec.content,
    slots: base.slots,
    template,
  }) as WithDesign<VideoSpec>;
}

function geologyFilm(
  spec: GeologyFilmSpec,
  base: FilmBase,
  template: GeologyTemplate,
): WithDesign<VideoSpec> {
  return compileGeology({
    name: spec.name,
    design: spec.design,
    width: base.width,
    height: base.height,
    ...(spec.fps === undefined ? {} : { fps: spec.fps }),
    duration: base.duration,
    beats: spec.beats,
    content: spec.content,
    slots: base.slots,
    template,
  }) as WithDesign<VideoSpec>;
}

type TemplateKind = 'route' | 'walk' | 'flights' | 'ktx' | 'geology';

const COMPILERS: Record<
  TemplateKind,
  (spec: FilmSpecInput, base: FilmBase) => WithDesign<VideoSpec>
> = {
  route: (spec, base) =>
    routeFilm(
      spec as FilmSpec,
      base,
      (spec.template as RouteTemplate | undefined) ?? { kind: 'route' },
    ),
  walk: (spec, base) => walkFilm(spec as WalkFilmSpec, base, spec.template as WalkTemplate),
  flights: (spec, base) =>
    flightsFilm(spec as FlightsFilmSpec, base, spec.template as FlightsTemplate),
  ktx: (spec, base) => ktxFilm(spec as KtxFilmSpec<string>, base, spec.template as KtxTemplate),
  geology: (spec, base) =>
    geologyFilm(spec as GeologyFilmSpec, base, spec.template as GeologyTemplate),
};

export function film(spec: FilmSpecInput): WithDesign<VideoSpec> {
  const kind = spec.template?.kind ?? 'route';
  return COMPILERS[kind](spec, baseFor(spec));
}
