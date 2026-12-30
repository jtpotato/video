import { describe, expect, test } from 'bun:test';

import {
  attachBuildDiagnostics,
  type Auditable,
  type AuditContext,
  buildDiagnostics,
  type Camera,
  type Camera3DTimedKey,
  type CameraTimedKey,
  collectDiagnostics,
  type Diagnostic,
  type DiagnosticKind,
  formatDiagnostic,
  type Frame,
  journeyCamera,
  journeyLayer,
  type JourneyLeg,
  type LabelRecord,
  LAYER_TIMING,
  type MarkerSource,
  registerVideoAudit,
  reportDiagnostic,
  resolveMarkerTime,
  scene,
  sequence,
  timeline,
  type TimeRefUse,
  validateVideo,
  video,
  type VideoSpec,
} from '@video/renderer';

function rawVideo(overrides: Record<string, unknown> = {}): VideoSpec {
  return {
    name: 'raw',
    width: 1920,
    height: 1080,
    fps: 60,
    duration: 1,
    render: () => {},
    ...overrides,
  } as VideoSpec;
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

describe('validateVideo() 2D camera keys — unknown markers', () => {
  test('reports every unknown marker with key index and available markers', () => {
    const camera: CameraTimedKey[] = [
      ['departSeoul', { x: 0, y: 0, zoom: 1 }],
      ['ariveBusan', { x: 10 }],
      [['missing', 1], { x: 20 }],
    ];
    const diagnostics = validateVideo(
      rawVideo({ duration: 10, markers: { departSeoul: 1, arriveBusan: 5 }, camera }),
    );
    const unknown = diagnostics.filter((d) => d.kind === 'unknown-marker');
    expect(unknown).toHaveLength(2);
    expect(unknown[0]).toMatchObject({
      severity: 'error',
      subject: 'camera key 1',
      message:
        'Timeline marker "ariveBusan" is not defined in camera key 1 (available: departSeoul, arriveBusan)',
    });
    expect(unknown[0]!.hint).toContain('Use one of the available marker names');
    expect(unknown[1]!.subject).toBe('camera key 2');
    expect(unknown[1]!.message).toContain('missing');
  });
});

describe('validateVideo() 2D camera keys — non-finite values', () => {
  test('reports non-finite key times and non-finite camera fields', () => {
    const camera: CameraTimedKey[] = [
      [Number.NaN, { x: 0 }],
      [1, { x: Number.NaN, zoom: Number.POSITIVE_INFINITY }],
      [2, { west: Number.NaN, south: 0, east: 1, north: 1 }],
      [3, [0, 0, Number.NaN, 1]],
    ];
    const diagnostics = validateVideo(rawVideo({ duration: 5, camera }));
    const nonFiniteTime = diagnostics.find(
      (d) => d.kind === 'camera-key-out-of-range' && d.subject === 'camera key 0',
    );
    expect(nonFiniteTime?.severity).toBe('error');
    expect(nonFiniteTime?.message).toBe(
      'Camera key 0 time must be a finite number of seconds; got NaN.',
    );
    const nonFinite = diagnostics.filter((d) => d.kind === 'camera-non-finite');
    expect(nonFinite.map((d) => d.subject)).toEqual([
      'camera key 1',
      'camera key 1',
      'camera key 2',
      'camera key 3',
    ]);
    expect(nonFinite.map((d) => d.message)).toEqual([
      'Camera key 1 has a non-finite x value.',
      'Camera key 1 has a non-finite zoom value.',
      'Camera key 2 has a non-finite west value.',
      'Camera key 3 has a non-finite bbox[2] value.',
    ]);
    expect(nonFinite.every((d) => d.severity === 'error')).toBe(true);
  });
});

describe('validateVideo() 2D camera keys — range and order', () => {
  test('reports out-of-range, order, and duplicate keys as warnings', () => {
    const camera: CameraTimedKey[] = [
      [-1, { x: 0 }],
      [5, { x: 1 }],
      [3, { x: 2 }],
      [3, { x: 3 }],
      [12, { x: 4 }],
    ];
    const diagnostics = validateVideo(rawVideo({ duration: 10, camera }));
    expect(diagnostics.map((d) => [d.severity, d.kind, d.subject])).toEqual([
      ['warning', 'camera-key-out-of-range', 'camera key 0'],
      ['warning', 'camera-key-order', 'camera key 2'],
      ['warning', 'camera-key-order', 'camera key 3'],
      ['warning', 'camera-key-out-of-range', 'camera key 4'],
    ]);
    expect(diagnostics.find((d) => d.subject === 'camera key 4')?.message).toBe(
      'Camera key 4 is at 12s, after the video duration (10s); the camera move never finishes.',
    );
    expect(diagnostics.find((d) => d.subject === 'camera key 2')?.message).toBe(
      'Camera key 2 at 3s comes before key 1 at 5s; keys are sorted by time, so check the intended order.',
    );
    expect(diagnostics.find((d) => d.subject === 'camera key 3')?.message).toBe(
      'Camera key 3 duplicates key 2 at 3s; keys are sorted by time, so check the intended order.',
    );
  });
});

describe('validateVideo() 2D camera keys — empty', () => {
  test('warns about an empty camera key list', () => {
    expect(validateVideo(rawVideo({ camera: [] }))).toEqual([
      {
        severity: 'warning',
        kind: 'camera-invalid',
        video: 'raw',
        message: 'camera is an empty key list; the camera stays at the identity camera.',
        hint: 'Add at least one [time, value] key or use cameraForSpan().',
      },
    ]);
  });
});

describe('validateVideo() 3D camera keys — markers and finiteness', () => {
  test('reports unknown markers and non-finite 3D fields', () => {
    const camera3d: Camera3DTimedKey[] = [
      ['depart', { lon: 127, lat: 37, zoom: 100 }],
      ['arive', { lon: Number.NaN, pitch: Number.POSITIVE_INFINITY }],
    ];
    const diagnostics = validateVideo(rawVideo({ duration: 5, markers: { depart: 1 }, camera3d }));
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        kind: 'unknown-marker',
        subject: 'camera3d key 1',
        message: 'Timeline marker "arive" is not defined in camera3d key 1 (available: depart)',
      }),
    );
    expect(diagnostics.filter((d) => d.kind === 'camera-non-finite').map((d) => d.message)).toEqual(
      [
        'Camera3D key 1 has a non-finite lon value.',
        'Camera3D key 1 has a non-finite pitch value.',
      ],
    );
  });
});

