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
import { createLinearPaint, createRadialPaint } from '../draw/paint.ts';

const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export type GlowLayerOptions<K extends string = string> = GlowOptions & LayerTimingOptions<K>;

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

function effectLayer<K extends string>(
  kind: string,
  options: Record<string, unknown>,
  draw: (frame: Frame, rest: Record<string, unknown>) => void,
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options);
  return makeElement(kind, timing, (frame) => draw(frame, rest));
}

export function glow<K extends string = string>(
  layer: Layer<K>,
  options: GlowLayerOptions<K> = {},
): ElementLayer<K> {
  return effectLayer('glow', options as Record<string, unknown>, (frame, rest) => {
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
  return effectLayer('mask', options as Record<string, unknown>, (frame, rest) => {
    frame.mask(rest as MaskOptions, (inner) => drawChild(inner, layer));
  });
}

export function vignette<K extends string = string>(
  options: VignetteLayerOptions<K> = {},
): ElementLayer<K> {
  return effectLayer('vignette', options as Record<string, unknown>, (frame, rest) => {
    frame.vignette(rest as VignetteOptions);
  });
}

export function grain<K extends string = string>(
  options: GrainLayerOptions<K> = {},
): ElementLayer<K> {
  return effectLayer('grain', options as Record<string, unknown>, (frame, rest) => {
    frame.grain(rest as GrainOptions);
  });
}

export function backdrop<K extends string = string>(
  options: BackdropLayerOptions<K> = {},
): ElementLayer<K> {
  return effectLayer('backdrop', options as Record<string, unknown>, (frame, rest) => {
    frame.backdrop(rest as BackdropOptions);
  });
}

function gradientLayer<K extends string = string>(
  options: GradientLayerOptions<K> = {},
): ElementLayer<K> {
  return effectLayer('gradient', options as Record<string, unknown>, (frame, rest) => {
    frame.gradient(rest as GradientOptions);
  });
}

export const gradient = Object.assign(gradientLayer, {
  linear: createLinearPaint,
  radial: createRadialPaint,
});
