/** @layout Bundled display and text font registration for the headless Skia host */

import './font-env.ts';

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GlobalFonts } from '@napi-rs/canvas';

import { clearMeasureCache } from '../draw/text.ts';

export interface BundledFont {
  family: string;
  file: string;
  weight: string;
}

export const bundledFonts: readonly BundledFont[] = [
  { family: 'Instrument Serif', file: 'InstrumentSerif-Regular.ttf', weight: '400' },
  { family: 'Noto Sans', file: 'NotoSans-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans KR', file: 'NotoSansKR-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans Mono', file: 'NotoSansMono-Variable.ttf', weight: '100 900' },
];

const fontsDir = fileURLToPath(new URL('../../fonts/', import.meta.url));

let registered = false;

export function registerBundledFonts(): void {
  if (registered) {
    return;
  }
  clearMeasureCache();
  for (const font of bundledFonts) {
    const path = resolve(fontsDir, font.file);
    if (!existsSync(path)) {
      throw new Error(`Bundled font missing: ${path}`);
    }
    const key = GlobalFonts.registerFromPath(path, font.family, { weight: font.weight });
    if (!key) {
      throw new Error(`Failed to register bundled font ${font.family} from ${path}`);
    }
  }
  registered = true;
}
