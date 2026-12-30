/** @layout Headless Skia platform registration for Path2D and offscreen canvases */

import './font-env.ts';

import { createCanvas, Path2D } from '@napi-rs/canvas';

import { registerCanvasPlatform } from '../core/platform.ts';

export function registerHostPlatform(): void {
  registerCanvasPlatform({
    Path2D: Path2D as unknown as new () => Path2D,
    createCanvas: (width, height) => {
      const canvas = createCanvas(width, height);
      return {
        canvas: canvas as unknown as CanvasImageSource,
        ctx: canvas.getContext('2d') as unknown as CanvasRenderingContext2D,
      };
    },
  });
}
