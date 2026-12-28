/** @layout Build a video's preview page into a static dist bundle */

import { resolve } from 'node:path';

import { resolvePreviewPage } from './page.ts';

const args = process.argv.slice(2);
const outdirFlag = args.indexOf('--outdir');
const outdir = outdirFlag >= 0 ? args[outdirFlag + 1] : 'dist';
if (!outdir) {
  throw new Error('Missing value for --outdir');
}
const entryFlag = args.indexOf('--entry');
const entry = entryFlag >= 0 ? args[entryFlag + 1] : undefined;
if (entryFlag >= 0 && !entry) {
  throw new Error('Missing value for --entry');
}

const root = process.cwd();
const { htmlPath } = resolvePreviewPage(root, entry ? { entry } : {});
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
