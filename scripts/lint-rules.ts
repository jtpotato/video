/** @layout Cheap lint checks for project rules that were previously prose-only */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function projectDirs(): string[] {
  const videos = join(ROOT, 'videos');
  if (!existsSync(videos)) {
    return [];
  }
  return readdirSync(videos)
    .filter((name) => existsSync(join(videos, name, 'package.json')))
    .sort()
    .map((name) => `videos/${name}`);
}

const PROJECT_DIRS = projectDirs();

const SCAN_DIRS = [
  'packages/renderer/src',
  'packages/data/src',
  'scripts',
  'demos',
  ...PROJECT_DIRS,
  'examples',
  'tests',
];

const LAYOUT_DIRS = [
  'packages/renderer/src',
  'packages/data/src',
  'scripts',
  'demos',
  ...PROJECT_DIRS,
  'examples',
];

const SKIP_DIRS = new Set(['node_modules', 'dist', 'output', '.cache', '.bun-cache']);

const RENDER_DIRS = [
  'packages/renderer/src/core',
  'packages/renderer/src/draw',
  'packages/renderer/src/layers',
  'packages/renderer/src/map',
  'packages/renderer/src/design',
  'packages/renderer/src/presets',
  'demos',
  ...PROJECT_DIRS,
  'examples',
];

interface Issue {
  file: string;
  message: string;
}

function isSkipped(rel: string): boolean {
  if (rel.endsWith('.generated.ts')) {
    return true;
  }
  return rel.split('/').some((part) => SKIP_DIRS.has(part));
}

function walkTs(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(ROOT, full);
    if (isSkipped(rel)) {
      continue;
    }
    if (statSync(full).isDirectory()) {
      walkTs(full, out);
      continue;
    }
    if (name.endsWith('.ts')) {
      out.push(rel);
    }
  }
}

function sourceFiles(dirs: readonly string[]): string[] {
  const files: string[] = [];
  for (const dir of dirs) {
    walkTs(join(ROOT, dir), files);
  }
  return files;
}

function inDir(file: string, dir: string): boolean {
  return file === dir || file.startsWith(`${dir}/`);
}

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf8');
}

function layoutIssues(files: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  for (const file of files) {
    const head = read(file).split('\n').slice(0, 5).join('\n');
    if (!/@layout\s+\S/.test(head)) {
      issues.push({ file, message: 'missing @layout header comment' });
    }
  }
  return issues;
}

function lineIssues(file: string, pattern: RegExp, message: string): Issue[] {
  const issues: Issue[] = [];
  const lines = read(file).split('\n');
  lines.forEach((line, index) => {
    if (pattern.test(line)) {
      issues.push({ file: `${file}:${index + 1}`, message });
    }
  });
  return issues;
}

function docstringIssues(files: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  for (const file of files) {
    const source = read(file);
    const pattern = /\/\*\*[\s\S]*?\*\//g;
    let match = pattern.exec(source);
    while (match) {
      const content = match[0]
        .slice(3, -2)
        .split('\n')
        .map((line) => line.replace(/^\s*\*\s?/, '').trim())
        .filter(Boolean)
        .join(' ');
      if (!/^@layout\s+\S/.test(content)) {
        const line = source.slice(0, match.index).split('\n').length;
        issues.push({
          file: `${file}:${line}`,
          message: 'JSDoc/docstring block is banned; keep only the @layout header',
        });
      }
      match = pattern.exec(source);
    }
  }
  return issues;
}

