/** @layout Bundled Noto font registration for the headless Skia host */

import './font-env.ts';

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GlobalFonts } from '@napi-rs/canvas';

import { clearMeasureCache } from '../draw/text.ts';

/** Metadata for a bundled font file. */
export interface BundledFont {
  /** Family name used in CSS font stacks and `fontFamily`. */
  family: string;
  /** Font file name inside `packages/renderer/fonts/`. */
  file: string;
  /** Weight descriptor for Skia; variable fonts use a range like `'100 900'`. */
  weight: string;
}

/** Fonts shipped with `@video/renderer` (all SIL Open Font License 1.1). */
export const bundledFonts: readonly BundledFont[] = [
  { family: 'Noto Sans', file: 'NotoSans-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans KR', file: 'NotoSansKR-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans Mono', file: 'NotoSansMono-Variable.ttf', weight: '100 900' },
];

const fontsDir = fileURLToPath(new URL('../../fonts/', import.meta.url));

let registered = false;

/** Register the bundled Noto fonts with Skia; safe to call repeatedly. */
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
