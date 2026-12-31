/** @layout Generates the repository layout doc from optional @layout header comments */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = 'docs/repository-layout.md';

/** Directories collapsed to a single line in the tree. Keys are repo-relative paths. */
const COLLAPSED: Record<string, string> = {
  tests: 'bun test suite (mock-context unit checks)',
  'videos/genshin-visions': 'LEGACY, FROZEN Motion Canvas project — do not extend',
  'videos/genshin-visions-port': 'Motion Canvas genshin-visions ported to @video/renderer (gauge)',
};

/** Notes for files that cannot carry header comments (JSON, lockfiles, version pins). */
const NOTES: Record<string, string> = {
  '.bun-version': 'Pinned Bun version for CI and local setup',
  'bun.lock': 'Locked dependency versions',
  'package.json': 'Workspaces, scripts, and devDependencies',
  'packages/renderer/package.json': 'Exports, bin, build scripts, and dependencies',
  'packages/renderer/tsconfig.build.json': 'Emits dist ESM + .d.ts for Node/bundlers',
  'tsconfig.base.json': 'Shared strict TS options (including the "bun" condition)',
  'tsconfig.json': 'Single root typecheck across active packages, videos, demos, and tests',
  'tsconfig.renderer.json': 'GitHub-tier typecheck (excludes videos)',
  'videos.json': 'Active video projects included in root scripts and ci:local',
  demos: 'Single @video/demos project: marketing demo scenes in demos/scenes.json',
  'demos/scenes.json': 'Scene registry for the nine demos served by one preview server',
  'videos/south-korea/scenes.json':
    'Scene registry: named video entries and the default preview scene',
  'videos/map-starter/package.json': 'Reference video scripts and dependencies',
  'docs/repository-layout.md':
    'Generated file tree with descriptions from @layout comments (do not edit by hand)',
  'docs/index.md': 'Generated docs home linking every reference page (do not edit by hand)',
  'docs/examples': 'Generated example pages from examples/ (do not edit by hand)',
  'docs/reference': 'Generated reference: commands, CLI, API, and OSM layers (do not edit by hand)',
};

interface Entry {
  name: string;
  path: string;
  note: string;
  dirs: Map<string, Entry>;
  files: Map<string, Entry>;
}

interface Line {
  row: string;
  note: string;
}

interface Rendered {
  lines: Line[];
}

function entry(name: string, path: string, note = ''): Entry {
  return { name, path, note, dirs: new Map(), files: new Map() };
}

function childrenOf(node: Entry): Entry[] {
  return [...node.dirs.values(), ...node.files.values()];
}

/** Extract `@layout <text>` from a comment in the first few lines of a file. */
export function noteFromHeader(content: string): string {
  const lines = content.slice(0, 1024).split('\n').slice(0, 5);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!/^(\/\*|\/\/|#|<!--|\*)/.test(trimmed)) {
      continue;
    }
    const match = /@layout\s+(.+)/.exec(trimmed);
    if (match) {
      return match[1]!.replace(/\*\/|-->\s*$/, '').trim();
    }
  }
  return '';
}

function noteFor(path: string): string {
  const note = NOTES[path];
  if (note) {
    return note;
  }
  try {
    return noteFromHeader(readFileSync(resolve(ROOT, path), 'utf8'));
  } catch {
    return '';
  }
}

function isCollapsed(path: string): boolean {
  return Object.keys(COLLAPSED).some((dir) => path === dir || path.startsWith(`${dir}/`));
}

function listPaths(): string[] {
  const raw = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const files = raw
    .trim()
    .split('\n')
    .filter((path) => path.length > 0 && !isCollapsed(path));
  return [...files, ...Object.keys(COLLAPSED)].sort();
}

function buildTree(paths: string[]): Entry {
  const root = entry('', '');
  for (const path of paths) {
    const parts = path.split('/');
    let node = root;
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i]!;
      const full = parts.slice(0, i + 1).join('/');
      const collapsed = COLLAPSED[full];
      const isLast = collapsed !== undefined || i === parts.length - 1;
      const siblings = isLast ? node.files : node.dirs;
      let next = siblings.get(name);
      if (!next) {
        next = entry(name, full, collapsed ?? noteFor(full));
        siblings.set(name, next);
      }
      node = next;
    }
  }
  return root;
}

function renderNode(node: Entry, prefix: string, rendered: Rendered): void {
  const entries = childrenOf(node);
  entries.forEach((item, index) => {
    const last = index === entries.length - 1;
    const isDir = childrenOf(item).length > 0 || item.path in COLLAPSED;
    const row = `${prefix}${last ? '└── ' : '├── '}${item.name}${isDir ? '/' : ''}`;
    rendered.lines.push({ row, note: item.note });
    if (childrenOf(item).length > 0) {
      renderNode(item, `${prefix}${last ? '    ' : '│   '}`, rendered);
    }
  });
}

/** Render the current repository layout as Markdown. */
export function generateLayout(): string {
  const tree = buildTree(listPaths());
  const rendered: Rendered = { lines: [] };
  renderNode(tree, '', rendered);
  const width = Math.min(56, Math.max(...rendered.lines.map((line) => line.row.length)) + 2);
  const body = rendered.lines.map(({ row, note }) => {
    if (!note) {
      return row;
    }
    return `${row.padEnd(width)}${row.length < width ? '' : ' '}# ${note}`;
  });
  return [
    '# Repository layout',
    '',
    '<!-- Generated by `bun run docs` — do not edit by hand. -->',
    '',
    '```text',
    'video/',
    ...body,
    '```',
    '',
    '## Keeping this in sync',
    '',
    'The tree comes from `git ls-files`. Descriptions are optional: add a `@layout <text>`',
    'comment in the first few lines of important files (renderer modules, video specs, key',
    'scripts and docs) to annotate them; tests, configs, data files, and small helpers can',
    'stay unannotated. JSON and collapsed directories get notes from the `NOTES`/`COLLAPSED`',
    'maps in `scripts/generate-layout.ts`. After adding or renaming files, run:',
    '',
    '```bash',
    'bun run docs',
    '```',
    '',
    '`bun run lint:docs` (part of `bun run lint`) fails when the generated file is stale.',
    '',
  ].join('\n');
}

function main(): void {
  const expected = generateLayout();
  const outPath = resolve(ROOT, OUT);
  if (process.argv.includes('--check')) {
    const actual = readFileSync(outPath, 'utf8');
    if (actual !== expected) {
      console.error(`${OUT} is out of date. Run "bun run docs" to regenerate it.`);
      process.exit(1);
    }
    console.log(`${OUT}: up to date`);
    return;
  }
  writeFileSync(outPath, expected);
  console.log(`Wrote ${OUT}`);
}

if (import.meta.main) {
  main();
}
