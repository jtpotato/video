import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  createPreviewRenderServer,
  parsePreviewProgress,
  type PreviewRenderJob,
} from '../packages/renderer/src/host/preview-render.ts';

const dirs: string[] = [];
const RENDERER_URL = pathToFileURL(resolve('packages/renderer/src/index.ts')).href;
const CLI_PATH = resolve('packages/renderer/src/host/cli.ts');
const hasFfmpeg = Bun.which('ffmpeg') !== null;

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeProject(sceneSource: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'video-preview-render-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'preview-render-test', private: true, type: 'module' }),
  );
  writeFileSync(join(dir, 'src/video.ts'), sceneSource);
  return dir;
}

function sceneSource(options: { duration: number; fps: number; body: string }): string {
  return [
    `import { video } from '${RENDERER_URL}';`,
    `export default video({ name: 'preview-test', width: 64, height: 64, fps: ${options.fps}, duration: ${options.duration}, render: ${options.body} });`,
    '',
  ].join('\n');
}

function serverFor(root: string) {
  return createPreviewRenderServer({ root, cliPath: CLI_PATH });
}

async function postJson(url: string, body?: unknown): Promise<{ status: number; data: unknown }> {
  const response = await serverHandle(
    new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { status: response.status, data: await response.json() };
}

let activeServer: ReturnType<typeof serverFor> | undefined;

function serverHandle(request: Request): Promise<Response> {
  if (!activeServer) {
    throw new Error('No active preview render server');
  }
  return activeServer
    .handle(request)
    .then((response) => response ?? new Response(null, { status: 404 }));
}

async function waitForTerminal(id: string, timeoutMs = 30_000): Promise<PreviewRenderJob> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const response = await serverHandle(new Request(`http://localhost/__preview/render/${id}`));
    const job = (await response.json()) as PreviewRenderJob;
    if (job.status !== 'running') {
      return job;
    }
    await Bun.sleep(50);
  }
  throw new Error(`Render job ${id} did not finish in ${timeoutMs}ms`);
}

async function expectMp4File(job: PreviewRenderJob): Promise<void> {
  const fileResponse = await serverHandle(new Request(`http://localhost${job.fileUrl}`));
  expect(fileResponse.status).toBe(200);
  expect(fileResponse.headers.get('Content-Type')).toBe('video/mp4');
  const bytes = new Uint8Array(await fileResponse.arrayBuffer());
  expect(bytes.length).toBeGreaterThan(100);
  expect(String.fromCharCode(...bytes.slice(4, 8))).toBe('ftyp');
  expect(fileResponse.headers.get('Content-Disposition')).toContain('inline');
  const download = await serverHandle(new Request(`http://localhost${job.downloadUrl}`));
  expect(download.headers.get('Content-Disposition')).toContain('attachment');
}

describe('parsePreviewProgress', () => {
  test('parses progress JSON lines and ignores everything else', () => {
    expect(parsePreviewProgress('{"type":"progress","rendered":4,"total":10}')).toEqual({
      rendered: 4,
      total: 10,
    });
    expect(parsePreviewProgress('Rendered 4/10 frames')).toBeUndefined();
    expect(parsePreviewProgress('{"type":"progress","rendered":4}')).toBeUndefined();
    expect(parsePreviewProgress('not json')).toBeUndefined();
  });
});

describe('preview render endpoints validation', () => {
  test('rejects unknown scenes, unknown jobs, and wrong methods', async () => {
    const root = makeProject(sceneSource({ duration: 0.4, fps: 5, body: '() => {}' }));
    activeServer = serverFor(root);
    const unknownScene = await postJson('http://localhost/__preview/render', { scene: 'nope' });
    expect(unknownScene.status).toBe(400);
    expect(JSON.stringify(unknownScene.data)).toContain('Unknown scene');
    const unknownJob = await serverHandle(new Request('http://localhost/__preview/render/missing'));
    expect(unknownJob.status).toBe(404);
    const wrongMethod = await serverHandle(new Request('http://localhost/__preview/render'));
    expect(wrongMethod.status).toBe(405);
  });

  test('ignores requests outside the preview render routes', async () => {
    const root = makeProject(sceneSource({ duration: 0.4, fps: 5, body: '() => {}' }));
    activeServer = serverFor(root);
    expect(await activeServer.handle(new Request('http://localhost/fonts/a.ttf'))).toBeUndefined();
  });
});

describe('preview render jobs', () => {
  test.skipIf(!hasFfmpeg)('renders the scene to an MP4 and serves progress and file', async () => {
    const root = makeProject(
      sceneSource({
        duration: 0.4,
        fps: 5,
        body: "(f) => { f.clear('#123456'); f.circle([32, 32], 10, '#ffffff'); }",
      }),
    );
    activeServer = serverFor(root);
    const started = await postJson('http://localhost/__preview/render', { scene: 'default' });
    expect(started.status).toBe(202);
    const job = started.data as PreviewRenderJob;
    expect(job.id).toBeTruthy();
    const finished = await waitForTerminal(job.id);
    expect(finished.status).toBe('done');
    expect(finished.rendered).toBe(2);
    expect(finished.total).toBe(2);
    expect(finished.fileName).toBe('default.mp4');
    expect(finished.fileUrl).toBe(`/__preview/render/${job.id}/file`);
    expect(existsSync(join(root, 'output/default.mp4'))).toBe(true);
    const files = readdirSync(join(root, 'output'));
    expect(files.some((name) => name.startsWith('.preview-'))).toBe(false);
    await expectMp4File(finished);
  });
});

describe('preview render cancel', () => {
  test.skipIf(!hasFfmpeg)('cancels a running render and cleans up its temp file', async () => {
    const root = makeProject(
      sceneSource({
        duration: 20,
        fps: 30,
        body: '() => { const start = Date.now(); while (Date.now() - start < 5) {} }',
      }),
    );
    activeServer = serverFor(root);
    const started = await postJson('http://localhost/__preview/render', { scene: 'default' });
    const job = started.data as PreviewRenderJob;
    await Bun.sleep(150);
    const cancelled = await postJson(`http://localhost/__preview/render/${job.id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect((cancelled.data as PreviewRenderJob).status).toBe('cancelled');
    const finished = await waitForTerminal(job.id);
    expect(finished.status).toBe('cancelled');
    expect(existsSync(join(root, 'output/default.mp4'))).toBe(false);
    const files = existsSync(join(root, 'output')) ? readdirSync(join(root, 'output')) : [];
    expect(files.some((name) => name.startsWith('.preview-'))).toBe(false);
  });
});
