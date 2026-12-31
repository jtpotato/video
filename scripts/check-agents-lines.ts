/** @layout Fails when AGENTS.md exceeds its line budget */

import { readFileSync } from 'node:fs';

const MAX_LINES = 300;
const file = new URL('../AGENTS.md', import.meta.url);
const content = readFileSync(file, 'utf8');
const lines = content.split('\n');
const count = lines.at(-1) === '' ? lines.length - 1 : lines.length;

if (count >= MAX_LINES) {
  console.error(`AGENTS.md must stay under ${MAX_LINES} lines (currently ${count}).`);
  process.exit(1);
}

console.log(`AGENTS.md: ${count}/${MAX_LINES - 1} lines`);
