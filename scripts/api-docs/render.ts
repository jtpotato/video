/** @layout Markdown renderer for the generated API reference */

import {
  type ClassDoc,
  type CliFlagDoc,
  type ConstDoc,
  dedent,
  type DocBlock,
  type ExportDoc,
  type FieldDoc,
  formatInline,
  type FunctionDoc,
  type InterfaceDoc,
  normalizeWhitespace,
  type PropertyDoc,
  skipStringOrComment,
  splitTopLevel,
  type TypeDoc,
} from './parse.ts';

export interface FrameGroup {
  title: string;
  methods: string[];
}

export interface TocEntry {
  level: number;
  title: string;
  anchor: string;
}

export interface ParamDoc {
  name: string;
  type: string;
  optional: boolean;
  rest: boolean;
  defaultValue?: string;
  destructured: boolean;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

export class DocBuilder {
  private readonly lines: string[] = [];
  private readonly toc: TocEntry[] = [];
  private readonly anchors = new Map<string, number>();

  heading(level: number, title: string): void {
    const base = slugify(title);
    const count = this.anchors.get(base) ?? 0;
    this.anchors.set(base, count + 1);
    const anchor = count === 0 ? base : `${base}-${count}`;
    this.toc.push({ level, title, anchor });
    this.lines.push(`${'#'.repeat(level)} ${title}`, '');
  }

  paragraph(text: string): void {
    const trimmed = text.trim();
    if (trimmed) {
      this.lines.push(trimmed, '');
    }
  }

  raw(markdown: string): void {
    const trimmed = markdown.trim();
    if (trimmed) {
      this.lines.push(trimmed, '');
    }
  }

  code(lang: string, code: string): void {
    const fence = code.includes('```') ? '````' : '```';
    this.lines.push(`${fence}${lang}`, code.trimEnd(), fence, '');
  }

  table(headers: string[], rows: string[][]): void {
    if (rows.length === 0) {
      return;
    }
    const escape = (cell: string) => cell.replace(/\|/g, '\\|').replace(/\n/g, '<br>');
    const allRows = [headers, ...rows].map((row) => row.map(escape));
    const widths = headers.map((_, column) =>
      Math.max(3, ...allRows.map((row) => row[column]!.length)),
    );
    const formatRow = (row: string[]) =>
      `| ${row.map((cell, column) => cell.padEnd(widths[column]!)).join(' | ')} |`;
    const separator = `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`;
    this.lines.push(formatRow(allRows[0]!), separator, ...allRows.slice(1).map(formatRow), '');
  }

  tocMarkdown(): string {
    const entries = this.toc.filter((entry) => entry.level >= 2 && entry.level <= 4);
    return entries
      .map((entry) => {
        const indent = '  '.repeat(Math.max(0, entry.level - 2));
        return `${indent}- [${entry.title}](#${entry.anchor})`;
      })
      .join('\n');
  }

