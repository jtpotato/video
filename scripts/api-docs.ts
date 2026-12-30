/** @layout Extracts the public API surface from package export maps and source declarations */

import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

export interface ApiSymbol {
  name: string;
  kind: string;
  signature: string;
  members?: string[];
  file: string;
  line: number;
}

export interface ApiModule {
  file: string;
  symbols: ApiSymbol[];
}

export interface ApiEntry {
  packageName: string;
  key: string;
  source: string;
  modules: ApiModule[];
}

const DECL_RE =
  /^export\s+(?:async\s+)?(function|abstract class|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/gm;
const STAR_RE = /^export\s+\*\s+from\s+['"]([^'"]+)['"]/gm;
const NAMED_RE = /^export\s+(?:type\s+)?\{([^}]*)\}\s*(?:from\s+['"]([^'"]+)['"])?/gm;

function lineAt(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

function parenEnd(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '(') {
      depth++;
    } else if (text[i] === ')') {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function functionSignature(text: string, start: number, nameEnd: number): string {
  const open = text.indexOf('(', nameEnd);
  if (open < 0) {
    return '';
  }
  const close = parenEnd(text, open);
  if (close < 0) {
    return '';
  }
  let end = close + 1;
  while (end < text.length && text[end] !== '{' && text[end] !== ';') {
    end++;
  }
  return text
    .slice(start, end)
    .replace(/\s+/g, ' ')
    .replace(/\s*:\s*/g, ': ')
    .replace(/,\s*\)/g, ')')
    .replace(/^export\s+/, '')
    .trim();
}

function kindOf(raw: string): string {
  return raw === 'abstract class' ? 'class' : raw;
}

function memberSignature(text: string, start: number, name: string): string {
  const open = text.indexOf('(', start);
  if (open < 0) {
    return `${name}()`;
  }
  const close = parenEnd(text, open);
  if (close < 0) {
    return `${name}()`;
  }
  let end = close + 1;
  while (end < text.length && text[end] !== '{' && text[end] !== ';') {
    end++;
  }
  return text
    .slice(start, end)
    .replace(/\s+/g, ' ')
    .replace(/\s*:\s*/g, ': ')
    .replace(/,\s*\)/g, ')')
    .trim();
}

function classMembers(text: string, declarationStart: number): string[] {
  const bodyStart = text.indexOf('\n', declarationStart);
  const bodyEnd = text.indexOf('\n}\n', bodyStart);
  const body = text.slice(bodyStart, bodyEnd < 0 ? text.length : bodyEnd);
  const memberRe = /^ {2}(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/gm;
  const seen = new Set<string>();
  const members: string[] = [];
  for (const match of body.matchAll(memberRe)) {
    const name = match[1]!;
    if (name === 'constructor' || seen.has(name)) {
      continue;
    }
    seen.add(name);
    const start = bodyStart + match.index! + 2;
    members.push(memberSignature(text, start, name));
  }
  return members;
}

function declarationsIn(text: string, file: string): ApiSymbol[] {
  const symbols: ApiSymbol[] = [];
  for (const match of text.matchAll(DECL_RE)) {
    const kind = kindOf(match[1]!);
    const name = match[2]!;
    const line = lineAt(text, match.index!);
    const base = text.slice(match.index!, match.index! + match[0].length);
    const signature =
      kind === 'function'
        ? functionSignature(text, match.index!, match.index! + base.length)
        : base;
    const symbol: ApiSymbol = { name, kind, signature, file, line };
    if (kind === 'class') {
      symbol.members = classMembers(text, match.index!);
    }
    symbols.push(symbol);
  }
  return symbols;
}

function exportedNames(raw: string): string[] {
  return raw
    .split(',')
    .map((entry) => entry.trim().replace(/^type\s+/, ''))
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const alias = /\s+as\s+([A-Za-z_$][\w$]*)$/.exec(entry);
      return alias ? alias[1]! : entry;
    });
}

function nameOnly(name: string, file: string, line: number): ApiSymbol {
  return { name, kind: 'export', signature: name, file, line };
}

