import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  attachSources,
  cameraForBounds,
  createCamera3D,
  drawCallout,
  drawChip,
  drawLabel,
  drawMarker,
  drawPin,
  drawStation,
  Frame,
  type LabelRecord,
  renderFrame,
  validateVideo,
  video,
  type VideoSpec,
} from '@video/renderer';
import { createMockContext, resolveScene } from '@video/renderer/testing';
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
  test('resolves without errors and renders deterministically across sampled frames', async () => {
    const mapStarterVideo = await resolveScene(mapStarter);
    const diagnostics = validateVideo(mapStarterVideo);
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
    const report = verifyVideo(mapStarterVideo, { times: [0, 5.5, 8.2], scale: 0.25 });
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.frames).toBe(3);
  });
});

function recordingSpec(): VideoSpec {
  return video({
    name: 'recording',
    width: 200,
    height: 100,
    duration: 4,
    markers: { cue: 1 },
    render: (f) => {
      f.at('cue');
      f.at(['cue', 0.5]);
      f.tween('cue', 1);
      f.tween(['cue', 1], 2);
      f.stagger(1, 'cue', 0.5, 1);
      f.stagger({ index: 2, start: 'cue', step: 0.5, duration: 1 });
      f.fade('cue', 3);
      f.fade({ in: 'cue', out: 3, fadeIn: 0.2, fadeOut: 0.3 });
      f.fade({ in: ['cue', 0.25], fadeIn: 0.5 });
      f.enter('cue');
      f.enter(['cue', 0.5], { duration: 0.6 });
    },
  });
}

describe('Frame recording — time uses', () => {
  test('records exactly one TimeRefUse per f.at/tween/stagger/fade/enter call', () => {
    const frame = renderFrame(recordingSpec(), createMockContext().ctx, 0, { record: true });
    expect(frame.record).toBe(true);
    expect(frame.timeUses).toEqual([
      { kind: 'at', ref: 'cue', start: 1 },
      { kind: 'at', ref: ['cue', 0.5], start: 1.5 },
      { kind: 'tween', ref: 'cue', start: 1, end: 2 },
      { kind: 'tween', ref: ['cue', 1], start: 2, end: 4 },
      { kind: 'stagger', ref: 'cue', start: 1, end: 2.5 },
      { kind: 'stagger', ref: 'cue', start: 1, end: 3 },
      { kind: 'fade', ref: 'cue', start: 1, end: 3.5 },
      { kind: 'fade', ref: 'cue', start: 1, end: 3.3 },
      { kind: 'fade', ref: ['cue', 0.25], start: 1.25, end: 1.75 },
      { kind: 'enter', ref: 'cue', start: 1, end: 1.4 },
      { kind: 'enter', ref: ['cue', 0.5], start: 1.5, end: 2.1 },
    ]);
    expect(frame.timeUses.filter((use) => use.kind === 'at')).toHaveLength(2);
  });

  test('does not record when record is false', () => {
    const frame = renderFrame(recordingSpec(), createMockContext().ctx, 0);
    expect(frame.record).toBe(false);
    expect(frame.timeUses).toEqual([]);
    expect(frame.labels).toEqual([]);
  });
});

describe('Frame recording — child sharing', () => {
  test('shares timeUses, labels, record flag, and the credit sink', () => {
    const parent = new Frame(createMockContext().ctx, {
      width: 200,
      height: 100,
      time: 1,
      markers: { cue: 0.5 },
      record: true,
    });
    const child = parent.child(createMockContext().ctx);
    expect(child.record).toBe(true);
    expect(child.timeUses).toBe(parent.timeUses);
    expect(child.labels).toBe(parent.labels);
    child.tween('cue', 1);
    child.noteLabel({ text: 'Child', kind: 'marker', rect: { x: 0, y: 0, width: 10, height: 10 } });
    parent.credit({ text: 'Parent credit' });
    expect(parent.timeUses).toHaveLength(1);
    expect(parent.labels).toHaveLength(1);
    expect(child.credits).toEqual([{ text: 'Parent credit' }]);
    child.credit({ text: 'Child credit' });
    expect(parent.credits.map((entry) => entry.text)).toEqual(['Parent credit', 'Child credit']);
  });
});

