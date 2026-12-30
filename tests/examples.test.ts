import { describe, expect, test } from 'bun:test';

import {
  checkExampleDocs,
  generateExamplesDocs,
  writeExampleDocs,
} from '../scripts/examples-docs.ts';

describe('examples', () => {
  test('render deterministically and generate docs', async () => {
    const result = await generateExamplesDocs();
    expect(result.errors).toEqual([]);
    expect(result.examples.length).toBeGreaterThanOrEqual(6);
    for (const example of result.examples) {
      expect(example.frames).toBeGreaterThan(0);
      expect(example.title.length).toBeGreaterThan(0);
      expect(example.summary.length).toBeGreaterThan(0);
    }
    writeExampleDocs(result.docs);
    expect(checkExampleDocs(result.docs)).toEqual([]);
    const index = result.docs['index.md']!;
    for (const example of result.examples) {
      expect(index).toContain(`examples/${example.name}.md`);
      const page = result.docs[`examples/${example.name}.md`]!;
      expect(page).toContain(example.title);
      expect(page).toContain(example.summary);
      expect(page).toContain(example.source.trimEnd());
      expect(page).toContain(`examples/${example.file}`);
    }
  });
});
