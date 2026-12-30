/** @layout Lightweight TypeScript declaration and JSDoc scanner for API docs */

export interface DocTag {
  tag: string;
  text: string;
}

export interface DocBlock {
  description: string;
  params: Record<string, string>;
  examples: string[];
  tags: DocTag[];
}

export interface FieldDoc {
  name: string;
  optional: boolean;
  type: string;
  doc: DocBlock;
}

export interface InterfaceDoc {
  kind: 'interface';
  name: string;
  extends: string[];
  doc: DocBlock;
  fields: FieldDoc[];
}

export interface TypeDoc {
  kind: 'type';
  name: string;
  /** Type parameter list exactly as written, e.g. `<K extends string = string>`. */
  generic?: string;
  doc: DocBlock;
  type: string;
}

export interface FunctionDoc {
  kind: 'function';
  name: string;
  doc: DocBlock;
  signatures: string[];
  async: boolean;
}

export interface ConstDoc {
  kind: 'const';
  name: string;
  doc: DocBlock;
  type?: string;
  value: string;
}

export interface PropertyDoc {
  kind: 'property';
  name: string;
  type: string;
  readonly: boolean;
  doc: DocBlock;
  signature: string;
}

export interface MethodDoc {
  kind: 'method';
  name: string;
  doc: DocBlock;
  signatures: string[];
}

export interface ClassDoc {
  kind: 'class';
  name: string;
  doc: DocBlock;
  properties: PropertyDoc[];
  methods: MethodDoc[];
}

export interface ReexportDoc {
  kind: 'reexport';
  names: string[];
}

export type ExportDoc = InterfaceDoc | TypeDoc | FunctionDoc | ConstDoc | ClassDoc | ReexportDoc;

export interface ParsedModule {
  header: DocBlock;
  exports: ExportDoc[];
}

export interface CliFlagDoc {
  flag: string;
  value?: string;
  description: string;
}

interface RawFunction {
  kind: 'function';
  name: string;
  doc: DocBlock;
  signature: string;
  hasBody: boolean;
  async: boolean;
}

type RawExport = Exclude<ExportDoc, FunctionDoc> | RawFunction;

interface ExportResult {
  raw?: RawExport;
  next: number;
}

interface MemberScan {
  header: string;
  next: number;
}

interface FunctionEntry {
  doc: FunctionDoc;
  impl?: string;
}

const WORD_CHAR = /[A-Za-z0-9_$]/;
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const BRACKET_OPEN = new Set(['(', '[', '{']);
const BRACKET_CLOSE = new Set([')', ']', '}']);

export function emptyDoc(): DocBlock {
  return { description: '', params: {}, examples: [], tags: [] };
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

function isQuote(ch: string | undefined): boolean {
  return ch === "'" || ch === '"' || ch === '`';
}

function skipLineComment(source: string, index: number): number {
  const end = source.indexOf('\n', index);
  return end === -1 ? source.length : end + 1;
}

function skipBlockComment(source: string, index: number): number {
  const end = source.indexOf('*/', index + 2);
  return end === -1 ? source.length : end + 2;
}

function skipQuoted(source: string, index: number): number {
  const quote = source[index];
  let i = index + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    if (quote === '`' && ch === '$' && source[i + 1] === '{') {
      i = skipBalanced(source, i + 1, '{', '}');
      continue;
    }
    i++;
  }
  return i;
}

export function skipStringOrComment(source: string, index: number): number | undefined {
  const ch = source[index];
  if (ch === '/' && source[index + 1] === '/') {
    return skipLineComment(source, index);
  }
  if (ch === '/' && source[index + 1] === '*') {
    return skipBlockComment(source, index);
  }
  if (isQuote(ch)) {
    return skipQuoted(source, index);
  }
  return undefined;
}

function skipBalanced(source: string, index: number, open: string, close: string): number {
  let depth = 0;
  let i = index;
  while (i < source.length) {
    const skipped = skipStringOrComment(source, i);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    const ch = source[i];
    if (ch === open) {
      depth++;
      i++;
      continue;
    }
    if (ch === close) {
      depth--;
      i++;
      if (depth === 0) {
        return i;
      }
      continue;
    }
    i++;
  }
  return i;
}

function skipTrivia(source: string, index: number): number {
  let i = index;
  while (i < source.length) {
    const skipped = skipStringOrComment(source, i);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    if (/\s/.test(source[i]!)) {
      i++;
      continue;
    }
    break;
  }
  return i;
}

