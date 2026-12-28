/** @layout Default theme and partial theme overrides */

/** Theme colors, fonts, and type scale used by `Frame` and the drawing helpers. */
export interface Theme {
  /** Canvas background color. */
  background: string;
  /** Primary text and icon color. */
  foreground: string;
  /** Secondary text and graticule label color. */
  muted: string;
  /** Highlight color for routes, markers, and pins. */
  accent: string;
  /** Water fill color for map themes. */
  water: string;
  /** Land fill color for map themes. */
  land: string;
  /** Default rail/border color. */
  border: string;
  /** Default graticule line color. */
  grid: string;
  /** Neutral tint for frosted-glass plates (ink on dark themes, white on light). */
  plate: string;
  /** Hairline border for frosted-glass plates. */
  plateBorder: string;
  /** Sans-serif font stack (Noto Sans + Noto Sans KR). */
  fontSans: string;
  /** Monospace font stack (Noto Sans Mono). */
  fontMono: string;
  /** Font sizes in pixels for titles, headings, body copy, and labels. */
  fontSize: {
    /** Title size in pixels (default 84). */
    title: number;
    /** Heading size in pixels (default 56). */
    heading: number;
    /** Body size in pixels (default 36). */
    body: number;
    /** Label size in pixels (default 26). */
    label: number;
  };
}

/** Default dark theme used when `video()` has no `theme` override. */
export const defaultTheme: Theme = {
  background: '#0b1020',
  foreground: '#f4f7ff',
  muted: '#9aa7c7',
  accent: '#58d5ff',
  water: '#0e1933',
  land: '#1d2b4a',
  border: '#3c527c',
  grid: '#26375b',
  plate: '#0b1020',
  plateBorder: 'rgba(255, 255, 255, 0.22)',
  fontSans: '"Noto Sans", "Noto Sans KR", sans-serif',
  fontMono: '"Noto Sans Mono", monospace',
  fontSize: {
    title: 84,
    heading: 56,
    body: 36,
    label: 26,
  },
};

/** Partial theme overrides, including partial `fontSize` overrides. */
export type ThemeOverrides = Partial<Omit<Theme, 'fontSize'>> & {
  fontSize?: Partial<Theme['fontSize']>;
};

/** Merge partial theme overrides over `defaultTheme`. */
export function createTheme(overrides: ThemeOverrides = {}): Theme {
  return {
    ...defaultTheme,
    ...overrides,
    fontSize: { ...defaultTheme.fontSize, ...overrides.fontSize },
  };
}
