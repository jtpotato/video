import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { video, type VideoSpec } from '@video/renderer';
import { sampleTimes, verifyVideo, verifyWithSheet } from '@video/renderer/verify';

import mapStarter from '../videos/map-starter/src/video.ts';

function testVideo(render: VideoSpec['render']): VideoSpec {
  return {
    name: 'test',
    width: 64,
    height: 64,
    fps: 10,
    duration: 2,
    markers: { cue: 0.8 },
    render,
  };
}

describe('sampleTimes', () => {
  test('includes evenly spaced samples and markers, clamped and deduplicated', () => {
    const times = sampleTimes(
      testVideo(() => {}),
      { samples: 1 },
    );
    expect(times).toEqual([0, 0.8, 1.9]);
  });

  test('explicit times override sampling and markers', () => {
    expect(
      sampleTimes(
        testVideo(() => {}),
        { times: [5, 0.5, 0.5, -1] },
      ),
    ).toEqual([0, 0.5, 1.9]);
  });
});

describe('verifyVideo', () => {
  test('passes deterministic finite frames', () => {
    const report = verifyVideo(
      testVideo((frame) => {
        frame.rect({ x: 0, y: 0, width: 64, height: 64 }, { fill: frame.theme.background });
        frame.circle([frame.time * 10, 32], 8, { fill: frame.theme.accent });
      }),
      { times: [0, 1] },
    );
    expect(report.ok).toBe(true);
    expect(report.frames).toBe(2);
    expect(report.issues).toHaveLength(0);
  });

  test('detects non-finite coordinates and render errors', () => {
    const nonFinite = verifyVideo(
      testVideo((frame) => {
        frame.circle([Number.NaN, 10], 5, { fill: '#fff' });
      }),
      { times: [0] },
    );
    expect(nonFinite.ok).toBe(false);
    expect(nonFinite.issues.some((i) => i.kind === 'non-finite')).toBe(true);

    const thrown = verifyVideo(
      testVideo(() => {
        throw new Error('boom');
      }),
      { times: [0] },
    );
    expect(thrown.ok).toBe(false);
    expect(thrown.issues.some((i) => i.kind === 'render-error' && i.message.includes('boom'))).toBe(
      true,
    );
  });
});

describe('start motion check', () => {
  test('fails a video with a static opening window', () => {
    const report = verifyVideo(
      testVideo((frame) => {
        frame.rect({ x: 0, y: 0, width: 64, height: 64 }, { fill: frame.theme.background });
        frame.circle([32, 32], 8, { fill: frame.theme.accent });
      }),
      { times: [0, 1] },
    );
    expect(report.ok).toBe(false);
    const motion = report.issues.filter((issue) => issue.kind === 'no-motion-start');
    expect(motion.length).toBeGreaterThan(0);
    expect(motion[0]!.severity).toBe('error');
  });

  test('passes a video that is already moving at the start', () => {
    const report = verifyVideo(
      testVideo((frame) => {
        frame.rect({ x: 0, y: 0, width: 64, height: 64 }, { fill: frame.theme.background });
        frame.circle([frame.time * 20, 32], 8, { fill: frame.theme.accent });
      }),
      { times: [0, 1] },
    );
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
  });
});

describe('video spec checks', () => {
  test('video() rejects non-positive durations', () => {
    expect(() => video({ duration: 0, render: () => {} })).toThrow(
      'duration must be a positive number',
    );
  });

  test('verifyVideo reports timeline markers outside the video duration once', () => {
    const report = verifyVideo({ ...testVideo(() => {}), markers: { late: 3 } }, { times: [0] });
    expect(report.ok).toBe(false);
    const markers = report.issues.filter((issue) => issue.kind === 'marker-out-of-range');
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({
      severity: 'error',
      subject: 'late',
      time: 2,
      message: 'Marker "late" is at 3s, after the video duration (2s).',
    });
    expect(markers[0]!.hint).toContain('Raise duration above 3s');
  });
});

function animatedVideo(overrides: Partial<VideoSpec> = {}): VideoSpec {
  return {
    name: 'animated',
    width: 64,
    height: 64,
    fps: 10,
    duration: 2,
    render: (frame) => {
      frame.rect({ x: 0, y: 0, width: 64, height: 64 }, { fill: frame.theme.background });
      frame.circle([frame.time * 20 + 5, 32], 8, { fill: frame.theme.accent });
    },
    ...overrides,
  };
}

describe('verify diagnostics integration — warnings', () => {
  test('reports static camera warnings without failing and includes hints in issues', () => {
    const report = verifyVideo(animatedVideo({ camera: [[3, { x: 0, y: 0, zoom: 1 }]] }), {
      times: [0, 1],
    });
    expect(report.ok).toBe(true);
    const camera = report.issues.filter((issue) => issue.kind === 'camera-key-out-of-range');
    expect(camera).toHaveLength(1);
    expect(camera[0]).toMatchObject({
      severity: 'warning',
      subject: 'camera key 0',
      time: 3,
      message:
        'Camera key 0 is at 3s, after the video duration (2s); the camera move never finishes.',
      hint: 'Raise duration or move the key earlier.',
    });
  });
});

describe('verify diagnostics integration — toggles and sheets', () => {
  test('diagnostics: false disables static validateVideo issues', () => {
    const spec = animatedVideo({ markers: { late: 3 } });
    const withDiagnostics = verifyVideo(spec, { times: [0, 1] });
    expect(withDiagnostics.issues.some((issue) => issue.kind === 'marker-out-of-range')).toBe(true);
    const disabled = verifyVideo(spec, { times: [0, 1], diagnostics: false });
    expect(disabled.issues.some((issue) => issue.kind === 'marker-out-of-range')).toBe(false);
    expect(disabled.ok).toBe(true);
  });

  test('verifyWithSheet includes validateVideo diagnostics in its report', () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-verify-sheet-diagnostics-'));
    try {
      const result = verifyWithSheet(
        animatedVideo({ camera: [[3, { x: 0, y: 0, zoom: 1 }]] }),
        dir,
        { times: [0, 1] },
      );
      expect(result.report.ok).toBe(true);
      expect(result.report.issues.some((issue) => issue.kind === 'camera-key-out-of-range')).toBe(
        true,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('verifyWithSheet', () => {
  test('writes the contact sheet from the verified frames without extra renders', () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-verify-sheet-'));
    try {
      let plainRenders = 0;
      let sheetRenders = 0;
      const makeVideo = (onRender: () => void) =>
        testVideo((frame) => {
          onRender();
          frame.rect({ x: 0, y: 0, width: 64, height: 64 }, { fill: frame.theme.background });
          frame.circle([frame.time * 20, 32], 8, { fill: frame.theme.accent });
        });
      const options = { times: [0, 1], startMotionSamples: 3 };
      verifyVideo(
        makeVideo(() => plainRenders++),
        options,
      );
      const result = verifyWithSheet(
        makeVideo(() => sheetRenders++),
        dir,
        options,
      );
      expect(result.report.ok).toBe(true);
      expect(result.times).toEqual([0, 1]);
      expect(existsSync(result.path)).toBe(true);
      expect(sheetRenders).toBe(plainRenders);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('map-starter verification', () => {
  test('renders deterministically across sampled frames', () => {
    const report = verifyVideo(mapStarter, { times: [0, 5.5, 8.2], scale: 0.25 });
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.frames).toBe(3);
  });
});
