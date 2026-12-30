import { expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { datasets } from '@video/data';
import { defineScene, resolveScene, video } from '@video/renderer';

import { type DataCliIO, runDataCli } from '../packages/data/src/host/fetch-cli.ts';

const ROOT = resolve(import.meta.dir, '..');
const DATASET_URL = pathToFileURL(join(ROOT, 'packages/data/src/dataset.ts')).href;
const RENDERER_URL = pathToFileURL(join(ROOT, 'packages/renderer/src/index.ts')).href;

const ALPHA = `alpha: d.osmBasemap({ bbox: [127.08, 37.65, 127.1, 37.67], layers: ['building'] })`;
const BETA = `beta: d.osmBasemap({ bbox: [127.2, 37.7, 127.3, 37.8], layers: ['building'] })`;

const overpassResponse = {
  elements: [
    {
      type: 'way',
      id: 1,
      tags: { building: 'yes' },
      geometry: [
        { lat: 37.66, lon: 127.1 },
        { lat: 37.6601, lon: 127.1001 },
        { lat: 37.6602, lon: 127.1002 },
      ],
    },
  ],
};

const twoBuildingResponse = {
  elements: [
    ...overpassResponse.elements,
    {
      type: 'way',
      id: 2,
      tags: { building: 'yes' },
      geometry: [
        { lat: 37.661, lon: 127.101 },
        { lat: 37.6611, lon: 127.1011 },
        { lat: 37.6612, lon: 127.1012 },
      ],
    },
  ],
};

type Event = Record<string, unknown>;
interface CliResult {
  code: number;
  lines: string[];
  events: Event[];
}

function makeProject(dataSpec: string): { root: string; videoPath: string } {
  const root = mkdtempSync(join(tmpdir(), 'video-data-cli-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  const source = [
    `import { datasets } from ${JSON.stringify(DATASET_URL)};`,
    `import { defineScene, video } from ${JSON.stringify(RENDERER_URL)};`,
    `const d = datasets(import.meta.url);`,
    `export default defineScene({`,
    `  name: 'fixture',`,
    `  data: { ${dataSpec} },`,
    `  build: () => video({ duration: 1, render: () => {} }),`,
    `});`,
  ].join('\n');
  const videoPath = join(root, 'src/video.ts');
  writeFileSync(videoPath, source);
  return { root, videoPath };
}

function jsonFetch(payload: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(payload), { status: 200 })) as unknown as typeof fetch;
}

const noSleep = async (): Promise<void> => {};

async function runCli(args: string[], io: DataCliIO = {}): Promise<CliResult> {
  const lines: string[] = [];
  const sink = (line: string) => lines.push(line);
  const code = await runDataCli(args, { ...io, stdout: sink, stderr: sink });
  const events = lines
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Event);
  return { code, lines, events };
}

function datasetEvents(events: Event[], state: string): Event[] {
  return events.filter((event) => event.event === 'dataset' && event.state === state);
}

function jsonFiles(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.endsWith('.json'));
}

function expectAdaptedEnvelope(file: string): void {
  const envelope = JSON.parse(readFileSync(file, 'utf8')) as {
    cache: { kind: string; params: Record<string, unknown> };
    data: { type: string; features: Array<{ properties: { layer: string } }> };
  };
  expect(envelope.cache.kind).toBe('OSM basemap');
  expect(envelope.cache.params.bbox).toBeDefined();
  expect(envelope.data.type).toBe('FeatureCollection');
  expect(envelope.data.features[0]!.properties.layer).toBe('building');
}

function expectStatusRows(events: Event[]): void {
  const rows = events.filter((event) => event.event === 'status');
  expect(rows.map((row) => row.state).sort()).toEqual(['cached', 'missing']);
  const ok = rows.every(
    (row) =>
      row.kind === 'OSM basemap' &&
      String(row.source).includes('overpass') &&
      String(row.licence).includes('ODbL') &&
      JSON.stringify(row.attribution).includes('OpenStreetMap'),
  );
  expect(ok).toBe(true);
}

