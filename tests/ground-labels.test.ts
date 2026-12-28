import { describe, expect, test } from 'bun:test';

import { createCamera3D, Frame, type GroundLabel } from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const camera = createCamera3D({
  lon: 126.98,
  lat: 37.55,
  zoom: 400,
  pitch: 30,
  heading: 0,
  fov: 45,
});

const labels: GroundLabel[] = [
  { at: [126.98, 37.55], name: '서울', detail: 'Seoul' },
  {
    at: [126.98, 37.55],
    name: '북한산',
    detail: 'Bukhansan · 836 m',
    kind: 'peak',
    group: 'bukhansan',
    primary: true,
  },
  {
    at: [126.985, 37.555],
    name: '인왕산',
    detail: 'Inwangsan · 338 m',
    kind: 'peak',
    group: 'gwanaksan',
  },
];

function makeFrame() {
  const { ctx, calls, writes } = createMockCtx();
  return {
    frame: new Frame(ctx, { width: 1920, height: 1080, time: 0, camera3d: camera }),
    calls,
    writes,
  };
}

function texts(calls: { name: string; args: unknown[] }[]): string[] {
  return calls
    .filter((call) => call.name === 'fillText' || call.name === 'strokeText')
    .map((call) => String(call.args[0]));
}

describe('drawGroundLabels', () => {
  test('draws place names with their detail and peak markers', () => {
    const { frame, calls } = makeFrame();
    frame.groundLabels(labels, { active: 'bukhansan' });
    const drawn = texts(calls).join('');
    expect(drawn).toContain('서울 Seoul');
    expect(drawn).toContain('북한산');
    expect(drawn).toContain('Bukhansan · 836 m');
    expect(calls.some((call) => call.name === 'arc')).toBe(true);
  });

  test('hides non-active peaks outside their group and reveals them when framed', () => {
    const hidden = makeFrame();
    hidden.frame.groundLabels(labels, { active: 'bukhansan' });
    expect(texts(hidden.calls).join('')).not.toContain('인왕산');
    const shown = makeFrame();
    shown.frame.groundLabels(labels, { active: 'gwanaksan' });
    expect(texts(shown.calls).join('')).toContain('인왕산');
  });

  test('skips anchors behind the camera', () => {
    const { frame, calls } = makeFrame();
    frame.withCamera3d({ ...camera, pitch: 85 }, () => {
      frame.groundLabels([{ at: [126.98, 20], name: 'far', kind: 'place' }]);
    });
    expect(texts(calls)).not.toContain('far');
  });
});