  content(): string {
    return `${this.lines.join('\n').trimEnd()}\n`;
  }
}

function renderDocBlock(builder: DocBuilder, doc: DocBlock): void {
  if (doc.description) {
    builder.paragraph(doc.description);
  }
  for (const tag of doc.tags) {
    if (tag.tag === 'deprecated') {
      builder.paragraph(`**Deprecated:** ${formatInline(tag.text)}`);
    }
    if (tag.tag === 'see') {
      builder.paragraph(`**See also:** ${formatInline(tag.text)}`);
    }
    if (tag.tag === 'returns' || tag.tag === 'return') {
      builder.paragraph(`**Returns:** ${formatInline(tag.text)}`);
    }
  }
  for (const example of doc.examples) {
    builder.paragraph('**Example**');
    builder.code('ts', example);
  }
}

function fieldRows(fields: FieldDoc[]): string[][] {
  return fields.map((field) => [
    `\`${field.name}${field.optional ? '?' : ''}\``,
    field.type ? `\`${field.type}\`` : '—',
    field.doc.description || '—',
  ]);
}

function renderInterface(builder: DocBuilder, doc: InterfaceDoc): void {
  builder.heading(3, `\`${doc.name}\``);
  renderDocBlock(builder, doc.doc);
  if (doc.extends.length > 0) {
    const names = doc.extends.map((name) => `\`${name}\``).join(', ');
    builder.paragraph(`Extends ${names}.`);
  }
  builder.table(['Field', 'Type', 'Description'], fieldRows(doc.fields));
}

function formatTypeAlias(name: string, type: string, generic = ''): string {
  const parts = splitTopLevel(type, '|');
  if (parts.length > 1 && type.length > 80) {
    const lines = parts.map((part) => `  | ${part}`);
    return `type ${name}${generic} =\n${lines.join('\n')}`;
  }
  return `type ${name}${generic} = ${type}`;
}

function renderType(builder: DocBuilder, doc: TypeDoc): void {
  builder.heading(3, `\`${doc.name}\``);
  renderDocBlock(builder, doc.doc);
  builder.code('ts', formatTypeAlias(doc.name, doc.type, doc.generic));
}

function formatSignature(signature: string): string {
  if (signature.length <= 100) {
    return signature;
  }
  const paren = signature.indexOf('(');
  if (paren === -1) {
    return signature;
  }
  const close = findClosingParen(signature, paren);
  if (close === -1) {
    return signature;
  }
  const prefix = signature.slice(0, paren).trim();
  const params = splitTopLevel(signature.slice(paren + 1, close), ',');
  const rest = signature.slice(close + 1).trim();
  const lines = params.map((param) => `  ${param},`);
  const suffix = rest ? (rest.startsWith(':') ? rest : ` ${rest}`) : '';
  return `${prefix}(\n${lines.join('\n')}\n)${suffix}`;
}

function findClosingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function parseUntypedParam(text: string, rest: boolean): ParamDoc {
  const eq = findTopLevelChar(text, '=');
  const left = eq === -1 ? text : text.slice(0, eq).trim();
  const defaultValue = eq === -1 ? undefined : text.slice(eq + 1).trim();
  return {
    name: left,
    type: '',
    optional: left.endsWith('?'),
    rest,
    defaultValue,
    destructured: left.startsWith('[') || left.startsWith('{'),
  };
}

function parseTypedParam(text: string, colon: number, rest: boolean): ParamDoc {
  const left = text.slice(0, colon).trim();
  const right = text.slice(colon + 1).trim();
  const eq = findTopLevelChar(right, '=');
  const type = normalizeWhitespace(eq === -1 ? right : right.slice(0, eq));
  const defaultValue = eq === -1 ? undefined : right.slice(eq + 1).trim();
  const destructured = left.startsWith('[') || left.startsWith('{');
  return {
    name: destructured ? left : left.replace(/\?$/, ''),
    type,
    optional: left.endsWith('?'),
    rest,
    defaultValue,
    destructured,
  };
}

function parseParam(raw: string): ParamDoc {
  let text = raw.trim();
  let rest = false;
  if (text.startsWith('...')) {
    rest = true;
    text = text.slice(3).trim();
  }
  const colon = findTopLevelChar(text, ':');
  if (colon === -1) {
    return parseUntypedParam(text, rest);
  }
  return parseTypedParam(text, colon, rest);
}

const PARAM_OPEN = new Set(['(', '[', '{', '<']);
const PARAM_CLOSE = new Set([')', ']', '}', '>']);

function isArrowEquals(text: string, index: number, target: string): boolean {
  return target === '=' && text[index + 1] === '>';
}

function findTopLevelChar(text: string, target: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const skipped = skipStringOrComment(text, i);
    if (skipped !== undefined) {
      i = skipped - 1;
      continue;
    }
    const ch = text[i]!;
    if (PARAM_OPEN.has(ch)) {
      depth++;
      continue;
    }
    if (PARAM_CLOSE.has(ch)) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0 && ch === target) {
      if (isArrowEquals(text, i, target)) {
        continue;
      }
      return i;
    }
  }
  return -1;
}