function trimBlankLines(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === '') {
    start++;
  }
  while (end > start && lines[end - 1]!.trim() === '') {
    end--;
  }
  return lines.slice(start, end);
}

function formatDescription(lines: string[]): string {
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let code: string[] = [];
  const flush = (target: string[], joiner: string) => {
    if (target.length > 0) {
      blocks.push(target.join(joiner));
    }
  };
  for (const line of trimBlankLines(lines)) {
    const fence = line.trim().startsWith('```');
    if (fence && code.length > 0) {
      code.push(line);
      flush(code, '\n');
      code = [];
      continue;
    }
    if (fence) {
      flush(paragraph, ' ');
      paragraph = [];
      code.push(line);
      continue;
    }
    if (code.length > 0) {
      code.push(line);
      continue;
    }
    if (line.trim() === '') {
      flush(paragraph, ' ');
      paragraph = [];
      continue;
    }
    paragraph.push(line.trim());
  }
  flush(paragraph, ' ');
  flush(code, '\n');
  return blocks.join('\n\n');
}

export function formatInline(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');
}

export function dedent(text: string): string {
  const lines = trimBlankLines(text.split('\n'));
  const indents = lines
    .filter((line) => line.trim() !== '')
    .map((line) => /^\s*/.exec(line)![0].length);
  const indent = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line) => line.slice(indent)).join('\n');
}

function stripCodeFence(text: string): string {
  const lines = trimBlankLines(text.split('\n'));
  if (lines.length >= 2 && lines[0]!.trim().startsWith('```') && lines.at(-1)!.trim() === '```') {
    return dedent(lines.slice(1, -1).join('\n'));
  }
  return dedent(text);
}

function splitJsDocLines(raw: string): string[] {
  const inner = raw.replace(/^\/\*\*/, '').replace(/\*\/$/, '');
  return inner.split('\n').map((line) => line.replace(/^\s*\*\s?/, '').replace(/\s+$/, ''));
}

function collectJsDocTags(lines: string[]): { descriptionLines: string[]; tags: DocTag[] } {
  const descriptionLines: string[] = [];
  const tags: DocTag[] = [];
  let current: DocTag | undefined;
  for (const line of lines) {
    const match = /^@(\w+)\s*(.*)$/.exec(line.trim());
    if (match) {
      const tag = { tag: match[1]!, text: match[2] ?? '' };
      tags.push(tag);
      current = tag.tag === 'layout' ? undefined : tag;
      continue;
    }
    if (current) {
      current.text = current.text ? `${current.text}\n${line}` : line;
      continue;
    }
    descriptionLines.push(line);
  }
  return { descriptionLines, tags };
}

function extractDocTags(tags: DocTag[]): {
  params: Record<string, string>;
  examples: string[];
} {
  const params: Record<string, string> = {};
  const examples: string[] = [];
  for (const tag of tags) {
    if (tag.tag === 'param') {
      const match = /^(\S+)\s*(.*)$/s.exec(tag.text);
      if (match) {
        params[match[1]!] = formatInline(match[2] ?? '');
      }
    }
    if (tag.tag === 'example') {
      examples.push(stripCodeFence(dedent(tag.text)));
    }
  }
  return { params, examples };
}

export function parseJsDoc(raw: string): DocBlock {
  const { descriptionLines, tags } = collectJsDocTags(splitJsDocLines(raw));
  const { params, examples } = extractDocTags(tags);
  return {
    description: formatDescription(descriptionLines),
    params,
    examples,
    tags,
  };
}

function jsDocBefore(source: string, index: number): DocBlock {
  let end = index;
  while (end > 0 && /\s/.test(source[end - 1]!)) {
    end--;
  }
  if (!source.slice(0, end).endsWith('*/')) {
    return emptyDoc();
  }
  const start = source.lastIndexOf('/**', end - 2);
  if (start === -1) {
    return emptyDoc();
  }
  const raw = source.slice(start, end);
  if (raw.indexOf('*/') !== raw.length - 2) {
    return emptyDoc();
  }
  return parseJsDoc(raw);
}

function parseHeader(source: string): DocBlock {
  const start = source.indexOf('/**');
  if (start === -1) {
    return emptyDoc();
  }
  const end = source.indexOf('*/', start + 3);
  if (end === -1) {
    return emptyDoc();
  }
  return parseJsDoc(source.slice(start, end + 2));
}

