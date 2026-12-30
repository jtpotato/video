import { describe, expect, test } from 'bun:test';

import {
  buildDiagnostics,
  clearSceneMemo,
  defineScene,
  describeScene,
  isSceneDefinition,
  reportDiagnostic,
  resolveScene,
  validateVideo,
  video,
  type VideoSpec,
} from '@video/renderer';

function makeVideo(name = 'demo'): VideoSpec {
  return video({ name, duration: 1, render: () => {} });
}

describe('defineScene()', () => {
  test('creates a frozen scene definition without running loaders', () => {
    let calls = 0;
    const build = (data: { n: number }) => video({ duration: data.n, render: () => {} });
    const definition = defineScene({
      name: 'demo',
      data: {
        n: () => {
          calls++;
          return 2;
        },
      },
      build,
    });
    expect(calls).toBe(0);
    expect(Object.isFrozen(definition)).toBe(true);
    expect(definition.kind).toBe('scene');
    expect(definition.name).toBe('demo');
    expect(definition.build).toBe(build);
    expect(isSceneDefinition(definition)).toBe(true);
    expect(isSceneDefinition(makeVideo())).toBe(false);
    expect(isSceneDefinition(null)).toBe(false);
    expect(isSceneDefinition({ kind: 'scene' })).toBe(false);
  });
});

describe('defineScene() validation', () => {
  test('validates the definition shape', () => {
    expect(() => defineScene({ build: 'nope' as unknown as () => VideoSpec })).toThrow(
      'defineScene() build must be a function',
    );
    expect(() =>
      defineScene({
        data: null as unknown as Record<string, never>,
        build: () => makeVideo(),
      }),
    ).toThrow('defineScene() data must be an object');
    expect(() =>
      defineScene({
        data: { map: 42 as unknown as () => number },
        build: () => makeVideo(),
      }),
    ).toThrow('defineScene() data loader "map" must be a function');
  });
});

describe('defineScene() typing', () => {
  test('types resolved loader data by key', () => {
    const definition = defineScene({
      data: { n: async () => 3, label: () => 'hi' },
      build: ({ n, label }) => {
        const count: number = n;
        const text: string = label;
        return video({ name: text, duration: count, render: () => {} });
      },
    });
    expect(definition.name).toBeUndefined();
  });
});

describe('describeScene()', () => {
  test('describes definitions, plain videos, and module namespaces', () => {
    const definition = defineScene({
      name: 'lazy',
      data: { b: () => 1, a: () => 2 },
      build: () => makeVideo(),
    });
    expect(describeScene(definition)).toEqual({
      name: 'lazy',
      lazy: true,
      dataKeys: ['b', 'a'],
    });
    expect(describeScene({ default: definition })).toEqual({
      name: 'lazy',
      lazy: true,
      dataKeys: ['b', 'a'],
    });
    const plain = makeVideo('plain');
    expect(describeScene(plain)).toEqual({ name: 'plain', lazy: false, dataKeys: [] });
    expect(describeScene({ default: plain })).toEqual({
      name: 'plain',
      lazy: false,
      dataKeys: [],
    });
  });

  test('omits the name for unnamed definitions', () => {
    const unnamed = defineScene({ build: () => makeVideo() });
    expect(describeScene(unnamed)).toEqual({ lazy: true, dataKeys: [] });
  });
});

describe('resolveScene() plain values', () => {
  test('returns plain VideoSpec values unchanged', async () => {
    const plain = makeVideo('plain');
    expect(await resolveScene(plain)).toBe(plain);
    expect(await resolveScene({ default: plain })).toBe(plain);
  });

  test('validates the VideoSpec shape with optional context', async () => {
    await expect(resolveScene({} as VideoSpec)).rejects.toThrow(
      'Expected a VideoSpec or defineScene() definition',
    );
    await expect(
      resolveScene({ ...makeVideo(), duration: 0 }, { context: 'entry.ts' }),
    ).rejects.toThrow('Expected a VideoSpec or defineScene() definition (entry.ts)');
  });
});

describe('resolveScene() loaders', () => {
  test('runs loaders in parallel and passes resolved data to build', async () => {
    let resolveA!: (value: number) => void;
    const aPromise = new Promise<number>((resolve) => {
      resolveA = resolve;
    });
    const started: string[] = [];
    const definition = defineScene({
      name: 'demo',
      data: {
        a: () => {
          started.push('a');
          return aPromise;
        },
        b: () => {
          started.push('b');
          return 'b';
        },
      },
      build: (data) => {
        expect(data.a).toBe(5);
        expect(data.b).toBe('b');
        return makeVideo('built');
      },
    });
    const pending = resolveScene(definition);
    await Promise.resolve();
    expect(started).toEqual(['a', 'b']);
    resolveA(5);
    expect((await pending).name).toBe('built');
  });
});