describe('verifyVideo runtime — time refs', () => {
  test('warns once for tweens and refs that start or end past the duration', () => {
    const spec = video({
      name: 'tween',
      width: 64,
      height: 64,
      fps: 10,
      duration: 2,
      render: (f) => {
        f.clear('#000');
        f.circle([f.time * 20, 32], 8, '#fff');
        f.tween(1.5, 1);
        f.at(3);
      },
    });
    const report = verifyVideo(spec, { times: [0, 1] });
    expect(report.ok).toBe(true);
    const issues = report.issues.filter((issue) => issue.kind === 'tween-out-of-range');
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatchObject({
      severity: 'warning',
      time: 2.5,
      message:
        'f.tween from 1.5 ends at 2.50s, after the video duration (2s); the animation never finishes.',
      hint: 'Shorten the duration or raise duration to ≥ 2.50s.',
    });
    expect(issues[1]).toMatchObject({
      severity: 'warning',
      time: 3,
      message: 'f.at from 3 starts at 3.00s, after the video duration (2s); it never runs.',
    });
  });
});

const labelViewport = { width: 1920, height: 1080 };
const stationAt: [number, number] = [127.1, 37.67];
const stationCamera = cameraForBounds(
  { west: 127.09, south: 37.665, east: 127.11, north: 37.675 },
  labelViewport,
  0,
);
const groundCamera = createCamera3D({
  lon: 126.98,
  lat: 37.55,
  zoom: 400,
  pitch: 30,
  heading: 0,
  fov: 45,
});

function recordingFrame(camera3d?: Frame['camera3d']): Frame {
  return new Frame(createMockContext().ctx, {
    ...labelViewport,
    time: 0,
    camera: stationCamera,
    ...(camera3d === undefined ? {} : { camera3d }),
    record: true,
  });
}

describe('single LabelRecord — station, marker, pin', () => {
  test('drawStation and drawMarker/drawPin record one label each', () => {
    const station = recordingFrame();
    drawStation(station, { location: stationAt, label: 'Byeollae' });
    expect(station.labels).toHaveLength(1);
    expect(station.labels[0]).toMatchObject({ kind: 'station', text: 'Byeollae' });
    const plate = recordingFrame();
    drawStation(plate, {
      location: stationAt,
      label: { primary: '별내별가람', secondary: 'Byeollae' },
    });
    expect(plate.labels).toHaveLength(1);
    expect(plate.labels[0]).toMatchObject({ kind: 'plate', text: '별내별가람 / Byeollae' });
    const marker = recordingFrame();
    drawMarker(marker, { location: stationAt, label: 'Marker' });
    expect(marker.labels).toHaveLength(1);
    expect(marker.labels[0]).toMatchObject({ kind: 'marker', text: 'Marker' });
    const pin = recordingFrame();
    drawPin(pin, { location: stationAt, label: 'Pin' });
    expect(pin.labels).toHaveLength(1);
    expect(pin.labels[0]).toMatchObject({ kind: 'marker', text: 'Pin' });
  });
});

describe('single LabelRecord — plate, callout, chip', () => {
  test('drawLabel and placeLabel record plates once, callout/chip record callout', () => {
    const frame = recordingFrame();
    drawLabel(frame, { at: [500, 500], top: 10 }, { primary: 'Plate' });
    frame.placeLabel([700, 500], { primary: 'Direct' });
    drawCallout(frame, { at: [500, 500], text: 'Callout' });
    drawChip(frame, 'Chip');
    expect(frame.labels.map((label) => [label.kind, label.text])).toEqual([
      ['plate', 'Plate'],
      ['plate', 'Direct'],
      ['callout', 'Callout'],
      ['callout', 'Chip'],
    ]);
    const hidden = recordingFrame();
    drawLabel(hidden, { at: [500, 500], top: 10 }, 'Hidden', { alpha: 0 });
    drawCallout(hidden, { at: [500, 500], text: 'Hidden', alpha: 0 });
    expect(hidden.labels).toEqual([]);
  });
});

describe('single LabelRecord — ground labels', () => {
  test('drawGroundLabels records ground labels once, including primary peak plates', () => {
    const place = recordingFrame(groundCamera);
    place.groundLabels([{ at: [126.98, 37.55], name: '서울', detail: 'Seoul' }]);
    expect(place.labels).toHaveLength(1);
    expect(place.labels[0]).toMatchObject({ kind: 'ground', text: '서울 Seoul' });
    const peak = recordingFrame(groundCamera);
    peak.groundLabels(
      [
        {
          at: [126.98, 37.55],
          name: '북한산',
          detail: 'Bukhansan · 836 m',
          kind: 'peak',
          group: 'bukhansan',
          primary: true,
        },
      ],
      { active: 'bukhansan' },
    );
    expect(peak.labels).toHaveLength(1);
    expect(peak.labels[0]).toMatchObject({ kind: 'ground', text: '북한산 / Bukhansan · 836 m' });
  });
});