function parseSignatureParams(signature: string): ParamDoc[] {
  const paren = signature.indexOf('(');
  if (paren === -1) {
    return [];
  }
  const close = findClosingParen(signature, paren);
  if (close === -1) {
    return [];
  }
  return splitTopLevel(signature.slice(paren + 1, close), ',').map(parseParam);
}

function paramDescription(doc: DocBlock, param: ParamDoc, index: number): string {
  const direct = doc.params[param.name];
  if (direct) {
    return direct;
  }
  const entries = Object.entries(doc.params);
  if (param.destructured && entries[index]) {
    return entries[index]![1];
  }
  return '—';
}

function renderParams(builder: DocBuilder, doc: DocBlock, signatures: string[]): void {
  if (Object.keys(doc.params).length === 0 || signatures.length === 0) {
    return;
  }
  const params = parseSignatureParams(signatures[0]!);
  const rows = params.map((param, index) => {
    const name = `${param.rest ? '...' : ''}${param.name}${param.optional ? '?' : ''}`;
    const type = param.type ? `\`${param.type}\`` : '—';
    let description = paramDescription(doc, param, index);
    if (param.defaultValue && !description.includes('default')) {
      description = `${description} (default \`${param.defaultValue}\`)`;
    }
    return [`\`${name}\``, type, description];
  });
  builder.table(['Parameter', 'Type', 'Description'], rows);
}

function renderFunction(builder: DocBuilder, doc: FunctionDoc): void {
  builder.heading(3, `\`${doc.name}\``);
  renderDocBlock(builder, doc.doc);
  const signatures = doc.signatures.map(formatSignature);
  const code =
    signatures.length > 1
      ? signatures.map((signature) => `${signature};`).join('\n')
      : signatures[0]!;
  builder.code('ts', code);
  renderParams(builder, doc.doc, doc.signatures);
}

const CONST_VALUE_START = new Set([
  '[',
  '{',
  "'",
  '"',
  '-',
  't',
  'f',
  'n',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
]);

function shouldShowConstValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('=>') || trimmed.length > 2000) {
    return false;
  }
  return CONST_VALUE_START.has(trimmed[0]!);
}

function renderConst(builder: DocBuilder, doc: ConstDoc): void {
  builder.heading(3, `\`${doc.name}\``);
  renderDocBlock(builder, doc.doc);
  const typePart = doc.type ? `: ${doc.type}` : '';
  if (shouldShowConstValue(doc.value)) {
    builder.code('ts', `const ${doc.name}${typePart} = ${dedent(doc.value)}`);
  } else {
    builder.code('ts', `const ${doc.name}${typePart}`);
  }
}

function propertyRows(properties: PropertyDoc[]): string[][] {
  return properties.map((property) => {
    const name = property.readonly ? `readonly ${property.name}` : property.name;
    return [
      `\`${name}\``,
      property.type ? `\`${property.type}\`` : '—',
      property.doc.description || '—',
    ];
  });
}

function renderMethod(
  builder: DocBuilder,
  owner: string,
  method: { name: string; doc: DocBlock; signatures: string[] },
): void {
  builder.heading(4, `\`${owner}.${method.name}\``);
  renderDocBlock(builder, method.doc);
  const signatures = method.signatures.map(formatSignature);
  const code =
    signatures.length > 1
      ? signatures.map((signature) => `${signature};`).join('\n')
      : signatures[0]!;
  builder.code('ts', code);
  renderParams(builder, method.doc, method.signatures);
}

function renderFrameClass(builder: DocBuilder, doc: ClassDoc, groups: FrameGroup[]): void {
  renderDocBlock(builder, doc.doc);
  builder.paragraph('**Properties**');
  builder.table(['Property', 'Type', 'Description'], propertyRows(doc.properties));
  const grouped = new Set<string>();
  for (const group of groups) {
    builder.heading(3, group.title);
    for (const name of group.methods) {
      const method = doc.methods.find((item) => item.name === name);
      if (!method) {
        throw new Error(`Frame method "${name}" is listed in a group but not defined`);
      }
      grouped.add(name);
      renderMethod(builder, doc.name, method);
    }
  }
  for (const method of doc.methods) {
    if (!grouped.has(method.name)) {
      throw new Error(`Frame method "${method.name}" is not assigned to a documentation group`);
    }
  }
}

