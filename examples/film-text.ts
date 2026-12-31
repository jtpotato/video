/** @layout Example: filmLook() composites type over the film grade unless text is graded */

import { type FilmLook, filmLook, type Frame, video } from '@video/renderer';

export const title = 'Ungraded type over a graded frame';
export const summary =
  "filmLook() defaults to text: 'clean', drawing f.text and other frame-API type to a transparent overlay that composites after the film grade, so type stays crisp and unlit while scene pixels keep grain, bloom, vignette, and optics; pass text: 'graded' to run type through the film stock instead.";

const width = 960;
const height = 540;

function drawScene(f: Frame): void {
  f.clear('#0b1018');
  for (let i = 0; i < 7; i++) {
    const x = 80 + i * 126;
    f.rect([x, 360 - i * 24, 84, 180], { fill: i % 2 === 0 ? '#1c3350' : '#243f63' });
  }
  f.circle([740, 190], 74, { fill: '#ffd28a' });
  f.circle([740, 190], 32, { fill: '#fff7e6' });
  f.rect([80, 72, 220 * (0.4 + f.time), 4], { fill: '#58d5ff' });
}

function drawType(f: Frame): void {
  f.text('Ungraded type', 80, 236, {
    size: 96,
    weight: 700,
    color: '#ffffff',
    align: 'left',
    alpha: f.tween(0, 0.5),
  });
  f.text('filmLook() keeps type clean · scene keeps its grain and vignette', 82, 292, {
    size: 26,
    color: 'rgba(244, 247, 255, 0.72)',
    align: 'left',
  });
  f.text('150', 900, 100, { size: 44, weight: 600, color: '#ffd28a', align: 'right' });
}

export function filmTextScene(look?: Partial<FilmLook>) {
  return video({
    name: 'film-text',
    width,
    height,
    fps: 30,
    duration: 1.2,
    ...(look === undefined ? {} : { look }),
    render: [drawScene, drawType],
  });
}

export const gradedScene = filmTextScene(filmLook({ text: 'graded' }));
export default filmTextScene(filmLook());
