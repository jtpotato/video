export function dataCache(name: string): { cache: URL; url: string } {
  return { cache: new URL(`./${name}`, import.meta.url), url: `/src/data/${name}` };
}
