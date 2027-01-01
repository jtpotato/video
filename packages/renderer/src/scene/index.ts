/** @layout Declarative scene layer: film spec, slots, and library-owned templates */

export * from './camera-focus.ts';
export * from './ledger.ts';
export * from './slots.ts';
export {
  type FilmDuration,
  type FilmSpec,
  type FlightsFilmSpec,
  type GeologyFilmSpec,
  type JetlagFilmSpec,
  type KtxFilmSpec,
  type RouteFilmSpec,
  type WalkFilmSpec,
  type WithDesign,
  film,
} from './spec.ts';
export * from './templates/walk.ts';
export * from './templates/route.ts';
export * from './templates/flights.ts';
export * from './templates/ktx.ts';
export * from './templates/geology.ts';
export * from './templates/jetlag.ts';