export function normalizeWhitespace(text: string): string {
  let out = '';
  let i = 0;
  let pendingSpace = false;
  while (i < text.length) {
    const skipped = skipStringOrComment(text, i);
    if (skipped !== undefined) {
      if (pendingSpace && out.length > 0) {
        out += ' ';
      }
      pendingSpace = false;
      out += text.slice(i, skipped);
      i = skipped;
      continue;
    }
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      pendingSpace = true;
      i++;
      continue;
    }
    if (pendingSpace && out.length > 0) {
      out += ' ';
    }
    pendingSpace = false;
    out += ch;
    i++;
  }
  return out.trim();
}

function isOpenBracket(ch: string, angles: boolean): boolean {
  return BRACKET_OPEN.has(ch) || (angles && ch === '<');
}

function isCloseBracket(ch: string, angles: boolean): boolean {
  return BRACKET_CLOSE.has(ch) || (angles && ch === '>');
}

export function splitTopLevel(text: string, separator: string, angles = true): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const skipped = skipStringOrComment(text, i);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    const ch = text[i]!;
    if (isOpenBracket(ch, angles)) {
      depth++;
      i++;
      continue;
    }
    if (isCloseBracket(ch, angles)) {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    if (depth === 0 && ch === separator) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
    i++;
  }
  parts.push(text.slice(start).trim());
  return parts.filter((part) => part.length > 0);
}

function isArrowEquals(text: string, index: number, target: string): boolean {
  return target === '=' && text[index + 1] === '>';
}

function isTopLevelTarget(text: string, index: number, target: string): boolean {
  return text[index] === target && !isArrowEquals(text, index, target);
}

function bracketDelta(ch: string): number {
  if (BRACKET_OPEN.has(ch)) {
    return 1;
  }
  if (BRACKET_CLOSE.has(ch)) {
    return -1;
  }
  return 0;
}

function findTopLevel(text: string, target: string, from = 0): number {
  let depth = 0;
  let i = from;
  while (i < text.length) {
    const skipped = skipStringOrComment(text, i);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    const ch = text[i]!;
    if (depth === 0 && isTopLevelTarget(text, i, target)) {
      return i;
    }
    if (depth === 0 && ch === target) {
      i++;
      continue;
    }
    depth = Math.max(0, depth + bracketDelta(ch));
    i++;
  }
  return -1;
}

function readIdentifier(text: string, index: number): { name: string; next: number } {
  let i = index;
  while (i < text.length && isWordChar(text[i])) {
    i++;
  }
  return { name: text.slice(index, i), next: i };
}

function matchesKeyword(source: string, index: number, keyword: string): boolean {
  return source.startsWith(keyword, index) && !isWordChar(source[index + keyword.length]);
}

function isExportKeyword(source: string, index: number): boolean {
  return (
    matchesKeyword(source, index, 'export') &&
    !isWordChar(source[index - 1]) &&
    !isWordChar(source[index + 6])
  );
}

function findNextExport(source: string, from: number): number {
  let depth = 0;
  let i = from;
  while (i < source.length) {
    const skipped = skipStringOrComment(source, i);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    const ch = source[i]!;
    if (ch === '{') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    if (depth === 0 && isExportKeyword(source, i)) {
      return i;
    }
    i++;
  }
  return -1;
}

function scanUntilSemicolon(source: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < source.length) {
    const skipped = skipStringOrComment(source, i);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    const ch = source[i]!;
    if (ch === ';' && depth === 0) {
      return i;
    }
    if (BRACKET_OPEN.has(ch)) {
      depth++;
      i++;
      continue;
    }
    if (BRACKET_CLOSE.has(ch)) {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    i++;
  }
  return i;
}

const FUNCTION_OPEN = new Set(['(', '[']);
const FUNCTION_CLOSE = new Set([')', ']']);
const FUNCTION_END = new Set(['{', ';']);

function findFunctionBody(source: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < source.length) {
    const skipped = skipStringOrComment(source, i);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    const ch = source[i]!;
    if (depth === 0 && FUNCTION_END.has(ch)) {
      return i;
    }
    if (FUNCTION_OPEN.has(ch)) {
      depth++;
      i++;
      continue;
    }
    if (FUNCTION_CLOSE.has(ch)) {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    i++;
  }
  return i;
}

