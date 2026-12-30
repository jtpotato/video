/** @layout Example: titleCard, counter, and kineticTitle typography layers */

import { counter, kineticTitle, timeline, titleCard, video } from '@video/renderer';

export const title = 'Typography layers';
export const summary = 'Title card with enter/exit, ticking counter, and kinetic title presets.';

const cues = timeline({
  intro: 0,
  count: 1.2,
  rise: 2.6,
  pop: 3.5,
  letters: 4.4,
  type: 5.3,
  mask: 6.2,
  outro: 7.1,
});

export default video({
  name: 'typography',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.5),
  render: [
    (f) => f.clear(),
    titleCard({
      title: 'Seoul to Busan',
      subtitle: '428 km in two hours',
      at: 'intro',
      until: 'count',
      enter: 'rise',
      exit: 'fade',
    }),
    counter({
      from: 0,
      to: 325,
      suffix: ' km/h',
      at: 'count',
      dur: 1.0,
      enter: 'rise',
      exit: 'fade',
    }),
    kineticTitle({
      text: 'Slow start',
      preset: 'rise-words',
      at: 'rise',
      until: 'pop',
      enter: 'none',
      exit: 'fade',
    }),
    kineticTitle({
      text: 'Fast finish',
      preset: 'word-pop',
      at: 'pop',
      until: 'letters',
      enter: 'none',
      exit: 'fade',
    }),
    kineticTitle({
      text: 'Every stop',
      preset: 'letter-stagger',
      at: 'letters',
      until: 'type',
      enter: 'none',
      exit: 'fade',
    }),
    kineticTitle({
      text: 'A view outside',
      preset: 'typewriter',
      at: 'type',
      until: 'mask',
      enter: 'none',
      exit: 'fade',
    }),
    kineticTitle({
      text: 'Two cities,\none morning',
      preset: 'mask-reveal',
      at: 'mask',
      until: 'outro',
      enter: 'none',
      exit: 'fade',
    }),
  ],
});
