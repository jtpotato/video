import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function hasVideoCaches(
  project: string,
  files: readonly string[],
  dir: 'videos' | 'demos' = 'videos',
): boolean {
  return files.every((file) =>
    existsSync(fileURLToPath(new URL(`../../${dir}/${project}/src/data/${file}`, import.meta.url))),
  );
}