type LabelInput = Omit<LabelRecord, 'time'>;

function labelVideo(records: readonly LabelInput[], overrides: Partial<VideoSpec> = {}): VideoSpec {
  return {
    name: 'labels',
    width: 200,
    height: 200,
    fps: 10,
    duration: 1,
    render: (frame) => {
      frame.clear('#000000');
      frame.circle([10 + frame.time * 20, 10], 2, '#ffffff');
      for (const record of records) {
        frame.noteLabel(record);
      }
    },
    ...overrides,
  };
}

function labelIssues(records: readonly LabelInput[], kind: string): string[] {
  const report = verifyVideo(labelVideo(records), { times: [0] });
  return report.issues.filter((issue) => issue.kind === kind).map((issue) => issue.message);
}

const farLabel: LabelInput = {
  text: 'Far',
  kind: 'ground',
  rect: { x: -300, y: -300, width: 50, height: 20 },
};
const nearLabel: LabelInput = {
  text: 'Near',
  kind: 'ground',
  rect: { x: -20, y: 10, width: 50, height: 20 },
};
const bottomLabel: LabelInput = {
  text: 'Bottom',
  kind: 'ground',
  rect: { x: 100, y: 130, width: 50, height: 20 },
};

describe('verifyVideo runtime — label bounds', () => {
  test('warns for off-screen, clipped, and safe-area ground labels', () => {
    expect(labelIssues([farLabel], 'label-offscreen')).toEqual([
      'Label "Far" is off-screen at t=0s (rect -300,-300 50×20).',
    ]);
    expect(labelIssues([farLabel], 'label-clipped')).toEqual([]);
    expect(labelIssues([nearLabel], 'label-clipped')).toEqual([
      'Label "Near" is clipped by the left canvas edge at t=0s (20px beyond).',
    ]);
    expect(labelIssues([bottomLabel], 'label-safe-area')).toEqual([
      'Label "Bottom" overlaps the bottom safe area / attribution strip (60px) at t=0s.',
    ]);
    const noCredits = verifyVideo(labelVideo([bottomLabel], { attribution: false }), {
      times: [0],
    });
    expect(noCredits.issues.filter((issue) => issue.kind === 'label-safe-area')).toEqual([]);
  });

  test('uses safe strip 60 with credits and 40 with attribution: false', () => {
    const enabled = renderFrame(labelVideo([]), createMockContext().ctx, 0);
    expect(enabled.safe.bottom).toBe(60);
    const disabled = renderFrame(
      labelVideo([], { attribution: false }),
      createMockContext().ctx,
      0,
    );
    expect(disabled.safe.bottom).toBe(40);
  });
});
function overlapMessages(kind: LabelRecord['kind'], a: string, b: string): string[] {
  const rect = { x: 50, y: 50, width: 80, height: 30 };
  return labelIssues(
    [
      { text: a, kind, rect },
      { text: b, kind, rect },
    ],
    'label-overlap',
  );
}

describe('verifyVideo runtime — label overlap', () => {
  test('warns on plate/station overlap above 25% of the smaller label only', () => {
    expect(overlapMessages('plate', 'Beta', 'Alpha')).toEqual([
      'Labels "Alpha" and "Beta" overlap at t=0s (100% of the smaller plate).',
    ]);
    expect(
      labelIssues(
        [
          { text: 'A', kind: 'plate', rect: { x: 50, y: 50, width: 100, height: 40 } },
          { text: 'B', kind: 'plate', rect: { x: 130, y: 50, width: 100, height: 40 } },
        ],
        'label-overlap',
      ),
    ).toEqual([]);
    expect(overlapMessages('station', 'Station A', 'Station B')).toHaveLength(1);
    expect(overlapMessages('ground', 'Ground A', 'Ground B')).toEqual([]);
    expect(overlapMessages('marker', 'Marker A', 'Marker B')).toEqual([]);
  });
});

describe('verifyVideo runtime — label dedupe', () => {
  test('dedupes label issues across frames and respects labels: false', () => {
    const spec = labelVideo([farLabel]);
    expect(
      verifyVideo(spec, { times: [0, 1] }).issues.filter((i) => i.kind === 'label-offscreen'),
    ).toHaveLength(1);
    expect(
      verifyVideo(spec, { times: [0], labels: false }).issues.filter(
        (i) => i.kind === 'label-offscreen',
      ),
    ).toEqual([]);
  });
});