describe('resolveScene() overrides', () => {
  test('uses data overrides without calling loaders, including undefined overrides', async () => {
    let calls = 0;
    let received: unknown = 'unset';
    const definition = defineScene({
      name: 'override',
      data: {
        x: () => {
          calls++;
          return 2;
        },
      },
      build: (data) => {
        received = data.x;
        return makeVideo();
      },
    });
    await resolveScene(definition, { data: { x: undefined } });
    expect(calls).toBe(0);
    expect(received).toBeUndefined();
    await resolveScene(definition, { data: { x: 7 } });
    expect(calls).toBe(0);
    expect(received).toBe(7);
  });
});

describe('resolveScene() loader errors', () => {
  test('wraps loader failures with key, name, context, and original message', async () => {
    const definition = defineScene({
      name: 'demo',
      data: {
        map: () => {
          throw new Error('boom');
        },
      },
      build: () => makeVideo(),
    });
    await expect(resolveScene(definition, { context: 'entry.ts' })).rejects.toThrow(
      'Failed to load scene data "map" for "demo" (entry.ts): boom',
    );
    const unnamed = defineScene({
      data: { map: () => Promise.reject(new Error('async boom')) },
      build: () => makeVideo(),
    });
    await expect(resolveScene(unnamed)).rejects.toThrow(
      'Failed to load scene data "map" for "scene": async boom',
    );
  });
});

describe('resolveScene() memoization', () => {
  test('memoizes per definition, evicts failures, and resets with clearSceneMemo()', async () => {
    let calls = 0;
    let fail = true;
    const definition = defineScene({
      data: {
        x: () => {
          calls++;
          if (fail) {
            fail = false;
            throw new Error('first fails');
          }
          return 1;
        },
      },
      build: () => makeVideo(),
    });
    await expect(resolveScene(definition)).rejects.toThrow('first fails');
    const first = await resolveScene(definition);
    const second = await resolveScene(definition);
    expect(second).toBe(first);
    expect(calls).toBe(2);
    clearSceneMemo();
    const third = await resolveScene(definition);
    expect(third).not.toBe(first);
    expect(calls).toBe(3);
  });
});

describe('resolveScene() memo overrides', () => {
  test('bypasses the memo when data overrides are provided', async () => {
    let builds = 0;
    let loaderCalls = 0;
    const definition = defineScene({
      data: {
        x: () => {
          loaderCalls++;
          return 1;
        },
      },
      build: () => {
        builds++;
        return makeVideo(`build-${builds}`);
      },
    });
    const first = await resolveScene(definition);
    const overridden = await resolveScene(definition, { data: { x: 9 } });
    expect(first.name).toBe('build-1');
    expect(overridden.name).toBe('build-2');
    expect(loaderCalls).toBe(1);
  });
});

describe('resolveScene() build diagnostics', () => {
  test('attaches build diagnostics from collectDiagnostics', async () => {
    const definition = defineScene({
      name: 'diagnostics',
      build: () => {
        reportDiagnostic({
          severity: 'warning',
          kind: 'attribution-missing',
          message: 'Data source is drawn but not credited.',
        });
        return makeVideo();
      },
    });
    const resolved = await resolveScene(definition);
    expect(buildDiagnostics(resolved)).toHaveLength(1);
    expect(validateVideo(resolved).some((d) => d.kind === 'attribution-missing')).toBe(true);
    const excluded = validateVideo(resolved, { includeBuildDiagnostics: false });
    expect(excluded.some((d) => d.kind === 'attribution-missing')).toBe(false);
  });

  test('validates the build result', async () => {
    const invalid = defineScene({
      name: 'invalid',
      build: () => ({ name: 'nope' }) as unknown as VideoSpec,
    });
    await expect(resolveScene(invalid, { context: 'bad.ts' })).rejects.toThrow(
      'Expected a VideoSpec or defineScene() definition (bad.ts)',
    );
  });
});

describe('resolveScene() module namespaces', () => {
  test('resolves a definition exported as the default of a module namespace', async () => {
    let loads = 0;
    const definition = defineScene({
      name: 'module',
      data: {
        n: () => {
          loads++;
          return 3;
        },
      },
      build: ({ n }) => makeVideo(`n-${n}`),
    });
    const resolved = await resolveScene({ default: definition });
    expect(resolved.name).toBe('n-3');
    expect(loads).toBe(1);
  });

  test('evicts failed builds so a retry can resolve', async () => {
    let builds = 0;
    const definition = defineScene({
      name: 'flaky',
      build: () => {
        builds++;
        if (builds === 1) {
          throw new Error('first build fails');
        }
        return makeVideo(`build-${builds}`);
      },
    });
    await expect(resolveScene(definition)).rejects.toThrow('first build fails');
    const resolved = await resolveScene(definition);
    expect(resolved.name).toBe('build-2');
    expect(await resolveScene(definition)).toBe(resolved);
  });
});
