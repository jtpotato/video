import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  createPreviewOpenServer,
  type OpenCommand,
  openCommands,
  type PreviewOpenServer,
  resolveSceneFile,
} from '../packages/renderer/src/host/preview-open.ts';

const URL = 'http://localhost/__preview/open';
const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'video-open-'));
  dirs.push(dir);
  return dir;
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

function tempProject(): string {
  const root = tempDir();
  writeFiles(root, {
    'src/video.ts': 'export default {};\n',
    'src/walk.ts': 'export default {};\n',
    'scenes.json': JSON.stringify({
      default: 'arrival',
      scenes: { arrival: 'src/video.ts', walk: 'src/walk.ts' },
    }),
  });
  return root;
}

function postRequest(body?: unknown): Request {
  return new Request(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function recordingLaunch(
  launched: OpenCommand[],
  failOn?: string,
): (target: OpenCommand) => Promise<void> {
  return async (target) => {
    launched.push(target);
    if (target.label === failOn) {
      throw new Error('command failed');
    }
  };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('preview scene file resolution', () => {
  test('resolves the default and named scenes to absolute entry paths', () => {
    const root = tempProject();
    expect(resolveSceneFile(root)).toEqual({
      name: 'arrival',
      entry: 'src/video.ts',
      path: join(root, 'src/video.ts'),
    });
    expect(resolveSceneFile(root, 'walk')).toEqual({
      name: 'walk',
      entry: 'src/walk.ts',
      path: join(root, 'src/walk.ts'),
    });
  });

  test('rejects unknown names, path traversal, and entries outside the project', () => {
    const root = tempProject();
    expect(() => resolveSceneFile(root, 'missing')).toThrow('Unknown scene "missing"');
    expect(() => resolveSceneFile(root, '../package.json')).toThrow('Invalid scene name');
    expect(() => resolveSceneFile(root, 'src/video.ts')).toThrow('Invalid scene name');

    const parent = tempDir();
    const nested = join(parent, 'project');
    writeFiles(nested, {
      'scenes.json': JSON.stringify({ scenes: { leak: '../shared.ts' } }),
    });
    writeFiles(parent, { 'shared.ts': 'export default {};\n' });
    expect(() => resolveSceneFile(nested, 'leak')).toThrow('must stay inside the project');
  });
});

describe('preview open commands', () => {
  test('prefers code -r and only falls back to open on macOS', () => {
    const which = (name: string) => (name === 'code' ? '/bin/code' : '/usr/bin/open');
    expect(openCommands('/p/a.ts', { platform: 'linux', which })).toEqual([
      { command: '/bin/code', args: ['-r', '/p/a.ts'], label: 'code -r' },
    ]);
    expect(openCommands('/p/a.ts', { platform: 'darwin', which })).toEqual([
      { command: '/bin/code', args: ['-r', '/p/a.ts'], label: 'code -r' },
      {
        command: '/usr/bin/open',
        args: ['-a', 'Visual Studio Code', '/p/a.ts'],
        label: 'open -a "Visual Studio Code"',
      },
    ]);
    expect(openCommands('/p/a.ts', { platform: 'darwin', which: () => undefined })).toEqual([]);
  });
});

function whichCodeOpen(name: string): string | undefined {
  if (name === 'code') {
    return '/bin/code';
  }
  return name === 'open' ? '/usr/bin/open' : undefined;
}

function codeServer(
  root: string,
  launch: (target: OpenCommand) => Promise<void>,
): PreviewOpenServer {
  return createPreviewOpenServer({ root, platform: 'darwin', which: whichCodeOpen, launch });
}

describe('preview open status', () => {
  test('reports availability and the active scene file on GET', async () => {
    const server = codeServer(tempProject(), async () => {});
    const response = await server.handle(new Request(`${URL}?scene=walk`));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({
      available: true,
      scene: 'walk',
      file: 'src/walk.ts',
      command: 'code -r',
    });
  });

  test('reports unavailable and refuses to launch when no launcher exists', async () => {
    let called = false;
    const missing = createPreviewOpenServer({
      root: tempProject(),
      platform: 'linux',
      which: () => undefined,
      launch: async () => {
        called = true;
      },
    });
    const status = await missing.handle(new Request(URL));
    expect(await status?.json()).toMatchObject({ available: false });
    const opened = await missing.handle(postRequest({ scene: 'arrival' }));
    expect(opened?.status).toBe(503);
    const body = (await opened?.json()) as { error: string };
    expect(body.error).toStartWith('Could not open VS Code: ');
    expect(called).toBe(false);
  });
});

describe('preview open launch', () => {
  test('launches code -r for the requested scene', async () => {
    const root = tempProject();
    const launched: OpenCommand[] = [];
    const server = codeServer(root, recordingLaunch(launched));
    const response = await server.handle(postRequest({ scene: 'walk' }));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ ok: true, scene: 'walk', file: 'src/walk.ts' });
    expect(launched).toEqual([
      { command: '/bin/code', args: ['-r', join(root, 'src/walk.ts')], label: 'code -r' },
    ]);
  });

  test('falls back to open -a on macOS and defaults to the registry scene', async () => {
    const root = tempProject();
    const attempts: OpenCommand[] = [];
    const server = codeServer(root, recordingLaunch(attempts, 'code -r'));
    const response = await server.handle(postRequest());
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({
      ok: true,
      scene: 'arrival',
      command: 'open -a "Visual Studio Code"',
    });
    expect(attempts.map((item) => item.label)).toEqual(['code -r', 'open -a "Visual Studio Code"']);
    expect(attempts[1]?.args).toEqual(['-a', 'Visual Studio Code', join(root, 'src/video.ts')]);
  });

  test('returns a clear 503 error when every launcher fails', async () => {
    const failing = codeServer(tempProject(), async () => {
      throw new Error('Unable to find application named "Visual Studio Code"');
    });
    const response = await failing.handle(postRequest({ scene: 'arrival' }));
    expect(response?.status).toBe(503);
    const failure = (await response?.json()) as { error: string };
    expect(failure.error).toStartWith('Could not open VS Code: ');
    expect(failure.error).toContain('Unable to find application named "Visual Studio Code"');
  });
});

describe('preview open validation', () => {
  test('rejects malformed bodies, unknown scenes, and traversal without launching', async () => {
    const launched: OpenCommand[] = [];
    const server = codeServer(tempProject(), recordingLaunch(launched));
    const cases: [Request, string][] = [
      [postRequest('{'), 'Request body must be JSON'],
      [postRequest({ scene: 42 }), 'scene must be a non-empty string'],
      [postRequest({ scene: 'missing' }), 'Unknown scene "missing"'],
      [postRequest({ scene: '../package.json' }), 'Invalid scene name'],
      [postRequest({ scene: '/etc/passwd' }), 'Invalid scene name'],
    ];
    for (const [request, message] of cases) {
      const response = await server.handle(request);
      expect(response?.status).toBe(400);
      expect(((await response?.json()) as { error: string }).error).toContain(message);
    }
    const query = await server.handle(new Request(`${URL}?scene=../secrets`));
    expect(query?.status).toBe(400);
    const method = await server.handle(new Request(URL, { method: 'DELETE' }));
    expect(method?.status).toBe(405);
    expect(await server.handle(new Request('http://localhost/other'))).toBeUndefined();
    expect(launched).toEqual([]);
  });
});
