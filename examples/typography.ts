/** @layout Example: titleCard, counter, and kineticTitle typography layers */

import { counter, kineticTitle, timeline, titleCard, video } from '@video/renderer';

export const title = 'Typography layers';
export const summary = 'Title card, count-up counter, and word/letter kinetic titles.';

const cues = timeline({ intro: 0, count: 1.4, words: 2.7, letters: 3.9, done: 5.1 });

export default video({
  name: 'typography',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.6),
  render: [
    (f) => f.clear(),
    titleCard({
      kicker: 'Seoul to Busan',
      title: 'One morning',
      subtitle: 'Two cities, 428 km apart',
      at: 'intro',
      until: 'count',
      enter: 'none',
      exit: 'fade',
    }),
    counter({
      to: 325,
      suffix: ' km/h',
      label: 'Top speed',
      at: 'count',
      until: 'words',
      countDuration: 1.1,
      size: 96,
      enter: 'rise',
      exit: 'fade',
    }),
    kineticTitle({
      text: 'Speed, without the blur',
      highlight: 'blur',
      at: 'words',
      until: 'letters',
      size: 72,
      enter: 'none',
      exit: 'fade',
    }),
    kineticTitle({
      text: 'SEOUL TO BUSAN',
      highlight: 'BUSAN',
      mode: 'letters',
      at: 'letters',
      until: 'done',
      size: 60,
      accent: '#ffcf5c',
      enter: 'none',
      exit: 'fade',
    }),
  ],
});
