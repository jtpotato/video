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
  fontSans: '"Inter", "Helvetica Neue", Arial, sans-serif',
  fontMono: '"JetBrains Mono", "SF Mono", Menlo, monospace',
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