describe('validateVideo() 3D camera keys — range and empty', () => {
  test('warns about out-of-range and empty 3D camera keys', () => {
    const camera3d: Camera3DTimedKey[] = [[7, { lon: 0, lat: 0, zoom: 10 }]];
    const diagnostics = validateVideo(rawVideo({ duration: 5, camera3d }));
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'warning',
        kind: 'camera-key-out-of-range',
        subject: 'camera3d key 0',
        time: 7,
        message:
          'Camera3D key 0 is at 7s, after the video duration (5s); the camera move never finishes.',
      }),
    );
    const empty = validateVideo(rawVideo({ camera3d: [] }));
    expect(empty[0]).toMatchObject({
      severity: 'warning',
      kind: 'camera-invalid',
      message: 'camera3d is an empty key list; the camera stays at the identity camera.',
    });
  });
});

describe('validateVideo() scene windows — range and order', () => {
  test('reports late, inverted, and fade-overrun windows', () => {
    const render = [
      scene({ name: 'late', in: 12, out: 15 }, () => {}),
      scene({ name: 'inverted', in: 5, out: 4 }, () => {}),
      scene({ name: 'fade', in: 8, out: 9.8, fadeOut: 0.5 }, () => {}),
    ];
    const diagnostics = validateVideo(rawVideo({ duration: 10, render }));
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        kind: 'scene-window-out-of-range',
        subject: 'late',
        message:
          'Scene window "late" starts at 12s, after the video duration (10s); the layer never appears.',
        hint: 'Move "in" earlier or raise duration.',
      }),
    );
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        kind: 'scene-window-order',
        subject: 'inverted',
        message: 'Scene window "inverted" ends at 4s before it starts at 5s.',
      }),
    );
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'warning',
        kind: 'scene-window-out-of-range',
        subject: 'fade',
        message:
          'Scene window "fade" fades out starting at 9.8s and runs until 10.3s, after the video duration (10s); the fade never completes.',
      }),
    );
  });
});

describe('validateVideo() scene windows — negative values', () => {
  test('warns about negative starts and fades', () => {
    const render = [scene({ name: 'negative', in: -1, out: 2, fadeIn: -0.2 }, () => {})];
    const diagnostics = validateVideo(rawVideo({ duration: 10, render }));
    expect(diagnostics.map((d) => [d.severity, d.kind, d.message])).toEqual([
      [
        'warning',
        'scene-window-out-of-range',
        'Scene window "negative" starts at -1s before the timeline start (0s).',
      ],
      [
        'warning',
        'scene-window-out-of-range',
        'Scene window "negative" has a negative fadeIn (-0.2s); fades must be ≥ 0s.',
      ],
    ]);
  });
});

