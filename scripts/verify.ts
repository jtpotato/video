/** @layout Default verification: cheap gates (lint, typecheck, test, docs) plus render smoke */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

async function run(command: string[]): Promise<number> {
  const child = Bun.spawn(command, { cwd: ROOT, stdio: ['inherit', 'inherit', 'inherit'] });
  return child.exited;
}

function smokeHelp(): Promise<number> {
  return run(['bun', resolve(ROOT, 'scripts/smoke.ts'), '--help']);
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    return smokeHelp();
  }
  console.log('▶ cheap gates (lint, typecheck, test, docs)');
  const gates = await run(['bun', 'run', 'check']);
  if (gates !== 0) {
    return gates;
  }
  console.log('▶ render smoke');
  return run(['bun', 'scripts/smoke.ts', ...args]);
}

process.exit(await main());
