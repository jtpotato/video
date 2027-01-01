/** @layout Preview UI timeline tracks and page chrome behaviour */

import { describe, expect, test } from 'bun:test';

import { type Draw, scene, sequence } from '../packages/renderer/src/core/scene.ts';
import {
  LAYER_TIMING,
  type MarkerSource,
  type TimedLayer,
  timeline,
} from '../packages/renderer/src/core/timeline.ts';
import type { VideoSpec } from '../packages/renderer/src/core/video.ts';
import { previewPageHtml } from '../packages/renderer/src/host/page.ts';
import { buildPreviewTimeline, packElementRows } from '../packages/renderer/src/host/preview-ui.ts';

function timedLayer(name: string, end: number): Draw & TimedLayer {
  const draw = (() => {}) as Draw & TimedLayer;
  Object.defineProperty(draw, LAYER_TIMING, { value: { name, end: () => end } });
  return draw;
}

function videoWith(render: VideoSpec['render'], markers?: MarkerSource): VideoSpec {
  return {
    name: 'demo',
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 10,
    markers,
    render,
  };
}

describe('buildPreviewTimeline', () => {
  test('sorts markers and maps scene and layer windows onto the timeline', () => {
    const cues = timeline({ intro: 0, orbit: 1, outro: 6 });
    const render = sequence(
      scene({ name: 'hero', in: 'intro', out: 'orbit' }, () => {}),
      scene({ name: 'outro', in: 'outro' }, () => {}),
      timedLayer('journey', 4.5),
    );
    const tracks = buildPreviewTimeline(videoWith(render, cues));
    expect(tracks.markers).toEqual([
      { name: 'intro', time: 0 },
      { name: 'orbit', time: 1 },
      { name: 'outro', time: 6 },
    ]);
    expect(tracks.elements).toEqual([
      { name: 'hero', start: 0, end: 1 },
      { name: 'journey', start: 0, end: 4.5 },
      { name: 'outro', start: 6, end: 10 },
    ]);
  });

  test('marker overrides replace the video markers and clamp to duration', () => {
    const render = sequence(scene({ name: 'hero', in: 0, out: 20 }, () => {}));
    const tracks = buildPreviewTimeline(videoWith(render), { late: 3 });
    expect(tracks.markers).toEqual([{ name: 'late', time: 3 }]);
    expect(tracks.elements).toEqual([{ name: 'hero', start: 0, end: 10 }]);
  });

  test('returns empty tracks for an untimed render', () => {
    const tracks = buildPreviewTimeline(videoWith(sequence(() => {})));
    expect(tracks.markers).toEqual([]);
    expect(tracks.elements).toEqual([]);
  });
});

describe('packElementRows', () => {
  test('packs sequential elements onto one lane and overlapping ones onto new lanes', () => {
    expect(
      packElementRows([
        { name: 'a', start: 0, end: 1 },
        { name: 'b', start: 1, end: 4 },
        { name: 'c', start: 4, end: 10 },
      ]),
    ).toEqual([
      [
        { name: 'a', start: 0, end: 1 },
        { name: 'b', start: 1, end: 4 },
        { name: 'c', start: 4, end: 10 },
      ],
    ]);
    expect(
      packElementRows([
        { name: 'a', start: 0, end: 6 },
        { name: 'b', start: 2, end: 4 },
        { name: 'c', start: 4, end: 5 },
      ]),
    ).toEqual([
      [{ name: 'a', start: 0, end: 6 }],
      [
        { name: 'b', start: 2, end: 4 },
        { name: 'c', start: 4, end: 5 },
      ],
    ]);
  });
});

describe('preview page chrome', () => {
  test('omits duplicate preview labels and keeps the stage canvas', () => {
    const html = previewPageHtml({ title: 'hello', entry: './entry.ts' });
    expect(html).not.toContain('Live preview');
    expect(html).not.toContain('>Preview<');
    expect(html).toContain('<canvas id="stage"></canvas>');
    expect(html).toContain('<script type="module" src="./entry.ts"></script>');
  });

  test('fits the page to the viewport without page scroll', () => {
    const html = previewPageHtml({ title: 'hello', entry: './entry.ts' });
    expect(html).toContain('height: 100dvh');
    expect(html).toContain('overflow: hidden');
    expect(html).toContain('object-fit: contain');
  });
});
