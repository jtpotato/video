/** @layout CSS colour parsing and WCAG luminance helpers shared by contrast helpers and canvas probes */

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

function buildSrgbLut(): Float32Array {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    lut[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut;
}

export const SRGB_LUT = buildSrgbLut();
export const LUM_R = SRGB_LUT.map((value) => value * 0.2126);
export const LUM_G = SRGB_LUT.map((value) => value * 0.7152);
export const LUM_B = SRGB_LUT.map((value) => value * 0.0722);

export function linearChannel(value: number): number {
  return SRGB_LUT[Math.max(0, Math.min(255, Math.round(value)))]!;
}

export function srgbLuminance(r: number, g: number, b: number): number {
  return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}

export function wcagContrast(a: number, b: number): number {
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  return (high + 0.05) / (low + 0.05);
}

const NAMED_COLORS: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  transparent: 'rgba(0,0,0,0)',
};

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function parseHexColor(value: string): RgbaColor | undefined {
  const digits = value.slice(1);
  if (!/^([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(digits)) {
    return undefined;
  }
  const hexByte = (text: string): number => Number.parseInt(text, 16);
  if (digits.length === 3 || digits.length === 4) {
    const [r, g, b, a] = digits.split('');
    const channel = (digit: string): number => hexByte(digit + digit);
    return {
      r: channel(r!),
      g: channel(g!),
      b: channel(b!),
      a: a === undefined ? 1 : channel(a) / 255,
    };
  }
  const number = Number.parseInt(digits, 16);
  if (digits.length === 6) {
    return { r: (number >> 16) & 255, g: (number >> 8) & 255, b: number & 255, a: 1 };
  }
  return {
    r: (number >>> 24) & 255,
    g: (number >>> 16) & 255,
    b: (number >>> 8) & 255,
    a: (number & 255) / 255,
  };
}

function parseAlphaToken(token: string | undefined): number {
  if (token === undefined) {
    return 1;
  }
  const value = token.endsWith('%') ? Number.parseFloat(token) / 100 : Number.parseFloat(token);
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
}

function parseRgbChannel(token: string): number {
  return token.endsWith('%') ? (Number.parseFloat(token) * 255) / 100 : Number.parseFloat(token);
}

function parseRgbFunction(value: string): RgbaColor | undefined {
  const match =
    /^rgba?\(\s*([\d.]+%?)[,\s]+([\d.]+%?)[,\s]+([\d.]+%?)(?:[,\s/]+([\d.]+%?))?\s*\)$/i.exec(
      value,
    );
  if (!match) {
    return undefined;
  }
  return {
    r: clampChannel(parseRgbChannel(match[1]!)),
    g: clampChannel(parseRgbChannel(match[2]!)),
    b: clampChannel(parseRgbChannel(match[3]!)),
    a: parseAlphaToken(match[4]),
  };
}

export function parseCssColor(value: string): RgbaColor | undefined {
  const trimmed = value.trim();
  const named = NAMED_COLORS[trimmed.toLowerCase()];
  if (named !== undefined) {
    return parseCssColor(named);
  }
  if (trimmed.startsWith('#')) {
    return parseHexColor(trimmed);
  }
  return parseRgbFunction(trimmed);
}
