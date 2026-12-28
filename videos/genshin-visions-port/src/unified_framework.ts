import { timeline, video } from '@video/renderer';

import { at, enter, THEME } from './helpers';

const cues = timeline({
  intro: 0,
  explainer: 0.5,
  explainerOut: 1.4,
  title: 1.8,
  reveal: 4.7737,
});

const INTRO = at(0, -300);
const EXPLAINER = at(0, -200);
const TITLE = at(0, -50);
const SUBTITLE = at(0, 50);

export default video({
  name: 'unified_framework',
  duration: 7.4,
  markers: cues,
  theme: THEME,
  render: (f) => {
    const intro = enter(f, cues.intro);
    f.text('The Solution:', INTRO[0], INTRO[1] + intro.dy, { size: 64, alpha: intro.alpha });

    const explainerIn = enter(f, cues.explainer);
    const explainerOut = f.tween(cues.explainerOut, 0.4);
    const explainerAlpha = explainerIn.alpha * (1 - explainerOut);
    if (explainerAlpha > 0) {
      f.text('Consistency', EXPLAINER[0], EXPLAINER[1] + explainerIn.dy, {
        size: 64,
        alpha: explainerAlpha,
      });
    }

    const title = enter(f, cues.title);
    f.text('A Framework for', TITLE[0], TITLE[1] + title.dy, { size: 64, alpha: title.alpha });

    const subtitle = enter(f, cues.reveal, 0.5);
    f.text('Personality-Based Vision Assignment', SUBTITLE[0], SUBTITLE[1] + subtitle.dy, {
      size: 64,
      alpha: subtitle.alpha,
    });
  },
});