describe('validateVideo() scene windows — unknown and non-finite refs', () => {
  test('reports unknown markers and non-finite window times', () => {
    const render = [
      scene({ name: 'unknown', in: 'missing', out: ['alsoMissing', 1] }, () => {}),
      scene({ name: 'nonfinite', in: Number.NaN, out: Number.POSITIVE_INFINITY }, () => {}),
    ];
    const diagnostics = validateVideo(rawVideo({ duration: 10, render }));
    const unknown = diagnostics.filter((d) => d.kind === 'unknown-marker');
    expect(unknown.map((d) => d.subject)).toEqual(['unknown', 'unknown']);
    expect(unknown[0]!.message).toBe(
      'Timeline marker "missing" is not defined in scene window "unknown"',
    );
    expect(unknown[1]!.message).toContain('alsoMissing');
    expect(
      diagnostics.filter(
        (d) => d.kind === 'scene-window-out-of-range' && d.subject === 'nonfinite',
      ),
    ).toHaveLength(2);
  });
});

describe('validateVideo() scene windows — sequence paths', () => {
  test('walks sequence() windows with render tree path labels', () => {
    const render = [
      () => {},
      sequence(
        () => {},
        scene({ in: 'missing', out: 2 }, () => {}),
        scene({ name: 'wrapped', in: 1, out: 11 }, () => {}),
      ),
    ];
    const diagnostics = validateVideo(rawVideo({ duration: 5, render }));
    const unknown = diagnostics.find((d) => d.kind === 'unknown-marker');
    expect(unknown?.subject).toBe('render[1][1]');
    expect(unknown?.message).toContain('scene window "render[1][1]"');
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'warning',
        kind: 'scene-window-out-of-range',
        subject: 'wrapped',
        message:
          'Scene window "wrapped" fades out starting at 11s, after the video duration (5s); the fade never completes.',
      }),
    );
  });
});

describe('validateVideo() scene windows — raw specs', () => {
  test('accepts raw specs without markers', () => {
    const render = [scene({ in: 0, out: 4, fadeOut: 0.5 }, () => {})];
    expect(validateVideo(rawVideo({ duration: 5, render }))).toEqual([]);
  });
});

describe('validateVideo() LAYER_TIMING overruns', () => {
  test('reports wrapped layer end times past the duration', () => {
    const overrun = Object.assign(() => {}, {
      [LAYER_TIMING]: { name: 'journey', end: () => 12 },
    });
    const wrappedOverrun = validateVideo(rawVideo({ duration: 10, render: [sequence(overrun)] }));
    expect(wrappedOverrun).toEqual([
      {
        severity: 'warning',
        kind: 'layer-out-of-range',
        video: 'raw',
        subject: 'journey',
        time: 12,
        message:
          'Layer "journey" ends at 12s, after the video duration (10s); raise duration or shorten the layer.',
        hint: 'Raise duration to at least 12.4s or shorten the layer.',
      },
    ]);
  });
});

describe('validateVideo() LAYER_TIMING unknown markers', () => {
  test('reports wrapped layers whose timing cannot resolve a marker', () => {
    const broken = Object.assign(() => {}, {
      [LAYER_TIMING]: {
        name: 'journey',
        end: (markers: MarkerSource) => resolveMarkerTime('missing', markers),
      },
    });
    const wrappedBroken = validateVideo(rawVideo({ duration: 10, render: [sequence(broken)] }));
    expect(wrappedBroken).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        kind: 'unknown-marker',
        subject: 'journey',
      }),
    );
    expect(wrappedBroken[0]!.message).toContain('Layer "journey" (render[0][0])');
    expect(wrappedBroken[0]!.message).toContain('missing');
  });
});

