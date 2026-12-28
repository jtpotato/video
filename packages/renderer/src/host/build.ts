/**
 * @layout Build a video's preview page into a static dist bundle
 *
 * Bundle a video project's preview page and entry into a static browser bundle.
 *
 * ```bash
 * bun packages/renderer/src/host/build.ts --outdir dist
 * ```
 */

import { resolve } from 'node:path';

import { resolvePreviewPage } from './page.ts';

const args = process.argv.slice(2);
const outdirFlag = args.indexOf('--outdir');
const outdir = outdirFlag >= 0 ? args[outdirFlag + 1] : 'dist';
if (!outdir) {
  throw new Error('Missing value for --outdir');
}

const root = process.cwd();
const { htmlPath } = resolvePreviewPage(root);
const outdirPath = resolve(root, outdir);
const result = await Bun.build({
  entrypoints: [htmlPath],
  outdir: outdirPath,
  minify: true,
  target: 'browser',
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }
  throw new Error('Preview build failed');
}

console.log(`Built preview to ${outdirPath}`);
