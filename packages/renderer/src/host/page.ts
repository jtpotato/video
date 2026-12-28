/** @layout Generate the default browser preview page for a video project */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';

export interface PreviewPage {
  /** Absolute path to the HTML entry served or bundled by the host. */
  htmlPath: string;
  /** True when the page was generated because the video has no index.html. */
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

/** Render the default preview HTML shell with a canvas and module entry. */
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

function previewEntrySource(videoImport: string): string {
  return `import { mountPreview } from '@video/renderer/preview';

import video from '${videoImport}';

const canvas = document.getElementById('stage') as HTMLCanvasElement;

mountPreview(canvas, video);
`;
}

const DEFAULT_ENTRY = 'src/video.ts';

export interface ResolvePreviewPageOptions {
  /** Video entry relative to the project root (default 'src/video.ts'). */
  entry?: string;
}

function entrySlug(entry: string): string {
  return entry
    .replace(/\.ts$/, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function generatedNames(entry: string): { entryFile: string; htmlFile: string } {
  if (entry === DEFAULT_ENTRY) {
    return { entryFile: 'entry.ts', htmlFile: 'index.html' };
  }
  const slug = entrySlug(entry);
  return {
    entryFile: `scenes/${slug}/entry.ts`,
    htmlFile: `scenes/${slug}/index.html`,
  };
}

function writeGeneratedEntry(root: string, cacheDir: string, entry: string): string {
  const videoPath = resolve(root, entry);
  if (!existsSync(videoPath)) {
    throw new Error(`Missing video entry: ${videoPath}`);
  }
  const { entryFile } = generatedNames(entry);
  const entryPath = resolve(cacheDir, entryFile);
  mkdirSync(dirname(entryPath), { recursive: true });
  writeIfChanged(entryPath, previewEntrySource(moduleSpecifier(dirname(entryPath), videoPath)));
  return `./${basename(entryFile)}`;
}

/** Resolve the preview HTML entry: custom index.html if present, else a generated page. */
export function resolvePreviewPage(
  root: string,
  options: ResolvePreviewPageOptions = {},
): PreviewPage {
  const custom = resolve(root, 'index.html');
  if (existsSync(custom)) {
    return { htmlPath: custom, generated: false };
  }
  const entry = options.entry ?? DEFAULT_ENTRY;
  const cacheDir = resolve(root, CACHE_DIR);
  mkdirSync(cacheDir, { recursive: true });
  const useMain = entry === DEFAULT_ENTRY && existsSync(resolve(root, 'src/main.ts'));
  const script = useMain ? '/src/main.ts' : writeGeneratedEntry(root, cacheDir, entry);
  const { htmlFile } = generatedNames(entry);
  const htmlPath = resolve(cacheDir, htmlFile);
  mkdirSync(dirname(htmlPath), { recursive: true });
  writeIfChanged(htmlPath, previewPageHtml({ title: basename(root), entry: script }));
  return { htmlPath, generated: true };
}
