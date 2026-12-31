/** @layout Dark-theme contrast floors and colour legibility helpers */

export const DARK_MAP = {
  sea: '#0f0f12',
  land: '#1e232e',
  coast: '#3b4759',
} as const;

type Rgb = [number, number, number];

function parseHexColor(value: string): Rgb | undefined {
  const digits = value.slice(1);
  if (digits.length !== 3 && digits.length !== 6) {
    return undefined;
  }
  const expanded = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits;
  const number = Number.parseInt(expanded, 16);
  if (Number.isNaN(number)) {
    return undefined;
  }
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
}

function parseAlpha(value: string | undefined): number {
  if (value === undefined) {
    return 1;
  }
  return value.endsWith('%') ? Number.parseFloat(value) / 100 : Number.parseFloat(value);
}

function parseColor(color: string): Rgb | undefined {
  const value = color.trim();
  if (value.startsWith('#')) {
    return parseHexColor(value);
  }
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i.exec(
    value,
  );
  if (!match || parseAlpha(match[4]) < 1) {
    return undefined;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function toHex([r, g, b]: Rgb): string {
  const channel = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

function linearChannel(value: number): number {
  const normalized = value / 255;
  return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(color: string): number {
  const rgb = parseColor(color);
  if (!rgb) {
    return 0;
  }
  return (
    0.2126 * linearChannel(rgb[0]) + 0.7152 * linearChannel(rgb[1]) + 0.0722 * linearChannel(rgb[2])
  );
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const high = Math.max(la, lb);
  const low = Math.min(la, lb);
  return (high + 0.05) / (low + 0.05);
}

export const DARK_LAND_CONTRAST = contrastRatio(DARK_MAP.land, DARK_MAP.sea);
export const DARK_COAST_CONTRAST = contrastRatio(DARK_MAP.coast, DARK_MAP.sea);
const DARK_LAND_LUMINANCE = relativeLuminance(DARK_MAP.land);
const DARK_COAST_LUMINANCE = relativeLuminance(DARK_MAP.coast);

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

const WHITE: Rgb = [255, 255, 255];

function liftUntil(base: Rgb, done: (color: string) => boolean): string {
  let low = 0;
  let high = 1;
  for (let step = 0; step < 20; step += 1) {
    const mid = (low + high) / 2;
    if (done(toHex(mixRgb(base, WHITE, mid)))) {
      high = mid;
    } else {
      low = mid;
    }
  }
  return toHex(mixRgb(base, WHITE, high));
}

export function ensureContrast(color: string, background: string, minRatio: number): string {
  const base = parseColor(color);
  if (!base || contrastRatio(color, background) >= minRatio) {
    return color;
  }
  if (contrastRatio('#ffffff', background) < minRatio) {
    return '#ffffff';
  }
  return liftUntil(base, (candidate) => contrastRatio(candidate, background) >= minRatio);
}

function ensureLuminance(color: string, minLuminance: number): string {
  const base = parseColor(color);
  if (!base || relativeLuminance(color) >= minLuminance) {
    return color;
  }
  return liftUntil(base, (candidate) => relativeLuminance(candidate) >= minLuminance);
}

export interface DarkMapOptions {
  water?: string;
  background?: string;
  land?: string;
  coast?: string;
}

export interface DarkMapPalette {
  water: string;
  land: string;
  coast: string;
}

export function darkMapPalette(options: DarkMapOptions = {}): DarkMapPalette {
  const water = options.water ?? options.background ?? DARK_MAP.sea;
  const reference = options.background ?? water;
  const land = ensureContrast(options.land ?? DARK_MAP.land, reference, DARK_LAND_CONTRAST);
  const coast = ensureContrast(options.coast ?? DARK_MAP.coast, reference, DARK_COAST_CONTRAST);
  return {
    water,
    land: ensureLuminance(land, DARK_LAND_LUMINANCE),
    coast: ensureLuminance(coast, DARK_COAST_LUMINANCE),
  };
}
