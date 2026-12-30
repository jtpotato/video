/** @layout Browser-safe Our World in Data grapher loader: CSV parse, filters, and fetch */

import { isRecord } from './adapters/validate.ts';
import { fetchWithRetry, type FetchWithRetryOptions, withHostLimit } from './http.ts';

export const OWID_GRAPHER_ENDPOINT = 'https://ourworldindata.org/grapher';
export const OWID_KIND = 'owid';

const OWID_TIMEOUT_MS = 30_000;
const CHART_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export type OwidValue = string | number;
export type OwidRow = Record<string, OwidValue>;

export interface OwidData {
  chart: string;
  columns: string[];
  rows: OwidRow[];
  citation?: string;
}

export interface OwidFilters {
  entities?: string[];
  since?: number;
  until?: number;
}

export interface OwidRequest extends OwidFilters {
  chart: string;
}

export interface OwidFetchOptions {
  endpoint?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
}

interface ParsedOwidCsv {
  columns: string[];
  rows: OwidRow[];
}

interface CsvRowResult {
  row: string[];
  next: number;
}

export function owidChart(chart: string): string {
  const normalized = chart.trim().toLowerCase();
  if (!CHART_PATTERN.test(normalized)) {
    throw new Error(`Invalid Our World in Data chart slug "${chart}"`);
  }
  return normalized;
}

export function owidEntities(entities: readonly string[] | undefined): string[] | undefined {
  if (!entities) {
    return undefined;
  }
  const cleaned = [
    ...new Set(entities.map((entity) => entity.trim()).filter((entity) => entity.length > 0)),
  ];
  return cleaned.length > 0 ? cleaned.sort() : undefined;
}

export function owidUrls(
  chart: string,
  endpoint: string = OWID_GRAPHER_ENDPOINT,
): { csv: string; metadata: string } {
  const base = `${endpoint.replace(/\/+$/, '')}/${owidChart(chart)}`;
  return { csv: `${base}.csv`, metadata: `${base}.metadata.json` };
}

function appendQuoted(
  text: string,
  start: number,
  field: string,
): { field: string; index: number } {
  let value = field;
  let index = start;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      if (text[index + 1] !== '"') {
        return { field: value, index: index + 1 };
      }
      value += '"';
      index += 2;
      continue;
    }
    value += char ?? '';
    index++;
  }
  return { field: value, index };
}

function readCsvRow(text: string, start: number): CsvRowResult {
  const row: string[] = [];
  let field = '';
  let index = start;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      const quoted = appendQuoted(text, index + 1, field);
      field = quoted.field;
      index = quoted.index;
      continue;
    }
    if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      break;
    } else if (char !== '\r') {
      field += char ?? '';
    }
    index++;
  }
  row.push(field);
  return { row, next: index + 1 };
}

export function parseCsvRows(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let position = 0;
  while (position < source.length) {
    const result = readCsvRow(source, position);
    rows.push(result.row);
    position = result.next;
  }
  return rows.filter((row) => row.some((cell) => cell.length > 0));
}

function isNumericColumn(rows: string[][], index: number): boolean {
  let seen = 0;
  for (const row of rows) {
    const cell = row[index]?.trim() ?? '';
    if (cell.length === 0) {
      continue;
    }
    if (!Number.isFinite(Number(cell))) {
      return false;
    }
    seen++;
  }
  return seen > 0;
}

function rowValues(columns: string[], cells: string[], numeric: boolean[]): OwidRow {
  const row: OwidRow = {};
  columns.forEach((column, index) => {
    const cell = cells[index]?.trim() ?? '';
    if (cell.length === 0) {
      return;
    }
    row[column] = numeric[index] === true ? Number(cell) : cell;
  });
  return row;
}

export function parseOwidCsv(text: string): ParsedOwidCsv {
  const [header, ...body] = parseCsvRows(text);
  if (!header || header.length === 0) {
    throw new Error('Our World in Data CSV has no header row');
  }
  const columns = header.map((cell) => cell.trim());
  const numeric = columns.map((_, index) => isNumericColumn(body, index));
  const rows = body.map((cells) => rowValues(columns, cells, numeric));
  return { columns, rows };
}

function columnKey(columns: string[], name: string, fallback: string): string {
  return columns.find((column) => column.toLowerCase() === name) ?? fallback;
}

interface OwidFilterKeys {
  entity: string;
  year: string;
  entities: Set<string> | undefined;
}

function matchesFilters(row: OwidRow, keys: OwidFilterKeys, filters: OwidFilters): boolean {
  if (keys.entities && !keys.entities.has(String(row[keys.entity] ?? ''))) {
    return false;
  }
  const year = Number(row[keys.year]);
  if (filters.since !== undefined && year < filters.since) {
    return false;
  }
  if (filters.until !== undefined && year > filters.until) {
    return false;
  }
  return true;
}

export function filterOwidRows(
  rows: OwidRow[],
  columns: string[],
  filters: OwidFilters,
): OwidRow[] {
  const entities = filters.entities === undefined ? undefined : new Set(filters.entities);
  if (!entities && filters.since === undefined && filters.until === undefined) {
    return rows;
  }
  const keys: OwidFilterKeys = {
    entity: columnKey(columns, 'entity', 'Entity'),
    year: columnKey(columns, 'year', 'Year'),
    entities,
  };
  return rows.filter((row) => matchesFilters(row, keys, filters));
}

export function adaptOwid(chart: string, csvText: string, filters: OwidFilters = {}): OwidData {
  const normalized = owidChart(chart);
  const parsed = parseOwidCsv(csvText);
  const rows = filterOwidRows(parsed.rows, parsed.columns, filters);
  if (rows.length === 0) {
    throw new Error(`Our World in Data chart "${normalized}" has no rows for the filters`);
  }
  return { chart: normalized, columns: parsed.columns, rows };
}

function citationOf(metadata: unknown): string | undefined {
  if (!isRecord(metadata) || !isRecord(metadata.chart)) {
    return undefined;
  }
  const citation = metadata.chart.citation;
  return typeof citation === 'string' && citation.trim().length > 0 ? citation.trim() : undefined;
}

export async function fetchOwid(
  request: OwidRequest,
  options: OwidFetchOptions = {},
): Promise<OwidData> {
  const chart = owidChart(request.chart);
  const urls = owidUrls(chart, options.endpoint);
  const config: FetchWithRetryOptions = {
    timeoutMs: options.timeoutMs ?? OWID_TIMEOUT_MS,
    retries: options.retries,
    fetchImpl: options.fetchImpl,
  };
  const [csvResponse, metaResponse] = await Promise.all([
    withHostLimit(urls.csv, () => fetchWithRetry(urls.csv, config)),
    withHostLimit(urls.metadata, () => fetchWithRetry(urls.metadata, config)).catch(
      () => undefined,
    ),
  ]);
  const csvText = await csvResponse.text();
  const metadata: unknown =
    metaResponse === undefined ? undefined : await metaResponse.json().catch(() => undefined);
  const data = adaptOwid(chart, csvText, request);
  const citation = citationOf(metadata);
  return citation ? { ...data, citation } : data;
}