describe('verifyVideo runtime — diagnostics toggle', () => {
  test('diagnostics: false disables static and runtime diagnostics', () => {
    const spec = labelVideo([farLabel], {
      markers: { late: 3 },
      render: (frame) => {
        frame.clear('#000000');
        frame.circle([10 + frame.time * 20, 10], 2, '#ffffff');
        frame.tween(2, 1);
        frame.noteLabel({
          text: 'Far',
          kind: 'ground',
          rect: { x: -300, y: -300, width: 50, height: 20 },
        });
      },
    });
    const disabled = verifyVideo(spec, { times: [0], diagnostics: false });
    expect(disabled.issues).toEqual([]);
    expect(disabled.ok).toBe(true);
  });
});

describe('verifyVideo runtime — labels toggle', () => {
  test('labels: false still reports time-ref warnings', () => {
    const spec = video({
      name: 'tween-only',
      width: 64,
      height: 64,
      fps: 10,
      duration: 1,
      render: (f) => {
        f.clear('#000');
        f.circle([f.time * 20, 32], 8, '#fff');
        f.tween(2, 1);
      },
    });
    const report = verifyVideo(spec, { times: [0], labels: false });
    expect(report.issues.some((issue) => issue.kind === 'tween-out-of-range')).toBe(true);
  });
});
describe('verifyVideo runtime — camera', () => {
  test('catches a non-finite camera function via the recorded frame camera once', () => {
    const spec = video({
      name: 'cam',
      width: 64,
      height: 64,
      fps: 10,
      duration: 2,
      camera: () => ({ x: Number.NaN, y: 0, zoom: 1, rotation: 0 }),
      render: (f) => {
        f.clear('#000');
        f.circle([f.time * 20, 32], 8, '#fff');
      },
    });
    const report = verifyVideo(spec, { times: [0, 1] });
    expect(report.ok).toBe(false);
    const issues = report.issues.filter((issue) => issue.kind === 'camera-non-finite');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      severity: 'error',
      time: 0,
      subject: 'camera',
      message:
        'Camera is non-finite at t=0s (x=NaN, y=0, zoom=1, rotation=0); check camera keys or the follow-camera function.',
      hint: 'Check camera keys or the follow-camera function for divisions by zero or unresolved markers.',
    });
  });
});

const attributedData = { attribution: [{ text: '© Test Data', licence: 'CC0' }] };

function attributedLayer(credited: boolean) {
  return attachSources(
    (frame: Frame) => {
      frame.circle([10 + frame.time * 10, 20], 4, '#ffffff');
      if (credited) {
        frame.credit(attributedData);
      }
    },
    [attributedData],
  );
}

function attributionVideo(layer: VideoSpec['render'], extra: Partial<VideoSpec> = {}): VideoSpec {
  return {
    name: 'attr',
    width: 64,
    height: 64,
    fps: 10,
    duration: 1,
    render: [(frame: Frame) => frame.clear('#000000'), layer],
    ...extra,
  } as VideoSpec;
}

describe('verifyVideo runtime — attribution', () => {
  test('warns only when a layer exposes .sources and its data is uncredited', () => {
    const missing = verifyVideo(attributionVideo(attributedLayer(false)), { times: [0] });
    const issues = missing.issues.filter((issue) => issue.kind === 'attribution-missing');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      severity: 'warning',
      subject: '© Test Data',
      message: 'Data source "© Test Data" is drawn but not credited.',
    });
    expect(missing.ok).toBe(true);
    const credited = verifyVideo(attributionVideo(attributedLayer(true)), { times: [0] });
    expect(credited.issues.filter((issue) => issue.kind === 'attribution-missing')).toEqual([]);
    const manual = verifyVideo(
      attributionVideo(attributedLayer(false), { attribution: attributedData }),
      {
        times: [0],
      },
    );
    expect(manual.issues.filter((issue) => issue.kind === 'attribution-missing')).toEqual([]);
    const noSources = verifyVideo(
      attributionVideo((frame: Frame) => frame.circle([10, 20], 4, '#ffffff')),
      { times: [0] },
    );
    expect(noSources.issues.filter((issue) => issue.kind === 'attribution-missing')).toEqual([]);
    const disabled = verifyVideo(attributionVideo(attributedLayer(false), { attribution: false }), {
      times: [0],
    });
    expect(disabled.issues.filter((issue) => issue.kind === 'attribution-missing')).toEqual([]);
  });
});
