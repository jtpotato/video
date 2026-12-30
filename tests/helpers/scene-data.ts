import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** True when every named cache file exists under videos/<project>/src/data/. */
export function hasVideoCaches(project: string, files: readonly string[]): boolean {
  return files.every((file) =>
    existsSync(fileURLToPath(new URL(`../../videos/${project}/src/data/${file}`, import.meta.url))),
  );
}