function parseFunctionAt(
  source: string,
  start: number,
  doc: DocBlock,
  isAsync: boolean,
): ExportResult {
  let i = skipTrivia(source, start + 'function'.length);
  const ident = readIdentifier(source, i);
  i = skipTrivia(source, ident.next);
  if (source[i] === '<') {
    i = skipTrivia(source, skipBalanced(source, i, '<', '>'));
  }
  if (source[i] !== '(') {
    throw new Error(`Expected "(" after function ${ident.name}`);
  }
  const closeParen = skipBalanced(source, i, '(', ')') - 1;
  const end = findFunctionBody(source, closeParen + 1);
  const hasBody = source[end] === '{';
  const signature = normalizeWhitespace(source.slice(start, end));
  const next = hasBody ? skipBalanced(source, end, '{', '}') : end + 1;
  return {
    raw: { kind: 'function', name: ident.name, doc, signature, hasBody, async: isAsync },
    next,
  };
}

function parseConstAt(source: string, start: number, doc: DocBlock): ExportResult {
  const i = skipTrivia(source, start + 'const'.length);
  const ident = readIdentifier(source, i);
  const eq = findTopLevel(source, '=', ident.next);
  if (eq === -1) {
    throw new Error(`Expected "=" in const ${ident.name}`);
  }
  const annotation = source.slice(ident.next, eq).trim();
  const type = annotation.startsWith(':') ? normalizeWhitespace(annotation.slice(1)) : undefined;
  const end = scanUntilSemicolon(source, eq + 1);
  const value = source.slice(eq + 1, end).trim();
  return {
    raw: { kind: 'const', name: ident.name, doc, type, value },
    next: end + 1,
  };
}

function parseTypeAt(source: string, start: number, doc: DocBlock): ExportResult {
  let i = skipTrivia(source, start + 'type'.length);
  const ident = readIdentifier(source, i);
  i = skipTrivia(source, ident.next);
  let generic: string | undefined;
  if (source[i] === '<') {
    const close = skipBalanced(source, i, '<', '>');
    generic = normalizeWhitespace(source.slice(i, close));
    i = skipTrivia(source, close);
  }
  const eq = findTopLevel(source, '=', i);
  if (eq === -1) {
    throw new Error(`Expected "=" in type ${ident.name}`);
  }
  const end = scanUntilSemicolon(source, eq + 1);
  const type = normalizeWhitespace(source.slice(eq + 1, end));
  return {
    raw: { kind: 'type', name: ident.name, generic, doc, type },
    next: end + 1,
  };
}

function parseField(member: string, doc: DocBlock): FieldDoc {
  const colon = findTopLevel(member, ':');
  if (colon === -1) {
    return { name: member.trim(), optional: false, type: '', doc };
  }
  const rawName = member.slice(0, colon).trim();
  const optional = rawName.endsWith('?');
  const name = rawName
    .replace(/\?$/, '')
    .replace(/^readonly\s+/, '')
    .trim();
  const type = normalizeWhitespace(member.slice(colon + 1));
  return { name, optional, type, doc };
}

function parseInterfaceFields(body: string): FieldDoc[] {
  const fields: FieldDoc[] = [];
  let i = 0;
  while (i < body.length) {
    i = skipTrivia(body, i);
    if (i >= body.length) {
      break;
    }
    const doc = jsDocBefore(body, i);
    const end = scanUntilSemicolon(body, i);
    const member = body.slice(i, end).trim();
    if (member) {
      fields.push(parseField(member, doc));
    }
    i = end + 1;
  }
  return fields;
}

function parseInterfaceAt(source: string, start: number, doc: DocBlock): ExportResult {
  let i = skipTrivia(source, start + 'interface'.length);
  const ident = readIdentifier(source, i);
  i = skipTrivia(source, ident.next);
  if (source[i] === '<') {
    i = skipTrivia(source, skipBalanced(source, i, '<', '>'));
  }
  const brace = findTopLevel(source, '{', i);
  if (brace === -1) {
    throw new Error(`Expected "{" in interface ${ident.name}`);
  }
  const header = normalizeWhitespace(source.slice(i, brace));
  const extendsClause = header.startsWith('extends') ? header.slice('extends'.length).trim() : '';
  const extendsList = extendsClause ? splitTopLevel(extendsClause, ',') : [];
  const close = skipBalanced(source, brace, '{', '}');
  const body = source.slice(brace + 1, close - 1);
  return {
    raw: {
      kind: 'interface',
      name: ident.name,
      doc,
      extends: extendsList,
      fields: parseInterfaceFields(body),
    },
    next: close,
  };
}

