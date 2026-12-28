/** @layout Default theme and partial theme overrides */

export interface Theme {
  background: string;
  foreground: string;
  muted: string;
  accent: string;
  water: string;
  land: string;
  border: string;
  grid: string;
  /** Neutral tint for frosted-glass plates (ink on dark themes, white on light). */
  plate: string;
  /** Hairline border for frosted-glass plates. */
  plateBorder: string;
  fontSans: string;
  fontMono: string;
  fontSize: {
    title: number;
    heading: number;
    body: number;
    label: number;
  };
}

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

export function createTheme(overrides: ThemeOverrides = {}): Theme {
  return {
    ...defaultTheme,
    ...overrides,
    fontSize: { ...defaultTheme.fontSize, ...overrides.fontSize },
  };
}