test('fetch writes adapted caches; status lists cached/missing; clean removes caches', async () => {
  const { root } = makeProject(`${ALPHA}, ${BETA}`);
  try {
    const fetch = await runCli(['fetch', root, '--json'], {
      cwd: root,
      fetchImpl: jsonFetch(overpassResponse),
      sleepImpl: noSleep,
    });
    expect(fetch.code).toBe(0);
    const fetched = datasetEvents(fetch.events, 'fetched');
    expect(fetched).toHaveLength(2);
    expect(fetched.every((e) => (e.bytes as number) > 0 && (e.ms as number) >= 0)).toBe(true);
    const dataDir = join(root, 'src/data');
    const files = jsonFiles(dataDir);
    expect(files).toHaveLength(2);
    expectAdaptedEnvelope(join(dataDir, files[0]!));
    rmSync(join(dataDir, files[0]!));
    writeFileSync(join(dataDir, 'notes.ts'), 'export {};');
    const status = await runCli(['status', root, '--json'], { cwd: root });
    expect(status.code).toBe(0);
    expectStatusRows(status.events);
    const clean = await runCli(['clean', root, '--json'], { cwd: root });
    expect(clean.code).toBe(0);
    expect(jsonFiles(dataDir)).toEqual([]);
    expect(existsSync(join(dataDir, 'notes.ts'))).toBe(true);
    const removed = clean.events.filter((event) => event.event === 'removed');
    expect(removed).toHaveLength(1);
    expect(String(removed[0]!.path)).toStartWith('src/data/');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function rateLimitMock(): { fetchImpl: typeof fetch; calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    fetchImpl: (async () => {
      calls++;
      if (calls === 1) {
        return new Response('slow down', { status: 429, headers: { 'Retry-After': '37' } });
      }
      return new Response(JSON.stringify(overpassResponse), { status: 200 });
    }) as unknown as typeof fetch,
  };
}

test('rate-limit waits emit a wait event and retry with the Retry-After delay', async () => {
  const { root } = makeProject(ALPHA);
  try {
    const delays: number[] = [];
    const mock = rateLimitMock();
    const json = await runCli(['fetch', root, '--json'], {
      cwd: root,
      fetchImpl: mock.fetchImpl,
      sleepImpl: async (ms) => {
        delays.push(ms);
      },
    });
    expect(json.code).toBe(0);
    expect(delays).toEqual([37000]);
    expect(mock.calls()).toBe(2);
    expect(json.events).toContainEqual(
      expect.objectContaining({
        event: 'wait',
        host: 'overpass-api.de',
        status: 429,
        waitMs: 37000,
      }),
    );
    expect(datasetEvents(json.events, 'fetched')).toHaveLength(1);
    const human = await runCli(['fetch', root, '--refresh'], {
      cwd: root,
      fetchImpl: rateLimitMock().fetchImpl,
      sleepImpl: noSleep,
    });
    expect(human.code).toBe(0);
    expect(human.lines).toContain('rate limited by overpass-api.de, waiting 37s');
    expect(human.lines.some((line) => line.startsWith('fetched  alpha'))).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('--no-wait fails fast on rate limits without sleeping', async () => {
  const { root } = makeProject(ALPHA);
  try {
    const delays: number[] = [];
    let calls = 0;
    const result = await runCli(['fetch', root, '--no-wait', '--json'], {
      cwd: root,
      fetchImpl: (async () => {
        calls++;
        return new Response('slow down', { status: 429, headers: { 'Retry-After': '37' } });
      }) as unknown as typeof fetch,
      sleepImpl: async (ms) => {
        delays.push(ms);
      },
    });
    expect(result.code).toBe(1);
    expect(delays).toEqual([]);
    expect(calls).toBe(1);
    const failed = datasetEvents(result.events, 'failed')[0]!;
    expect(String(failed.error)).toContain('rate limited by overpass-api.de');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('missing data errors name the command and the worktree copy hint', async () => {
  const { root, videoPath } = makeProject(ALPHA);
  try {
    const result = await runCli(['fetch', root, '--json'], {
      cwd: root,
      fetchImpl: (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
      sleepImpl: noSleep,
    });
    expect(result.code).toBe(1);
    const cliError = String(datasetEvents(result.events, 'failed')[0]!.error);
    expect(cliError).toContain('bun run data:fetch');
    expect(cliError).toContain('another worktree');
    expect(cliError).toContain('gitignored per worktree');
    expect(cliError).toContain(root);
    const message = await offlineSceneError(root, videoPath);
    expect(message).toContain('Missing cached data for "quakes"');
    expect(message).toContain('bun run data:fetch');
    expect(message).toContain('another worktree');
    expect(message).toContain('gitignored per worktree');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

async function offlineSceneError(root: string, videoPath: string): Promise<string> {
  const d = datasets(import.meta.url, { dir: pathToFileURL(join(root, 'src/data/')) });
  const definition = defineScene({
    name: 'quake-pulse',
    data: {
      quakes: d.osmBasemap({
        bbox: [127.08, 37.65, 127.1, 37.67],
        layers: ['building'],
        offline: true,
      }),
    },
    build: () => video({ duration: 1, render: () => {} }),
  });
  const error = await resolveScene(definition, { context: videoPath }).catch(
    (caught: unknown) => caught,
  );
  return (error as Error).message;
}

function featureCount(name: string): number {
  const envelope = JSON.parse(readFileSync(join(name), 'utf8')) as {
    data: { features: unknown[] };
  };
  return envelope.data.features.length;
}

test('optional dataset failures warn without failing; adapt rewrites existing caches', async () => {
  const { root } = makeProject(
    `${ALPHA}, extra: d.osmBasemap({ bbox: [127.2, 37.7, 127.3, 37.8], layers: ['building'], optional: true })`,
  );
  try {
    let calls = 0;
    const first = await runCli(['fetch', root, '--concurrency', '1', '--no-wait', '--json'], {
      cwd: root,
      fetchImpl: (async () => {
        calls++;
        return calls === 1
          ? new Response(JSON.stringify(overpassResponse), { status: 200 })
          : new Response('busy', { status: 500 });
      }) as unknown as typeof fetch,
      sleepImpl: noSleep,
    });
    expect(first.code).toBe(0);
    expect(datasetEvents(first.events, 'fetched')).toHaveLength(1);
    expect(datasetEvents(first.events, 'failed')).toHaveLength(1);
    expect(first.events).toContainEqual(
      expect.objectContaining({ event: 'summary', failed: 0, optionalFailed: 1, exitCode: 0 }),
    );
    const adapt = await runCli(['adapt', root, '--json'], {
      cwd: root,
      fetchImpl: jsonFetch(twoBuildingResponse),
      sleepImpl: noSleep,
    });
    expect(adapt.code).toBe(0);
    expect(datasetEvents(adapt.events, 'fetched')).toHaveLength(2);
    expect(
      jsonFiles(join(root, 'src/data')).map((name) => featureCount(join(root, 'src/data', name))),
    ).toEqual([2, 2]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
