import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadImage } from '@video/renderer';

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('loadImage', () => {
  test('loads an image from a file URL in the headless host', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-image-'));
    try {
      const file = join(dir, 'pixel.png');
      writeFileSync(file, Buffer.from(PNG_1X1, 'base64'));
      const image = await loadImage(pathToFileURL(file));
      const sized = image as unknown as { width: number; height: number };
      expect(sized.width).toBe(1);
      expect(sized.height).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
