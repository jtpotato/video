import { fromCenter, timeline, video } from '@video/renderer';

import { THEME } from './helpers';

const cues = timeline({
  intro: 0,
  explainer: 0.5,
  explainerOut: 1.4,
  title: 1.8,
  reveal: 4.7737,
});

const INTRO = fromCenter(0, -300);
const EXPLAINER = fromCenter(0, -200);
const TITLE = fromCenter(0, -50);
const SUBTITLE = fromCenter(0, 50);

export default video({
  name: 'unified_framework',
  duration: cues.end(2.6263),
  markers: cues,
  theme: THEME,
  render: (f) => {
    const intro = f.enter(cues.intro);
    f.text('The Solution:', INTRO[0], INTRO[1] + intro.dy, { size: 64, alpha: intro.alpha });
    const explainer = f.enter(cues.explainer, { out: cues.explainerOut });
    if (explainer.alpha > 0) {
      f.text('Consistency', EXPLAINER[0], EXPLAINER[1] + explainer.dy, {
        size: 64,
        alpha: explainer.alpha,
      });
    }
    const title = f.enter(cues.title);
    f.text('A Framework for', TITLE[0], TITLE[1] + title.dy, { size: 64, alpha: title.alpha });
    const subtitle = f.enter(cues.reveal, { duration: 0.5 });
    f.text('Personality-Based Vision Assignment', SUBTITLE[0], SUBTITLE[1] + subtitle.dy, {
      size: 64,
      alpha: subtitle.alpha,
    });
  },
});
