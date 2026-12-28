import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { previewPageHtml, resolvePreviewPage } from '../packages/renderer/src/host/page.ts';

const dirs: string[] = [];

function tempProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'video-preview-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src/video.ts'), 'export default {};\n');
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('preview page HTML', () => {
  test('renders a canvas shell with the module entry', () => {
    const html = previewPageHtml({ title: 'A & B', entry: '/src/main.ts' });
    expect(html).toContain('<canvas id="stage"></canvas>');
    expect(html).toContain('<script type="module" src="/src/main.ts"></script>');
    expect(html).toContain('<title>A &amp; B — @video/renderer preview</title>');
  });
});

describe('preview page resolution', () => {
  test('uses a custom index.html when present', () => {
    const root = tempProject();
    const custom = join(root, 'index.html');
    writeFileSync(custom, '<!doctype html><canvas id="stage"></canvas>');
    expect(resolvePreviewPage(root)).toEqual({ htmlPath: custom, generated: false });
  });

  test('generates a page and scene entry when index.html and main.ts are absent', () => {
    const root = tempProject();
    const page = resolvePreviewPage(root);
    const cacheDir = join(root, 'node_modules/.cache/@video/renderer');
    expect(page).toEqual({ htmlPath: join(cacheDir, 'index.html'), generated: true });
    expect(readFileSync(page.htmlPath, 'utf8')).toContain(
      '<script type="module" src="./entry.ts"></script>',
    );
    const entry = readFileSync(join(cacheDir, 'entry.ts'), 'utf8');
    expect(entry).toContain("from '@video/renderer/preview'");
    expect(entry).toContain(
      "{ name: 'default', load: () => import('../../../../src/video.ts').then((m) => m.default) },",
    );
    expect(entry).toContain('mountPreviewScenes(');
    expect(entry).toContain("{ defaultScene: 'default' }");
  });
});

describe('preview page overrides', () => {
  test('loads src/main.ts when present without index.html', () => {
    const root = mkdtempSync(join(tmpdir(), 'video-preview-'));
    dirs.push(root);
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src/main.ts'), 'export {};\n');
    const page = resolvePreviewPage(root);
    expect(page.generated).toBe(true);
    expect(readFileSync(page.htmlPath, 'utf8')).toContain(
      '<script type="module" src="/src/main.ts"></script>',
    );
    expect(existsSync(join(root, 'node_modules/.cache/@video/renderer/entry.ts'))).toBe(false);
  });

  test('throws when a generated page has no scenes.json or src/video.ts', () => {
    const root = mkdtempSync(join(tmpdir(), 'video-preview-'));
    dirs.push(root);
    expect(() => resolvePreviewPage(root)).toThrow('Missing video entry');
  });
});

describe('preview page scene registry', () => {
  test('generates one entry with a lazy loader for every registered scene in order', () => {
    const root = tempProject();
    writeFileSync(join(root, 'src/walk.ts'), 'export default {};\n');
    writeFileSync(
      join(root, 'scenes.json'),
      JSON.stringify({
        default: 'walk',
        scenes: { arrival: 'src/video.ts', walk: 'src/walk.ts' },
      }),
    );
    const page = resolvePreviewPage(root);
    const cacheDir = join(root, 'node_modules/.cache/@video/renderer');
    expect(page).toEqual({ htmlPath: join(cacheDir, 'index.html'), generated: true });
    const entry = readFileSync(join(cacheDir, 'entry.ts'), 'utf8');
    expect(entry).toContain(
      "{ name: 'arrival', load: () => import('../../../../src/video.ts').then((m) => m.default) },",
    );
    expect(entry).toContain(
      "{ name: 'walk', load: () => import('../../../../src/walk.ts').then((m) => m.default) },",
    );
    expect(entry.indexOf("name: 'arrival'")).toBeLessThan(entry.indexOf("name: 'walk'"));
    expect(entry).toContain("{ defaultScene: 'walk' }");
  });

  test('throws when a registered scene entry is missing', () => {
    const root = tempProject();
    writeFileSync(
      join(root, 'scenes.json'),
      JSON.stringify({ scenes: { arrival: 'src/video.ts', walk: 'src/missing.ts' } }),
    );
    expect(() => resolvePreviewPage(root)).toThrow('Missing video entry');
  });
});
