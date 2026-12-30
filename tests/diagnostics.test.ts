import { describe, expect, test } from 'bun:test';

import {
  attachBuildDiagnostics,
  type AuditContext,
  buildDiagnostics,
  type Camera,
  collectDiagnostics,
  type Diagnostic,
  type DiagnosticKind,
  formatDiagnostic,
  type Frame,
  type LabelRecord,
  type MarkerSource,
  registerVideoAudit,
  reportDiagnostic,
  resolveMarkerTime,
  timeline,
  type TimeRefUse,
  validateVideo,
  video,
  type VideoSpec,
} from '@video/renderer';

function rawVideo(overrides: Partial<VideoSpec> = {}): VideoSpec {
  return {
    name: 'raw',
    width: 1920,
    height: 1080,
    fps: 60,
    duration: 1,
    render: () => {},
    ...overrides,
  };
}

describe('formatDiagnostic()', () => {
  test('formats severity, kind, video, time, message, and hint', () => {
    const line = formatDiagnostic({
      severity: 'warning',
      kind: 'marker-out-of-range',
      message: 'Marker "x" is late.',
      video: 'demo',
      time: 11.9,
      hint: 'Move it earlier.',
    });
    expect(line).toBe(
      '[warning] marker-out-of-range (demo, t=11.9s): Marker "x" is late. — Move it earlier.',
    );
  });

  test('handles optional fields and prefixes', () => {
    expect(formatDiagnostic({ severity: 'error', kind: 'blank', message: 'Empty frame.' })).toBe(
      '[error] blank: Empty frame.',
    );
    const prefixed = formatDiagnostic(
      { severity: 'error', kind: 'blank', message: 'Empty frame.', time: 1.5 },
      { prefix: '[scene] ' },
    );
    expect(prefixed).toBe('[scene] [error] blank (t=1.5s): Empty frame.');
    expect(
      formatDiagnostic({ severity: 'warning', kind: 'blank', message: 'Empty.', video: 'demo' }),
    ).toBe('[warning] blank (demo): Empty.');
    expect(
      formatDiagnostic({ severity: 'warning', kind: 'blank', message: 'Empty.', time: 2 }),
    ).toBe('[warning] blank (t=2s): Empty.');
  });
});

describe('collectDiagnostics()', () => {
  const first: Diagnostic = { severity: 'warning', kind: 'blank', message: 'First.' };
  const second: Diagnostic = { severity: 'error', kind: 'blank', message: 'Second.' };

  test('captures reported diagnostics and returns the callback value', () => {
    const result = collectDiagnostics(() => {
      reportDiagnostic(first);
      reportDiagnostic(second);
      return 42;
    });
    expect(result.value).toBe(42);
    expect(result.diagnostics).toEqual([first, second]);
  });

  test('nested scopes capture into inner and outer collectors', () => {
    const result = collectDiagnostics(() => {
      reportDiagnostic(first);
      const inner = collectDiagnostics(() => {
        reportDiagnostic(second);
        return 'inner';
      });
      expect(inner.value).toBe('inner');
      expect(inner.diagnostics).toEqual([second]);
      return 'outer';
    });
    expect(result.value).toBe('outer');
    expect(result.diagnostics).toEqual([first, second]);
  });
});

describe('reportDiagnostic() fallback', () => {
  test('warns once via console.warn outside a collector scope', () => {
    const original = console.warn;
    const warnings: unknown[] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      const diagnostic: Diagnostic = {
        severity: 'warning',
        kind: 'attribution-missing',
        message: 'Unique fallback warning.',
      };
      reportDiagnostic(diagnostic);
      reportDiagnostic({ ...diagnostic });
      expect(warnings).toHaveLength(1);
      expect(String(warnings[0])).toContain('Unique fallback warning.');
    } finally {
      console.warn = original;
    }
  });
});

