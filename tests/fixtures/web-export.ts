import { filmLook, timeline, video } from '@video/renderer';

const cues = timeline({ intro: 0, drift: 0.2 });

export default video({
  name: 'web-export',
  width: 320,
  height: 180,
  duration: cues.end(0.1),
  markers: cues,
  look: filmLook(),
  render: [
    (f) => f.clear(),
    (f) => f.circle([160 + f.tween('drift', 0.1) * 40, 90], 40, '#58d5ff'),
    (f) => f.text('Export', 20, 30, 18),
  ],
});