function renderClass(builder: DocBuilder, doc: ClassDoc): void {
  builder.heading(3, `\`${doc.name}\``);
  renderDocBlock(builder, doc.doc);
  builder.paragraph('**Properties**');
  builder.table(['Property', 'Type', 'Description'], propertyRows(doc.properties));
  for (const method of doc.methods) {
    renderMethod(builder, doc.name, method);
  }
}

export function renderExport(builder: DocBuilder, doc: ExportDoc): void {
  if (doc.kind === 'interface') {
    renderInterface(builder, doc);
    return;
  }
  if (doc.kind === 'type') {
    renderType(builder, doc);
    return;
  }
  if (doc.kind === 'function') {
    renderFunction(builder, doc);
    return;
  }
  if (doc.kind === 'const') {
    renderConst(builder, doc);
    return;
  }
  if (doc.kind === 'class') {
    renderClass(builder, doc);
    return;
  }
  builder.paragraph(`Re-exports ${doc.names.map((name) => `\`${name}\``).join(', ')}.`);
}

export function renderFrameExport(builder: DocBuilder, doc: ClassDoc, groups: FrameGroup[]): void {
  renderFrameClass(builder, doc, groups);
}

export function renderModuleHeader(builder: DocBuilder, doc: DocBlock): void {
  renderDocBlock(builder, doc);
}

export function renderCliFlagsTable(builder: DocBuilder, flags: CliFlagDoc[]): void {
  const rows = flags.map((flag) => [
    `\`${flag.flag}\``,
    flag.value ? `\`${flag.value}\`` : '—',
    flag.description,
  ]);
  builder.table(['Flag', 'Value', 'Description'], rows);
}

export interface EntryPointRow {
  entry: string;
  source: string;
  title: string;
  page: string;
}

export function renderEntryPointsTable(builder: DocBuilder, rows: EntryPointRow[]): void {
  const tableRows = rows.map((row) => [
    `\`${row.entry}\``,
    `\`${row.source}\``,
    `[${row.title}](${row.page}.md)`,
  ]);
  builder.table(['Entry point', 'Source', 'Documented in'], tableRows);
}

function interfaceSignature(doc: InterfaceDoc): string[] {
  const extendsPart = doc.extends.length > 0 ? ` extends ${doc.extends.join(', ')}` : '';
  const fields = doc.fields.map(
    (field) => `  ${field.name}${field.optional ? '?' : ''}: ${field.type};`,
  );
  return [`interface ${doc.name}${extendsPart} {`, ...fields, '}'];
}

function classSignature(doc: ClassDoc): string[] {
  const lines: string[] = [];
  for (const property of doc.properties) {
    const readonly = property.readonly ? 'readonly ' : '';
    lines.push(`  ${readonly}${property.name}: ${property.type};`);
  }
  for (const method of doc.methods) {
    for (const signature of method.signatures) {
      lines.push(`  ${signature};`);
    }
  }
  return [`class ${doc.name} {`, ...lines, '}'];
}

function functionSignature(doc: FunctionDoc): string[] {
  const signatures = doc.signatures.map((signature) => normalizeWhitespace(signature));
  return signatures.length > 1
    ? signatures.map((signature) => `${signature};`)
    : signatures.slice(0, 1);
}

/** One-line TypeScript signatures for the cheat sheet, with no prose or field docs. */
export function signatureLines(doc: ExportDoc): string[] {
  if (doc.kind === 'interface') {
    return interfaceSignature(doc);
  }
  if (doc.kind === 'type') {
    return [`type ${doc.name}${doc.generic ?? ''} = ${normalizeWhitespace(doc.type)};`];
  }
  if (doc.kind === 'function') {
    return functionSignature(doc);
  }
  if (doc.kind === 'const') {
    return [`declare const ${doc.name}${doc.type ? `: ${normalizeWhitespace(doc.type)}` : ''};`];
  }
  if (doc.kind === 'class') {
    return classSignature(doc);
  }
  return [];
}
