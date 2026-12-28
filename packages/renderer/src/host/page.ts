/** @layout Generate the default browser preview page for a video project */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';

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
    <title>${title} — @video/renderer preview</title>
    <style>
      body {
        margin: 0;
        background: #060913;
        color: #e5e7eb;
        font-family: system-ui, sans-serif;
      }
      main {
        max-width: 1280px;
        margin: 0 auto;
      }
      canvas {
        box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
      }
    </style>
  </head>
  <body>
    <main>
      <canvas id="stage"></canvas>
    </main>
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
  const imports = videoImports
    .map((specifier, index) => `const scene${index} = (await import('${specifier}')).default;`)
    .join('\n');
  const entries = scenes
    .map((scene, index) => `  { name: '${scene.name}', video: scene${index} },`)
    .join('\n');
  return `import { mountPreviewScenes } from '@video/renderer/preview';

${imports}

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
