/** @layout Static journey audit: leg timing, empty paths, via fractions, stop label reveal */

import type { AuditContext, Diagnostic } from '../core/diagnostics.ts';
import type { JourneyLeg, JourneySpec } from './journey-spec.ts';
import { journeyTiming } from './journey-spec.ts';
import type { JourneyStop, JourneyVia } from './stop.ts';

const DEFAULT_LABEL_REVEAL = -0.35;

function labelText(stop: JourneyStop | JourneyVia): string | undefined {
  const label = stop.label;
  if (label === undefined) {
    return undefined;
  }
  return typeof label === 'string' ? label : label.primary;
}

function viaDiagnostics(via: JourneyVia, legIndex: number, context: AuditContext): Diagnostic[] {
  const name = labelText(via);
  const subject = name ?? `leg ${legIndex} via`;
  if (!(via.fraction >= 0 && via.fraction <= 1)) {
    return [
      {
        severity: 'error',
        kind: 'journey-via-out-of-range',
        subject,
        video: context.name,
        message: `Journey via stop ${name ? `"${name}"` : `on leg ${legIndex}`} has fraction ${via.fraction}; fractions must be between 0 and 1.`,
        hint: 'Use the route fraction (e.g. routeStops(...).fraction).',
      },
    ];
  }
  return [];
}

function legDiagnostics(spec: JourneySpec, context: AuditContext): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const [index, leg] of spec.legs.entries()) {
    if (leg.points.length < 2) {
      diagnostics.push({
        severity: 'error',
        kind: 'journey-empty-path',
        subject: `leg ${index}`,
        video: context.name,
        message: `Journey leg ${index} (${leg.mode}) has no path points; walkPath() returned connected: false.`,
        hint: 'Add connecting layers (e.g. "road_path") or let walkPath() throw (default) to surface the solver error.',
      });
    }
    for (const via of leg.via ?? []) {
      diagnostics.push(...viaDiagnostics(via, index, context));
    }
  }
  return diagnostics;
}

function legTimingDiagnostics(
  spec: JourneySpec,
  timing: ReturnType<typeof journeyTiming>,
  context: AuditContext,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const duration = context.duration;
  for (const leg of timing.legs) {
    const legSpec: JourneyLeg = leg.leg ?? spec.legs[leg.index]!;
    if (leg.end > duration + 1e-6) {
      diagnostics.push({
        severity: 'error',
        kind: 'journey-out-of-range',
        subject: `leg ${leg.index}`,
        video: context.name,
        time: leg.end,
        message: `Journey leg ${leg.index} (${legSpec.mode}) ends at ${leg.end.toFixed(2)}s, after the video duration (${duration}s); the arrival is never shown.`,
        hint: `Raise duration to at least ${(leg.end + 0.4).toFixed(2)}s or end the leg earlier.`,
      });
    }
    if (leg.end <= leg.start + 1e-6) {
      diagnostics.push({
        severity: 'error',
        kind: 'journey-out-of-range',
        subject: `leg ${leg.index}`,
        video: context.name,
        message: `Journey leg ${leg.index} starts at ${leg.start.toFixed(2)}s but ends at ${leg.end.toFixed(2)}s (duration ${(leg.end - leg.start).toFixed(2)}s).`,
        hint: 'Set duration > 0 or fix start/end.',
      });
    }
    diagnostics.push(...stopLabelDiagnostics(legSpec.stop, leg.end, context));
  }
  return diagnostics;
}

function stopLabelDiagnostics(
  stop: JourneyStop | undefined,
  arrival: number,
  context: AuditContext,
): Diagnostic[] {
  const name = stop ? labelText(stop) : undefined;
  if (!stop || name === undefined || stop.showBeforeArrival === false) {
    return [];
  }
  const reveal = stop.labelReveal ?? DEFAULT_LABEL_REVEAL;
  const revealAt = arrival + reveal;
  if (revealAt <= context.duration + 1e-6) {
    return [];
  }
  return [
    {
      severity: 'warning',
      kind: 'journey-stop-label-out-of-range',
      subject: name,
      video: context.name,
      time: revealAt,
      message: `Journey stop label "${name}" starts revealing at ${revealAt.toFixed(2)}s (arrival ${arrival.toFixed(2)}s + labelReveal ${reveal.toFixed(2)}s), after the video duration (${context.duration}s); it never appears.`,
      hint: `Use a negative labelReveal or raise duration to at least ${(revealAt + 0.6).toFixed(2)}s.`,
    },
  ];
}

function unknownMarkerDiagnostic(error: unknown, context: AuditContext): Diagnostic {
  const message = error instanceof Error ? error.message : String(error);
  return {
    severity: 'error',
    kind: 'unknown-marker',
    video: context.name,
    message,
    hint: 'Use one of the available marker names or declare it in timeline().',
  };
}

/**
 * Audit a journey spec against a video's duration and markers using static journey timing.
 *
 * Reports empty leg paths, out-of-range via fractions, legs past the duration or with zero
 * duration, stop labels whose reveal starts after the duration, and marker resolution errors.
 *
 * @param spec Normalized journey spec.
 * @param context Video audit context (name, duration, markers, size).
 */
export function auditJourney(spec: JourneySpec, context: AuditContext): Diagnostic[] {
  const diagnostics = legDiagnostics(spec, context);
  let timing: ReturnType<typeof journeyTiming>;
  try {
    timing = journeyTiming(spec, context.markers);
  } catch (error) {
    return [...diagnostics, unknownMarkerDiagnostic(error, context)];
  }
  diagnostics.push(...legTimingDiagnostics(spec, timing, context));
  return diagnostics;
}