describe('validateVideo() duration and markers', () => {
  test('reports invalid durations', () => {
    const diagnostics = validateVideo(rawVideo({ duration: 0 }));
    expect(diagnostics).toEqual([
      {
        severity: 'error',
        kind: 'invalid-duration',
        video: 'raw',
        message: 'Duration must be a positive number of seconds; got 0.',
        hint: 'Pass a positive duration or derive it with cues.end(tail).',
      },
    ]);
  });

  test('reports marker range, finite, and at-end issues sorted errors before warnings', () => {
    const diagnostics = validateVideo(
      rawVideo({ duration: 1, markers: { neg: -0.2, late: 2.5, bad: Number.NaN, end: 1 } }),
    );
    expect(diagnostics.map((d) => [d.severity, d.kind, d.subject])).toEqual([
      ['error', 'marker-out-of-range', 'neg'],
      ['error', 'marker-out-of-range', 'late'],
      ['error', 'marker-not-finite', 'bad'],
      ['warning', 'marker-at-end', 'end'],
    ]);
    expect(diagnostics.find((d) => d.subject === 'neg')?.message).toBe(
      'Marker "neg" is at -0.2s; markers must be ≥ 0s.',
    );
    expect(diagnostics.find((d) => d.subject === 'late')?.message).toBe(
      'Marker "late" is at 2.5s, after the video duration (1s).',
    );
    expect(diagnostics.find((d) => d.subject === 'end')?.message).toBe(
      'Marker "end" is at the final frame (duration 1s); add a hold so the end state is visible.',
    );
  });
});

describe('validateVideo() build diagnostics', () => {
  test('includes attached build diagnostics unless disabled', () => {
    const spec = rawVideo();
    const buildIssue: Diagnostic = {
      severity: 'warning',
      kind: 'attribution-missing',
      message: 'Missing credit.',
    };
    attachBuildDiagnostics(spec, [buildIssue]);
    expect(buildDiagnostics(spec)).toEqual([buildIssue]);
    expect(validateVideo(spec)).toContainEqual(buildIssue);
    expect(validateVideo(spec, { includeBuildDiagnostics: false })).toEqual([]);
  });
});

describe('validateVideo() registered audits', () => {
  test('runs registered video audits with a MarkerSource context', () => {
    const cues = timeline({ arrive: 2 });
    const spec = video({ name: 'audit', duration: 4, markers: cues, render: () => {} });
    const seen: AuditContext[] = [];
    registerVideoAudit(spec, (context) => {
      seen.push(context);
      return [
        {
          severity: 'warning',
          kind: 'marker-at-end',
          message: `markers: ${resolveMarkerTime(['arrive', 0.5], context.markers)}`,
        },
      ];
    });
    const diagnostics = validateVideo(spec);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.markers).toBe(cues);
    expect(seen[0]!.duration).toBe(4);
    expect(diagnostics.some((d) => d.message === 'markers: 2.5')).toBe(true);
  });
});

describe('validateVideo() camera audits', () => {
  test('catches audit errors and runs camera audits', () => {
    const spec = video({ name: 'audit', duration: 4, render: () => {} });
    registerVideoAudit(spec, () => {
      throw new Error('audit exploded');
    });
    expect(validateVideo(spec)).toContainEqual({
      severity: 'error',
      kind: 'audit-error',
      message: 'Audit failed for a layer: audit exploded',
      hint: 'This is likely a library bug; report the layer and message.',
    });
    const camera = Object.assign(
      (_frame: Frame): Camera => ({ x: 0, y: 0, zoom: 1, rotation: 0 }),
      {
        audit: () => [
          {
            severity: 'warning' as const,
            kind: 'camera-invalid' as const,
            message: 'Camera audit note.',
          },
        ],
      },
    );
    expect(
      validateVideo(rawVideo({ camera })).some((d) => d.message === 'Camera audit note.'),
    ).toBe(true);
  });
});

describe('diagnostics types', () => {
  test('accept marker sources, relative refs, and label records', () => {
    const cues = timeline({ arrive: 2 });
    const markers: MarkerSource = cues;
    expect(resolveMarkerTime(['arrive', 1], markers)).toBe(3);
    const use: TimeRefUse = { kind: 'tween', ref: ['arrive', 1], start: 2, end: 4 };
    expect(use.ref).toEqual(['arrive', 1]);
    const record: LabelRecord = {
      text: 'Seoul / 서울',
      kind: 'plate',
      rect: { x: 0, y: 0, width: 10, height: 10 },
      time: 1,
    };
    expect(record.kind).toBe('plate');
    const context: AuditContext = {
      name: 'demo',
      duration: 5,
      markers,
      width: 1920,
      height: 1080,
    };
    expect(context.markers).toBe(cues);
  });

  test('rejects unknown diagnostic kinds at the type level', () => {
    function typeOnly(): void {
      // @ts-expect-error unknown diagnostic kind
      const bad: DiagnosticKind = 'not-a-kind';
      void bad;
    }
    void typeOnly;
  });
});