function relativeTarget(fromFile: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) {
    return undefined;
  }
  return resolve(dirname(fromFile), specifier);
}

interface WalkState {
  seen: Set<string>;
  modules: ApiModule[];
}

function appendLocalExports(text: string, file: string, symbols: ApiSymbol[]): void {
  for (const match of text.matchAll(NAMED_RE)) {
    if (match[2] !== undefined) {
      continue;
    }
    for (const name of exportedNames(match[1]!)) {
      symbols.push(nameOnly(name, file, lineAt(text, match.index!)));
    }
  }
}

function reexportTargets(text: string, file: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(STAR_RE)) {
    const target = relativeTarget(file, match[1]!);
    if (target) {
      targets.push(target);
    }
  }
  for (const match of text.matchAll(NAMED_RE)) {
    const target = match[2] === undefined ? undefined : relativeTarget(file, match[2]);
    if (target) {
      targets.push(target);
    }
  }
  return targets;
}

function collectModule(file: string, state: WalkState): void {
  if (state.seen.has(file)) {
    return;
  }
  state.seen.add(file);
  const text = readFileSync(file, 'utf8');
  const symbols = declarationsIn(text, file);
  appendLocalExports(text, file, symbols);
  state.modules.push({ file, symbols });
  for (const target of reexportTargets(text, file)) {
    collectModule(target, state);
  }
}

function sourceEntries(packageDir: string): Array<{ key: string; source: string }> {
  const pkgPath = resolve(ROOT, packageDir, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    exports?: Record<string, string | { bun?: string }>;
  };
  const entries: Array<{ key: string; source: string }> = [];
  for (const [key, value] of Object.entries(pkg.exports ?? {})) {
    if (typeof value === 'object' && typeof value.bun === 'string') {
      entries.push({ key, source: resolve(ROOT, packageDir, value.bun) });
    }
  }
  return entries;
}

export function collectApi(): ApiEntry[] {
  const entries: ApiEntry[] = [];
  for (const packageDir of ['packages/renderer', 'packages/data']) {
    const packageName = packageDir.split('/')[1]!;
    for (const entry of sourceEntries(packageDir)) {
      const state: WalkState = { seen: new Set(), modules: [] };
      collectModule(entry.source, state);
      const modules = state.modules
        .map((module) => ({ ...module, symbols: module.symbols }))
        .filter((module) => module.symbols.length > 0)
        .sort((a, b) => a.file.localeCompare(b.file));
      entries.push({
        packageName,
        key: entry.key,
        source: entry.source,
        modules,
      });
    }
  }
  return entries;
}

function renderSymbol(symbol: ApiSymbol): string[] {
  const link = `[src](../../${relative(ROOT, symbol.file)}#L${symbol.line})`;
  const label = symbol.kind === 'function' ? symbol.signature : `${symbol.kind} ${symbol.name}`;
  const lines = [`- \`${label}\` — ${link}`];
  for (const member of symbol.members ?? []) {
    lines.push(`  - \`${member}\``);
  }
  return lines;
}

export function renderApiDoc(entries: ApiEntry[]): string {
  const lines = [
    '# API reference',
    '',
    '<!-- Generated by scripts/docs.ts — do not edit by hand. -->',
    '',
    'Every symbol exported by each package entry point, extracted from the package export',
    'maps and their source declarations. Signatures shown for functions; types and classes',
    'link to their declarations. Usage examples live in [the examples index](../examples/index.md).',
    '',
  ];
  for (const entry of entries) {
    const key = entry.key === '.' ? '' : entry.key.slice(2);
    const title =
      key.length > 0 ? `@video/${entry.packageName}/${key}` : `@video/${entry.packageName}`;
    lines.push(`## \`${title}\``, '', `Entry: \`${relative(ROOT, entry.source)}\``, '');
    for (const module of entry.modules) {
      lines.push(`### \`${relative(ROOT, module.file)}\``, '');
      const symbols = [...module.symbols].sort((a, b) => a.name.localeCompare(b.name));
      for (const symbol of symbols) {
        lines.push(...renderSymbol(symbol));
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}
