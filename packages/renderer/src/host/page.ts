/** @layout Generate the default browser preview page for a video project */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';

import { PREVIEW_STYLES } from './preview-styles.ts';
import { loadSceneRegistry, type SceneEntry } from './scenes.ts';

export interface PreviewPage {
  htmlPath: string;
  generated: boolean;
}

export interface PreviewPageOptions {
  title: string;
  entry: string;
}

const CACHE_DIR = 'node_modules/.cache/@video/renderer';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const PREVIEW_PAGE_CSS = `
html {
  color-scheme: dark;
}
html,
body {
  height: 100%;
  overflow: hidden;
}
body {
  margin: 0;
  background: var(--vp-bg);
  color: var(--vp-text);
  font-family: var(--vp-font);
  -webkit-font-smoothing: antialiased;
}
.vp-app {
  display: flex;
  flex-direction: column;
  width: min(1280px, 100% - 2 * clamp(12px, 3vw, 32px));
  height: 100dvh;
  margin: 0 auto;
  padding: clamp(8px, 1.4vw, 14px) 0;
  box-sizing: border-box;
  overflow: hidden;
}
.vp-header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 12px;
  padding: 0 2px 8px;
}
.vp-header h1 {
  margin: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--vp-muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}
.vp-stage {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: var(--vp-surface);
  border: 1px solid var(--vp-border);
  border-radius: var(--vp-radius-lg);
}
.vp-stage > canvas {
  display: block;
  flex: 1 1 0;
  width: 100%;
  min-height: 0;
  object-fit: contain;
  background: #03050a;
}
.vp-stage > .vp-mount {
  flex: 0 0 auto;
  min-height: 0;
  overflow: hidden;
}
.vp-noscript {
  margin: 0;
  padding: 24px;
  color: var(--vp-muted);
  font: 400 13px/1.5 var(--vp-font);
}
`;

export function previewPageHtml(options: PreviewPageOptions): string {
  const title = escapeHtml(options.title);
  const entry = escapeHtml(options.entry);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark" />
    <title>${title}</title>
    <style id="video-renderer-page">${PREVIEW_PAGE_CSS}</style>
    <style id="video-renderer-styles">${PREVIEW_STYLES}</style>
  </head>
  <body>
    <div class="vp-app">
      <header class="vp-header">
        <h1>${title}</h1>
      </header>
      <main class="vp-stage">
        <canvas id="stage"></canvas>
      </main>
      <noscript><p class="vp-noscript">This preview needs JavaScript enabled.</p></noscript>
    </div>
    <script type="module" src="${entry}"></script>
  </body>
</html>
`;
}

function writeIfChanged(path: string, content: string): void {
  if (existsSync(path) && readFileSync(path, 'utf8') === content) {
    return;
  }
  writeFileSync(path, content);
}

function moduleSpecifier(fromDir: string, target: string): string {
  const rel = relative(fromDir, target).split(sep).join('/');
  return rel.startsWith('.') ? rel : `./${rel}`;
}

function previewEntrySource(
  scenes: SceneEntry[],
  videoImports: string[],
  defaultScene: string,
): string {
  const entries = scenes
    .map(
      (scene, index) =>
        `  { name: '${scene.name}', load: () => import('${videoImports[index]}').then((m) => m.default) },`,
    )
    .join('\n');
  return `import { mountPreviewScenes } from '@video/renderer/preview';

const canvas = document.getElementById('stage') as HTMLCanvasElement;

mountPreviewScenes(
  canvas,
  [
${entries}
  ],
  { defaultScene: '${defaultScene}' },
);
`;
}

function writeGeneratedEntry(root: string, cacheDir: string): string {
  const registry = loadSceneRegistry(root);
  const entryPath = resolve(cacheDir, 'entry.ts');
  mkdirSync(dirname(entryPath), { recursive: true });
  const imports = registry.scenes.map((scene) =>
    moduleSpecifier(dirname(entryPath), resolve(root, scene.entry)),
  );
  writeIfChanged(entryPath, previewEntrySource(registry.scenes, imports, registry.defaultScene));
  return './entry.ts';
}

export function resolvePreviewPage(root: string): PreviewPage {
  const custom = resolve(root, 'index.html');
  if (existsSync(custom)) {
    return { htmlPath: custom, generated: false };
  }
  const cacheDir = resolve(root, CACHE_DIR);
  mkdirSync(cacheDir, { recursive: true });
  const useMain = existsSync(resolve(root, 'src/main.ts'));
  const script = useMain ? '/src/main.ts' : writeGeneratedEntry(root, cacheDir);
  const htmlPath = resolve(cacheDir, 'index.html');
  writeIfChanged(htmlPath, previewPageHtml({ title: basename(root), entry: script }));
  return { htmlPath, generated: true };
}
