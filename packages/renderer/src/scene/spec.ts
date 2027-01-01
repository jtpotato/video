/** @layout Declarative FilmSpec compiled to a VideoSpec through library-owned templates */

import type { MarkerSource } from '../core/timeline.ts';
import type { VideoSpec } from '../core/video.ts';
import { video } from '../core/video.ts';
import type { DesignSystem } from '../design/types.ts';
import type { CreditSlots, HudSlot, JetlagSlots, SlotKind, SlotName } from './slots.ts';
import { SLOT_NAMES } from './slots.ts';
import { durationSeconds } from './templates/common.ts';
import { compileFlights, type FlightsContent, type FlightsTemplate } from './templates/flights.ts';
import { compileGeology, type GeologyContent, type GeologyTemplate } from './templates/geology.ts';
import {
  compileJetlag,
  type JetlagCameraKey,
  type JetlagContent,
  type JetlagTemplate,
} from './templates/jetlag.ts';
import { compileKtx, type KtxContent, type KtxTemplate } from './templates/ktx.ts';
import {
  compileRoute,
  type FilmCameraKey,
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

interface FilmCommon {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly duration: FilmDuration;
  readonly beats: MarkerSource;
}

export interface RouteFilmSpec extends FilmCommon {
  readonly camera: readonly FilmCameraKey[];
  readonly content: RouteContent;
  readonly slots?: CreditSlots;
  readonly template: RouteTemplate;
}

export interface WalkFilmSpec extends FilmCommon {
  readonly camera: readonly WalkCameraKey[];
  readonly content: WalkContent;
  readonly slots?: CreditSlots;
  readonly template: WalkTemplate;
}

export interface FlightsFilmSpec extends FilmCommon {
  readonly content: FlightsContent;
  readonly slots?: CreditSlots;
  readonly template: FlightsTemplate;
}

export interface KtxFilmSpec<K extends string = string> extends FilmCommon {
  readonly content: KtxContent<K>;
  readonly slots?: CreditSlots;
  readonly template: KtxTemplate;
}

export interface GeologyFilmSpec extends FilmCommon {
  readonly content: GeologyContent;
  readonly slots?: CreditSlots;
  readonly template: GeologyTemplate;
}

export interface JetlagFilmSpec extends FilmCommon {
  readonly camera?: readonly JetlagCameraKey[];
  readonly focus?: Parameters<typeof compileJetlag>[0]['focus'];
  readonly content: JetlagContent;
  readonly slots?: JetlagSlots;
  readonly template: JetlagTemplate;
}

export type FilmSpec =
  | RouteFilmSpec
  | WalkFilmSpec
  | FlightsFilmSpec
  | KtxFilmSpec<string>
  | GeologyFilmSpec
  | JetlagFilmSpec;

type TemplateKind = FilmSpec['template']['kind'];

const ALLOWED_SLOT_KINDS: Readonly<Record<TemplateKind, readonly SlotKind[]>> = {
  route: ['credit'],
  walk: ['credit'],
  flights: ['credit'],
  ktx: ['credit'],
  geology: ['credit'],
  jetlag: ['credit', 'scoreboard'],
};

function slotEntries(
  slots: Partial<Record<SlotName, HudSlot>>,
  listForm: boolean,
): [string, HudSlot | undefined][] {
  if (!listForm) {
    return Object.entries(slots);
  }
  return (slots as unknown as (HudSlot | undefined)[]).map((slot, index) => [String(index), slot]);
}

function validateSlots(kind: TemplateKind, slots: Partial<Record<SlotName, HudSlot>>): void {
  const allowed = ALLOWED_SLOT_KINDS[kind];
  const listForm = Array.isArray(slots);
  const seenKinds = new Set<string>();
  for (const [slotName, slot] of slotEntries(slots, listForm)) {
    if (slot === undefined) {
      continue;
    }
    if (!listForm && !(SLOT_NAMES as readonly string[]).includes(slotName)) {
      throw new Error(`Unknown slot "${slotName}"`);
    }
    if (!allowed.includes(slot.kind)) {
      throw new Error(
        `Template "${kind}" does not render slot kind "${slot.kind}" at "${slotName}"`,
      );
    }
    if (listForm) {
      if (seenKinds.has(slot.kind)) {
        throw new Error(`Duplicate slot kind "${slot.kind}"`);
      }
      seenKinds.add(slot.kind);
    }
  }
}

interface FilmBase {
  readonly width: number;
  readonly height: number;
  readonly slots: Partial<Record<SlotName, HudSlot>>;
  readonly duration: number;
}

function baseFor(spec: FilmSpec): FilmBase {
  return {
    width: spec.width ?? 1920,
    height: spec.height ?? 1080,
    slots: spec.slots ?? {},
    duration: durationSeconds(spec.duration, spec.beats, spec.name),
  };
}

function routeFilm(spec: RouteFilmSpec, base: FilmBase): WithDesign<VideoSpec> {
  const compiled = compileRoute({
    design: spec.design,
    viewport: { width: base.width, height: base.height },
    beats: spec.beats,
    camera: spec.camera,
    content: spec.content,
    slots: base.slots as CreditSlots,
    template: spec.template,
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

function walkFilm(spec: WalkFilmSpec, base: FilmBase): WithDesign<VideoSpec> {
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
    slots: base.slots as CreditSlots,
    template: spec.template,
  }) as WithDesign<VideoSpec>;
}

function flightsFilm(spec: FlightsFilmSpec, base: FilmBase): WithDesign<VideoSpec> {
  return compileFlights({
    name: spec.name,
    design: spec.design,
    width: base.width,
    height: base.height,
    ...(spec.fps === undefined ? {} : { fps: spec.fps }),
    duration: base.duration,
    beats: spec.beats,
    content: spec.content,
    slots: base.slots as CreditSlots,
    template: spec.template,
  }) as WithDesign<VideoSpec>;
}

function ktxFilm(spec: KtxFilmSpec<string>, base: FilmBase): WithDesign<VideoSpec> {
  return compileKtx({
    name: spec.name,
    design: spec.design,
    width: base.width,
    height: base.height,
    ...(spec.fps === undefined ? {} : { fps: spec.fps }),
    duration: base.duration,
    beats: spec.beats,
    content: spec.content,
    slots: base.slots as CreditSlots,
    template: spec.template,
  }) as WithDesign<VideoSpec>;
}

function geologyFilm(spec: GeologyFilmSpec, base: FilmBase): WithDesign<VideoSpec> {
  return compileGeology({
    name: spec.name,
    design: spec.design,
    width: base.width,
    height: base.height,
    ...(spec.fps === undefined ? {} : { fps: spec.fps }),
    duration: base.duration,
    beats: spec.beats,
    content: spec.content,
    slots: base.slots as CreditSlots,
    template: spec.template,
  }) as WithDesign<VideoSpec>;
}

function jetlagFilm(spec: JetlagFilmSpec, base: FilmBase): WithDesign<VideoSpec> {
  const compiled = compileJetlag({
    name: spec.name,
    design: spec.design,
    width: base.width,
    height: base.height,
    ...(spec.fps === undefined ? {} : { fps: spec.fps }),
    duration: base.duration,
    beats: spec.beats,
    ...(spec.camera === undefined ? {} : { camera: spec.camera }),
    ...(spec.focus === undefined ? {} : { focus: spec.focus }),
    content: spec.content,
    slots: base.slots as JetlagSlots,
    template: spec.template,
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

export function film(spec: FilmSpec): WithDesign<VideoSpec> {
  const base = baseFor(spec);
  validateSlots(spec.template.kind, base.slots);
  switch (spec.template.kind) {
    case 'route':
      return routeFilm(spec as RouteFilmSpec, base);
    case 'walk':
      return walkFilm(spec as WalkFilmSpec, base);
    case 'flights':
      return flightsFilm(spec as FlightsFilmSpec, base);
    case 'ktx':
      return ktxFilm(spec as KtxFilmSpec<string>, base);
    case 'geology':
      return geologyFilm(spec as GeologyFilmSpec, base);
    case 'jetlag':
      return jetlagFilm(spec as JetlagFilmSpec, base);
  }
}
