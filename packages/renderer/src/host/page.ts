/** @layout Generate the default browser preview page for a video project */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';

import { PREVIEW_STYLES } from './preview-styles.ts';
import { loadSceneRegistry, type SceneDefinition } from './scenes.ts';

/** Resolved preview HTML entry for a video project. */
export interface PreviewPage {
  /** Absolute path to the HTML entry served or bundled by the host. */
  htmlPath: string;
  /** True when the page was generated because the video has no index.html. */
  generated: boolean;
}

/** Options for `previewPageHtml()`. */
export interface PreviewPageOptions {
  /** Page title. */
  title: string;
  /** Module entry URL or path to load. */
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
body {
  margin: 0;
  min-height: 100vh;
  background:
    radial-gradient(1100px 520px at 50% -180px, rgba(88, 213, 255, 0.09), transparent 70%),
    linear-gradient(180deg, #080c14 0%, #05070c 100%);
  color: var(--vp-text);
  font-family: var(--vp-font);
  -webkit-font-smoothing: antialiased;
}
.vp-app {
  width: min(1280px, 100% - 2 * clamp(12px, 3vw, 32px));
  margin: 0 auto;
  padding: clamp(14px, 2vw, 22px) 0 40px;
}
.vp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 2px 12px;
}
.vp-title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.vp-mark {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: linear-gradient(135deg, var(--vp-accent), #2f8fb3);
  box-shadow: 0 0 12px rgba(88, 213, 255, 0.45);
}
.vp-kicker {
  font: 600 10px/1 var(--vp-mono);
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--vp-faint);
}
.vp-title h1 {
  margin: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--vp-text);
  white-space: nowrap;
  text-overflow: ellipsis;
}
.vp-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex: none;
  padding: 5px 9px;
  font: 600 10px/1 var(--vp-mono);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--vp-muted);
  background: rgba(13, 18, 29, 0.7);
  border: 1px solid var(--vp-border);
  border-radius: 999px;
  white-space: nowrap;
}
.vp-live {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--vp-accent);
  box-shadow: 0 0 0 3px rgba(88, 213, 255, 0.16);
}
.vp-stage {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--vp-surface);
  border: 1px solid var(--vp-border);
  border-radius: var(--vp-radius-lg);
  box-shadow:
    0 28px 70px -28px rgba(0, 0, 0, 0.85),
    0 1px 0 rgba(255, 255, 255, 0.04) inset;
}
.vp-stage > canvas {
  display: block;
  width: 100%;
  height: auto;
  background: #03050a;
}
.vp-noscript {
  margin: 0;
  padding: 24px;
  color: var(--vp-muted);
  font: 400 13px/1.5 var(--vp-font);
}
@media (max-width: 640px) {
  .vp-kicker {
    display: none;
  }
}
    
`;

/**
 * Render the default preview HTML shell with a canvas and module entry.
 *
 * @param options Page title and module entry path.
 */
export function previewPageHtml(options: PreviewPageOptions): string {
  const title = escapeHtml(options.title);
  const entry = escapeHtml(options.entry);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark" />
    <title>${title} — @video/renderer preview</title>
    <style id="video-renderer-page">${PREVIEW_PAGE_CSS}</style>
    <style id="video-renderer-styles">${PREVIEW_STYLES}</style>
  </head>
  <body>
    <div class="vp-app">
      <header class="vp-header">
        <div class="vp-title">
          <span class="vp-mark" aria-hidden="true"></span>
          <span class="vp-kicker">Preview</span>
          <h1>${title}</h1>
        </div>
        <span class="vp-badge"><span class="vp-live" aria-hidden="true"></span>Live preview</span>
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
  scenes: SceneDefinition[],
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

/**
 * Resolve the preview HTML entry: custom index.html if present, else a generated multi-scene page.
 *
 * @param root Video project directory.
 */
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
