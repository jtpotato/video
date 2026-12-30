import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadImage, loadOptionalImage, loadPrintPinKit, loadProjectImage } from '@video/renderer';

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

describe('loadOptionalImage', () => {
  test('returns undefined and reports the error when the image is missing', async () => {
    const missing = pathToFileURL(join(tmpdir(), 'video-image-missing.png'));
    const errors: unknown[] = [];
    const image = await loadOptionalImage(missing, {
      label: 'Avatar image',
      onError: (error) => errors.push(error),
    });
    expect(image).toBeUndefined();
    expect(errors).toHaveLength(1);
  });

  test('warns with the label when no error handler is given', async () => {
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const missing = pathToFileURL(join(tmpdir(), 'video-image-missing.png'));
      expect(await loadOptionalImage(missing, { label: 'Avatar image' })).toBeUndefined();
    } finally {
      console.warn = original;
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Avatar image not loaded');
  });

  test('returns the loaded image when present', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-image-'));
    try {
      const file = join(dir, 'pixel.png');
      writeFileSync(file, Buffer.from(PNG_1X1, 'base64'));
      const image = await loadOptionalImage(pathToFileURL(file));
      expect(image).toBeDefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadPrintPinKit', () => {
  test('loads a project avatar from the adjacent assets folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-pins-'));
    try {
      mkdirSync(join(dir, 'assets'));
      mkdirSync(join(dir, 'src'));
      writeFileSync(join(dir, 'assets', 'avatar.png'), Buffer.from(PNG_1X1, 'base64'));
      const metaUrl = pathToFileURL(join(dir, 'src', 'scene.ts'));
      const kit = await loadPrintPinKit('avatar.png', metaUrl);
      expect(kit.pinStyle.image).toBeDefined();
      expect(kit.flightPinStyle.image).toBe(kit.pinStyle.image);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadProjectImage', () => {
  test('loadProjectImage resolves the project assets folder and warns when missing', async () => {
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const missing = await loadProjectImage('missing.png', import.meta.url, {
        label: 'Avatar image',
      });
      expect(missing).toBeUndefined();
    } finally {
      console.warn = original;
    }
    expect(warnings[0]).toContain('Avatar image not loaded');
  });
});