describe('validateVideo() auditable layers', () => {
  test('calls audit hooks with a normalized AuditContext', () => {
    const seen: AuditContext[] = [];
    const draw = Object.assign(() => {}, {
      audit: (context: AuditContext) => {
        seen.push(context);
        return [
          {
            severity: 'warning' as const,
            kind: 'blank' as const,
            message: 'Layer audit note.',
            time: 2,
          },
        ];
      },
    }) satisfies Auditable & (() => void);
    const diagnostics = validateVideo(rawVideo({ duration: 4, render: [sequence(draw)] }));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({
      name: 'raw',
      duration: 4,
      markers: {},
      width: 1920,
      height: 1080,
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({ kind: 'blank', message: 'Layer audit note.', time: 2 }),
    );
  });
});

describe('validateVideo() audit errors', () => {
  test('reports thrown layer audits as audit-error', () => {
    const throwing = Object.assign(() => {}, {
      audit: () => {
        throw new Error('layer audit exploded');
      },
    }) satisfies Auditable & (() => void);
    expect(validateVideo(rawVideo({ render: throwing }))).toContainEqual({
      severity: 'error',
      kind: 'audit-error',
      message: 'Audit failed for a layer: layer audit exploded',
      hint: 'This is likely a library bug; report the layer and message.',
    });
  });
});

describe('validateVideo() dedupe and sort', () => {
  test('dedupes identical diagnostics and sorts errors before warnings by time', () => {
    const spec = rawVideo({ duration: 10 });
    registerVideoAudit(spec, () => [
      { severity: 'warning', kind: 'blank', message: 'late warning', time: 8 },
      { severity: 'warning', kind: 'blank', message: 'early warning', time: 2 },
      { severity: 'error', kind: 'non-finite', message: 'late error', time: 6 },
      { severity: 'error', kind: 'non-finite', message: 'early error', time: 1 },
      { severity: 'error', kind: 'non-finite', message: 'early error', time: 1 },
    ]);
    expect(validateVideo(spec).map((d) => [d.severity, d.message, d.time])).toEqual([
      ['error', 'early error', 1],
      ['error', 'late error', 6],
      ['warning', 'early warning', 2],
      ['warning', 'late warning', 8],
    ]);
  });
});

const auditRail: JourneyLeg = {
  mode: 'rail',
  points: [
    [127, 37.5],
    [127.2, 37.6],
  ],
  start: 8,
  duration: 2.5,
};

describe('validateVideo() journey audits — path and via', () => {
  test('reports empty paths and out-of-range via fractions as errors', () => {
    const empty: JourneyLeg = { mode: 'walk', points: [], start: 0, duration: 1 };
    const via: JourneyLeg = {
      mode: 'rail',
      points: auditRail.points,
      start: 0,
      duration: 1,
      via: [{ fraction: 1.2, label: 'Daejeon' }],
    };
    const diagnostics = validateVideo(
      rawVideo({ duration: 10, render: [journeyLayer([empty, via])] }),
    );
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        kind: 'journey-empty-path',
        subject: 'leg 0',
        message: 'Journey leg 0 (walk) has no path points; walkPath() returned connected: false.',
      }),
    );
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        kind: 'journey-via-out-of-range',
        subject: 'Daejeon',
        message: 'Journey via stop "Daejeon" has fraction 1.2; fractions must be between 0 and 1.',
      }),
    );
  });
});

const stopAuditLeg: JourneyLeg = {
  ...auditRail,
  duration: 3.9,
  stop: { label: 'Taipei', labelReveal: 1.6 },
};
const zeroAuditLeg: JourneyLeg = {
  mode: 'rail',
  points: auditRail.points,
  start: 5,
  duration: 0,
};

describe('validateVideo() journey audits — leg timing', () => {
  test('reports legs past the duration', () => {
    const diagnostics = validateVideo(
      rawVideo({ duration: 11.55, render: [journeyLayer([stopAuditLeg])] }),
    );
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        kind: 'journey-out-of-range',
        subject: 'leg 0',
        time: 11.9,
        message:
          'Journey leg 0 (rail) ends at 11.90s, after the video duration (11.55s); the arrival is never shown.',
      }),
    );
  });
});

describe('validateVideo() journey audits — labels and zero legs', () => {
  test('reports late stop labels and zero-duration legs', () => {
    const stopDiagnostics = validateVideo(
      rawVideo({ duration: 11.55, render: [journeyLayer([stopAuditLeg])] }),
    );
    expect(stopDiagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'warning',
        kind: 'journey-stop-label-out-of-range',
        subject: 'Taipei',
        time: 13.5,
      }),
    );
    const zeroOnly = validateVideo(
      rawVideo({ duration: 10, render: [journeyLayer([zeroAuditLeg])] }),
    );
    expect(zeroOnly).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        kind: 'journey-out-of-range',
        subject: 'leg 0',
        message: 'Journey leg 0 starts at 5.00s but ends at 5.00s (duration 0.00s).',
      }),
    );
  });
});

describe('validateVideo() journey audits — attachment', () => {
  test('attaches audits to JourneyLayer and JourneyCamera', () => {
    const layer = journeyLayer([auditRail]);
    expect(typeof layer.audit).toBe('function');
    const camera = journeyCamera([auditRail], { markers: { go: 0 } });
    expect(typeof camera.audit).toBe('function');
    const viaCamera = validateVideo(rawVideo({ duration: 5, camera }));
    expect(viaCamera).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        kind: 'journey-out-of-range',
        subject: 'leg 0',
      }),
    );
    const viaLayer = validateVideo(rawVideo({ duration: 5, render: [sequence(layer)] }));
    expect(viaLayer).toContainEqual(
      expect.objectContaining({ severity: 'error', kind: 'journey-out-of-range' }),
    );
  });
});
