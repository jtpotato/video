/** @layout Declarative effect layers: gradients, glow, vignette, grain, backdrop, blend, mask */

import type { Frame } from '../core/frame.ts';
import {
  compileLayer,
  type ElementLayer,
  type Layer,
  LAYER_ELEMENT,
  type LayerTimingOptions,
} from '../core/layer.ts';
import { type SceneLayer, sequence } from '../core/scene.ts';
import type {
  BackdropOptions,
  GlowOptions,
  GradientOptions,
  GrainOptions,
  MaskOptions,
  VignetteOptions,
} from '../draw/effects.ts';

const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export type GlowLayerOptions<K extends string = string> = Omit<GlowOptions, 'alpha'> &
  LayerTimingOptions<K>;

export type BackdropLayerOptions<K extends string = string> = Omit<BackdropOptions, 'alpha'> &
  LayerTimingOptions<K>;

export type GradientLayerOptions<K extends string = string> = Omit<GradientOptions, 'alpha'> &
  LayerTimingOptions<K>;

export type VignetteLayerOptions<K extends string = string> = VignetteOptions &
  LayerTimingOptions<K>;

export type GrainLayerOptions<K extends string = string> = GrainOptions & LayerTimingOptions<K>;

export type MaskLayerOptions<K extends string = string> = MaskOptions & LayerTimingOptions<K>;

function splitTiming<K extends string>(
  options: Record<string, unknown>,
): { timing: LayerTimingOptions<K>; rest: Record<string, unknown> } {
  const timing: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (TIMING_KEYS.has(key)) {
      timing[key] = value;
    } else {
      rest[key] = value;
    }
  }
  return { timing: timing as LayerTimingOptions<K>, rest };
}

function makeElement<K extends string>(
  kind: string,
  timing: LayerTimingOptions<K>,
  draw: (frame: Frame) => void,
): ElementLayer<K> {
  return { ...timing, [LAYER_ELEMENT]: true, kind, draw };
}

function drawChild(frame: Frame, layer: Layer): void {
  const compiled = compileLayer(layer, frame.markers) as SceneLayer;
  sequence(compiled)(frame);
}

export function glow<K extends string = string>(
  layer: Layer<K>,
  options: GlowLayerOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as Record<string, unknown>);
  return makeElement('glow', timing, (frame) => {
    frame.glow(rest as GlowOptions, (inner) => drawChild(inner, layer));
  });
}

export function blend<K extends string = string>(
  layer: Layer<K>,
  mode: GlobalCompositeOperation,
  options: LayerTimingOptions<K> = {},
): ElementLayer<K> {
  return makeElement('blend', options, (frame) => {
    frame.withBlend(mode, () => drawChild(frame, layer));
  });
}

export function mask<K extends string = string>(
  layer: Layer<K>,
  options: MaskLayerOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as Record<string, unknown>);
  return makeElement('mask', timing, (frame) => {
    frame.mask(rest as MaskOptions, (inner) => drawChild(inner, layer));
  });
}

export function vignette<K extends string = string>(
  options: VignetteLayerOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as Record<string, unknown>);
  return makeElement('vignette', timing, (frame) => frame.vignette(rest as VignetteOptions));
}

export function grain<K extends string = string>(
  options: GrainLayerOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as Record<string, unknown>);
  return makeElement('grain', timing, (frame) => frame.grain(rest as GrainOptions));
}

export function backdrop<K extends string = string>(
  options: BackdropLayerOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as Record<string, unknown>);
  return makeElement('backdrop', timing, (frame) => frame.backdrop(rest as BackdropOptions));
}

export function gradient<K extends string = string>(
  options: GradientLayerOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as Record<string, unknown>);
  return makeElement('gradient', timing, (frame) => frame.gradient(rest as GradientOptions));
}
