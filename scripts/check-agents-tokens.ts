/** @layout Fails when AGENTS.md exceeds its token budget */

import { readFileSync } from 'node:fs';

import { getEncoding } from 'js-tiktoken';

const MAX_TOKENS = 5000;
const encoding = getEncoding('cl100k_base');
const file = new URL('../AGENTS.md', import.meta.url);
const tokens = encoding.encode(readFileSync(file, 'utf8')).length;

if (tokens > MAX_TOKENS) {
  console.error(`AGENTS.md must stay at or under ${MAX_TOKENS} tokens (currently ${tokens}).`);
  process.exit(1);
}

console.log(`AGENTS.md: ${tokens}/${MAX_TOKENS} tokens (cl100k_base)`);