function browserSafetyIssues(files: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  for (const file of files) {
    if (!file.startsWith('packages/renderer/src/') || inDir(file, 'packages/renderer/src/host')) {
      continue;
    }
    issues.push(...lineIssues(file, /from ['"]node:/, 'Node builtin import outside src/host/'));
    issues.push(
      ...lineIssues(file, /from ['"]@video\/data/, 'renderer must not import @video/data'),
    );
  }
  return issues;
}

function determinismIssues(files: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  for (const file of files) {
    if (!RENDER_DIRS.some((dir) => inDir(file, dir))) {
      continue;
    }
    issues.push(...lineIssues(file, /Math\.random\(/, 'Math.random() at render time'));
  }
  return issues;
}

const FORBIDDEN: readonly { pattern: RegExp; message: string }[] = [
  { pattern: /\.roundRect\(/, message: 'use draw/shapes.ts helpers instead of ctx.roundRect' },
  { pattern: /eslint-disable/, message: 'refactor instead of eslint-disable' },
  { pattern: /@ts-(?:ignore|expect-error)/, message: 'fix the type instead of suppressing it' },
  {
    pattern: /@deprecated\b/,
    message: 'remove dead compatibility shims instead of deprecating them',
  },
];

function forbiddenIssues(files: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  for (const file of files) {
    if (file === 'scripts/lint-rules.ts') {
      continue;
    }
    for (const rule of FORBIDDEN) {
      issues.push(...lineIssues(file, rule.pattern, rule.message));
    }
  }
  return issues;
}

const SCENE_SOURCE_PATTERN = /^(?:videos|demos)\/[^/]+\/src\//;
const SCENE_TS_PATTERN = /^(?:videos|demos)\/[^/]+\/src\/.*\.ts$/;
const VIDEO_TS_PATTERN = /^videos\/[^/]+\/src\/.*\.ts$/;
const DESIGN_MODULE_PATTERN = /\/design\.ts$/;

const TOKEN_RULES: readonly { pattern: RegExp; message: string }[] = [
  {
    pattern: /#[0-9a-fA-F]{3,8}\b/,
    message: 'hex colour literal in scene source; use design.colour.role.* tokens',
  },
  {
    pattern: /\b(?:fontSize|fontWeight)\s*:\s*\d/,
    message: 'numeric fontSize/fontWeight in scene source; use design.type.role.* / text-* tokens',
  },
  {
    pattern: /\bradius\s*:\s*\d/,
    message: 'numeric radius in scene source; use design.radius.* tokens',
  },
  {
    pattern: /\bpadding[XY]\s*:\s*\d/,
    message: 'numeric paddingX/paddingY in scene source; use design.space.* tokens',
  },
  {
    pattern: /\bwidth\s*:\s*(?:[0-9]{1,2}(?:\.[0-9]+)?|0?\.[0-9]+)\b/,
    message: 'numeric width in scene source; use design.components.track.width / path tokens',
  },
  {
    pattern: /\bstroke\s*:\s*\d/,
    message: 'numeric stroke in scene source; use design.colour.role.* / design.components tokens',
  },
  {
    pattern: /\bshadowBlur\s*:\s*\d/,
    message: 'numeric shadowBlur in scene source; use design.components.*.plate shadow tokens',
  },
  {
    pattern: /\bunderlay\s*:\s*\d/,
    message: 'numeric underlay in scene source; use design.components.path.underlay',
  },
];

const LEGACY_TOKEN_ALLOWLIST = new Set(['videos/map-starter/src/video.ts']);

function lineIssuesFromSource(
  file: string,
  source: string,
  pattern: RegExp,
  message: string,
): Issue[] {
  const issues: Issue[] = [];
  source.split('\n').forEach((line, index) => {
    if (pattern.test(line)) {
      issues.push({ file: `${file}:${index + 1}`, message });
    }
  });
  return issues;
}

export function tokenViolations(file: string, source: string): Issue[] {
  if (!VIDEO_TS_PATTERN.test(file) || DESIGN_MODULE_PATTERN.test(file)) {
    return [];
  }
  if (LEGACY_TOKEN_ALLOWLIST.has(file)) {
    return [];
  }
  const issues: Issue[] = [];
  for (const rule of TOKEN_RULES) {
    issues.push(...lineIssuesFromSource(file, source, rule.pattern, rule.message));
  }
  return issues;
}

function tokenIssues(files: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  for (const file of files) {
    if (!VIDEO_TS_PATTERN.test(file) || DESIGN_MODULE_PATTERN.test(file)) {
      continue;
    }
    if (LEGACY_TOKEN_ALLOWLIST.has(file)) {
      continue;
    }
    issues.push(...tokenViolations(file, read(file)));
  }
  return issues;
}

const DESIGN_ALLOWLIST = new Set([
  'videos/map-starter/src/video.ts',
  'demos/hello/src/video.ts',
  'demos/map-styles/src/video.ts',
  'demos/world-cities/src/video.ts',
  'demos/quake-film/src/video.ts',
  'demos/quake-pulse/src/video.ts',
  'demos/earth-at-night/src/video.ts',
  'demos/seoul-busan/src/video.ts',
  'demos/code-to-video/src/video.ts',
  'demos/code-to-video/src/source.ts',
  'demos/city-sun/src/video.ts',
]);

function videoCallBlocks(source: string): string[] {
  const blocks: string[] = [];
  let index = source.indexOf('video({');
  while (index >= 0) {
    let depth = 0;
    let end = index + 'video('.length;
    for (let i = index + 'video('.length; i < source.length; i++) {
      const char = source[i];
      if (char === '{' || char === '(') {
        depth++;
      } else if (char === '}' || char === ')') {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    blocks.push(source.slice(index, end));
    index = source.indexOf('video({', end);
  }
  return blocks;
}

function designIssues(files: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  for (const file of files) {
    if (!SCENE_TS_PATTERN.test(file) || DESIGN_ALLOWLIST.has(file)) {
      continue;
    }
    const source = read(file);
    if (!source.includes('defineScene(') && !source.includes('export default video(')) {
      continue;
    }
    for (const block of videoCallBlocks(source)) {
      if (!/\bdesign\b/.test(block)) {
        const line = source.slice(0, source.indexOf(block)).split('\n').length;
        issues.push({
          file: `${file}:${line}`,
          message: 'scene video() must pass design; use film({ design }) or design: <system>',
        });
      }
    }
  }
  return issues;
}

const RAW_DRAW_RULES: readonly { pattern: RegExp; message: string }[] = [
  {
    pattern: /\bframe\.text\(/,
    message: 'draw text through frame.components or componentsFor(design)',
  },
  {
    pattern: /\bframe\.plate\(/,
    message: 'draw plates through frame.components or componentsFor(design)',
  },
  {
    pattern: /\bframe\.roundedRect\(/,
    message: 'draw rounded rects through frame.components or componentsFor(design)',
  },
  {
    pattern: /\.fillText\(/,
    message: 'draw text through frame.components or componentsFor(design)',
  },
  {
    pattern: /\.roundRect\(/,
    message: 'draw rounded rects through frame.components or componentsFor(design)',
  },
];

function sceneComponentIssues(files: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  for (const file of files) {
    if (!SCENE_SOURCE_PATTERN.test(file)) {
      continue;
    }
    for (const rule of RAW_DRAW_RULES) {
      issues.push(...lineIssues(file, rule.pattern, rule.message));
    }
  }
  return issues;
}

const CONCENTRIC_DIR_PATTERN =
  /^(?:packages\/renderer\/src\/components\/|videos\/[^/]+\/src\/design\.ts$)/;
const OUTER_OBJECT_PATTERN =
  /^\s*(?:export\s+)?(?:const\s+\w*PLATE\w*\s*(?::\s*[^=]+)?=\s*\{|(?:plate|card|box)\s*:\s*\{)/;
const RADIUS_LINE_PATTERN = /^\s*radius\s*:\s*(.*)$/;

function nextObjectDepth(line: string, depth: number): number {
  if (depth === 0) {
    return OUTER_OBJECT_PATTERN.test(line) ? 1 : 0;
  }
  const opens = (line.match(/\{/g) ?? []).length;
  const closes = (line.match(/\}/g) ?? []).length;
  return Math.max(0, depth + opens - closes);
}

function radiusIssue(file: string, line: string, index: number): Issue | undefined {
  const radius = RADIUS_LINE_PATTERN.exec(line);
  if (radius === null || radius[1]!.startsWith('concentricRadius(')) {
    return undefined;
  }
  return {
    file: `${file}:${index + 1}`,
    message: 'outer plate/card radius must be concentricRadius(inner, padding)',
  };
}

function concentricRadiusIssues(files: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  for (const file of files) {
    if (!CONCENTRIC_DIR_PATTERN.test(file)) {
      continue;
    }
    let depth = 0;
    read(file)
      .split('\n')
      .forEach((line, index) => {
        if (depth > 0) {
          const issue = radiusIssue(file, line, index);
          if (issue !== undefined) {
            issues.push(issue);
          }
        }
        depth = nextObjectDepth(line, depth);
      });
  }
  return issues;
}

function trackedIssues(): Issue[] {
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
  const issues: Issue[] = [];
  for (const file of tracked) {
    if (/(^|\/)assets\//.test(file) || /\/src\/data\/[^/]+\.(json|png|jpe?g|webp)$/.test(file)) {
      issues.push({ file, message: 'committed asset or regenerable data cache' });
    }
  }
  return issues;
}

function report(issues: readonly Issue[]): number {
  for (const issue of issues) {
    console.error(`${issue.file}: ${issue.message}`);
  }
  return issues.length;
}

function main(): number {
  const files = sourceFiles(SCAN_DIRS);
  const issues = [
    ...layoutIssues(sourceFiles(LAYOUT_DIRS)),
    ...docstringIssues(files),
    ...browserSafetyIssues(files),
    ...determinismIssues(files),
    ...forbiddenIssues(files),
    ...sceneComponentIssues(files),
    ...tokenIssues(files),
    ...designIssues(files),
    ...concentricRadiusIssues(files),
    ...trackedIssues(),
  ];
  const count = report(issues);
  if (count > 0) {
    console.error(`lint:rules: ${count} issue(s) in ${files.length} files`);
    return 1;
  }
  console.log(`lint:rules: ${files.length} files, 0 issues`);
  return 0;
}

if (import.meta.main) {
  process.exit(main());
}