function scanClassMember(body: string, start: number): MemberScan {
  let depth = 0;
  let i = start;
  while (i < body.length) {
    const skipped = skipStringOrComment(body, i);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    const ch = body[i]!;
    if (depth === 0) {
      if (ch === '{') {
        return { header: body.slice(start, i).trim(), next: skipBalanced(body, i, '{', '}') };
      }
      if (ch === ';') {
        return { header: body.slice(start, i).trim(), next: i + 1 };
      }
    }
    if (BRACKET_OPEN.has(ch)) {
      depth++;
      i++;
      continue;
    }
    if (BRACKET_CLOSE.has(ch)) {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    i++;
  }
  return { header: body.slice(start).trim(), next: body.length };
}

function parseGetter(header: string, doc: DocBlock): PropertyDoc {
  const nameMatch = /^get\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(header);
  const name = nameMatch?.[1] ?? header;
  const closeParen = header.indexOf(')');
  const type =
    closeParen >= 0 ? normalizeWhitespace(header.slice(closeParen + 1).replace(/^:/, '')) : '';
  return { kind: 'property', name, type, readonly: true, doc, signature: header };
}

function parseProperty(header: string, doc: DocBlock): PropertyDoc {
  const colon = findTopLevel(header, ':');
  const rawName = colon === -1 ? header : header.slice(0, colon).trim();
  const readonly = rawName.startsWith('readonly ');
  const name = rawName.replace(/^readonly\s+/, '').trim();
  const type = colon === -1 ? '' : normalizeWhitespace(header.slice(colon + 1));
  return { kind: 'property', name, type, readonly, doc, signature: header };
}

function parseMethod(header: string, doc: DocBlock): MethodDoc {
  const paren = header.indexOf('(');
  const name = paren === -1 ? header : header.slice(0, paren).trim();
  return { kind: 'method', name, doc, signatures: [header] };
}

function addMethod(methods: MethodDoc[], method: MethodDoc): void {
  const existing = methods.find((item) => item.name === method.name);
  if (!existing) {
    methods.push(method);
    return;
  }
  existing.signatures.push(...method.signatures);
  if (!existing.doc.description && method.doc.description) {
    existing.doc = method.doc;
  }
}

function isSkippedMember(header: string): boolean {
  return (
    !header ||
    header.startsWith('private ') ||
    header.startsWith('protected ') ||
    header.startsWith('constructor')
  );
}

function parseClassMembers(body: string): { properties: PropertyDoc[]; methods: MethodDoc[] } {
  const properties: PropertyDoc[] = [];
  const methods: MethodDoc[] = [];
  let i = 0;
  while (i < body.length) {
    i = skipTrivia(body, i);
    if (i >= body.length) {
      break;
    }
    const doc = jsDocBefore(body, i);
    const member = scanClassMember(body, i);
    i = member.next;
    const header = normalizeWhitespace(member.header);
    if (isSkippedMember(header)) {
      continue;
    }
    if (header.startsWith('get ')) {
      properties.push(parseGetter(header, doc));
      continue;
    }
    if (header.includes('(')) {
      addMethod(methods, parseMethod(header, doc));
      continue;
    }
    properties.push(parseProperty(header, doc));
  }
  return { properties, methods };
}

function parseClassAt(source: string, start: number, doc: DocBlock): ExportResult {
  const i = skipTrivia(source, start + 'class'.length);
  const ident = readIdentifier(source, i);
  const brace = findTopLevel(source, '{', ident.next);
  if (brace === -1) {
    throw new Error(`Expected "{" in class ${ident.name}`);
  }
  const close = skipBalanced(source, brace, '{', '}');
  const body = source.slice(brace + 1, close - 1);
  const members = parseClassMembers(body);
  return {
    raw: {
      kind: 'class',
      name: ident.name,
      doc,
      properties: members.properties,
      methods: members.methods,
    },
    next: close,
  };
}

function parseReexportAt(source: string, start: number): ExportResult {
  const open = source.indexOf('{', start);
  const close = source.indexOf('}', open + 1);
  const names = source
    .slice(open + 1, close)
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  const end = scanUntilSemicolon(source, close + 1);
  return { raw: { kind: 'reexport', names }, next: end + 1 };
}

type ExportParser = (source: string, start: number, doc: DocBlock) => ExportResult;

const EXPORT_PARSERS: Record<string, ExportParser> = {
  const: parseConstAt,
  type: parseTypeAt,
  interface: parseInterfaceAt,
  class: parseClassAt,
};

function readKeyword(source: string, index: number): string {
  let i = index;
  while (i < source.length && isWordChar(source[i])) {
    i++;
  }
  return source.slice(index, i);
}

function parseExportAt(source: string, start: number, doc: DocBlock): ExportResult {
  let i = skipTrivia(source, start + 'export'.length);
  let isAsync = false;
  if (matchesKeyword(source, i, 'async')) {
    isAsync = true;
    i = skipTrivia(source, i + 5);
  }
  if (matchesKeyword(source, i, 'function')) {
    return parseFunctionAt(source, i, doc, isAsync);
  }
  if (matchesKeyword(source, i, 'type') && source[skipTrivia(source, i + 4)] === '{') {
    return parseReexportAt(source, i);
  }
  const parser = EXPORT_PARSERS[readKeyword(source, i)];
  if (parser) {
    return parser(source, i, doc);
  }
  if (source[i] === '{') {
    return parseReexportAt(source, i);
  }
  const end = scanUntilSemicolon(source, i);
  return { next: end + 1 };
}

function createFunctionDoc(item: RawFunction): FunctionDoc {
  return {
    kind: 'function',
    name: item.name,
    doc: item.doc,
    signatures: [],
    async: item.async,
  };
}

function mergeFunctionItem(entry: FunctionEntry, item: RawFunction): void {
  if (item.hasBody) {
    entry.impl = item.signature;
  } else {
    entry.doc.signatures.push(item.signature);
  }
  if (!entry.doc.doc.description && item.doc.description) {
    entry.doc.doc = item.doc;
  }
}

function finalizeFunctions(raw: RawExport[]): ExportDoc[] {
  const result: ExportDoc[] = [];
  const byName = new Map<string, FunctionEntry>();
  for (const item of raw) {
    if (item.kind !== 'function') {
      result.push(item);
      continue;
    }
    let entry = byName.get(item.name);
    if (!entry) {
      entry = { doc: createFunctionDoc(item) };
      byName.set(item.name, entry);
      result.push(entry.doc);
    }
    mergeFunctionItem(entry, item);
  }
  for (const entry of byName.values()) {
    if (entry.doc.signatures.length === 0 && entry.impl) {
      entry.doc.signatures.push(entry.impl);
    }
  }
  return result;
}

export function parseModule(source: string): ParsedModule {
  const header = parseHeader(source);
  const raw: RawExport[] = [];
  let i = 0;
  while (i < source.length) {
    const next = findNextExport(source, i);
    if (next === -1) {
      break;
    }
    const doc = jsDocBefore(source, next);
    const parsed = parseExportAt(source, next, doc);
    if (parsed.raw) {
      raw.push(parsed.raw);
    }
    i = parsed.next;
  }
  return { header, exports: finalizeFunctions(raw) };
}

export function parseStringLiteral(raw: string): string {
  const quote = raw[0];
  if (!isQuote(quote)) {
    return raw;
  }
  const end = skipQuoted(raw, 0);
  const body = raw.slice(1, end - 1);
  return body.replace(/\\(['"`\\nrt])/g, (_match, ch: string) => {
    if (ch === 'n') {
      return '\n';
    }
    if (ch === 'r') {
      return '\r';
    }
    if (ch === 't') {
      return '\t';
    }
    return ch;
  });
}

function parseCliFlagEntry(entry: string): CliFlagDoc {
  const trimmed = entry.trim();
  if (!trimmed.startsWith('{')) {
    throw new Error(`Expected CLI flag object literal, got: ${trimmed.slice(0, 40)}`);
  }
  const close = skipBalanced(trimmed, 0, '{', '}');
  const inner = trimmed.slice(1, close - 1);
  const values: Record<string, string> = {};
  for (const field of splitTopLevel(inner, ',', false)) {
    const colon = findTopLevel(field, ':');
    if (colon === -1) {
      continue;
    }
    const key = field.slice(0, colon).trim();
    values[key] = parseStringLiteral(field.slice(colon + 1).trim());
  }
  return {
    flag: values.flag ?? '',
    value: values.value,
    description: values.description ?? '',
  };
}

export function parseCliFlagArray(value: string): CliFlagDoc[] {
  const trimmed = value.trim();
  if (!trimmed.startsWith('[')) {
    throw new Error('Expected CLI flag array literal');
  }
  const close = skipBalanced(trimmed, 0, '[', ']');
  const inner = trimmed.slice(1, close - 1);
  return splitTopLevel(inner, ',', false).map(parseCliFlagEntry);
}

export function isIdentifier(text: string): boolean {
  return IDENTIFIER.test(text);
}
