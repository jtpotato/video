/** @layout Demo: quake-film — thirty days of earthquakes playing out on a real, ink-graded Earth */

import { defineScene, easeOutCubic, type Frame, video } from '@video/renderer';

import { quakes } from './data/quakes.ts';
import { cues, CX, CY, END, FPS, H, INK, RADIUS, ROLL, shotAt, viewOf, W } from './film.ts';
import { drawBeats, drawStars } from './overlay.ts';
import { drawPlanet, loadEarth } from './planet.ts';
import { buildReel, type QuakeReel } from './quakes.ts';
import { drawClock, drawHighlight, drawLedger, drawOutro, drawTitle } from './type.ts';

function drawWorld(f: Frame, reel: QuakeReel, earth: Awaited<ReturnType<typeof loadEarth>>): void {
  const shot = shotAt(reel, f.time);
  const rise = 0.18 + 0.82 * f.tween(0, 1.8, easeOutCubic);
  f.withAlpha(rise, () =>
    drawPlanet(f, earth, {
      cx: CX,
      cy: CY,
      radius: RADIUS,
      center: [shot.lon, shot.lat],
      roll: ROLL,
      sun: [shot.sunLon, shot.sunLat],
    }),
  );
  if (f.time >= cues.sweep - 0.02) {
    drawBeats(f, viewOf(f, shot), reel.beats);
  }
}

export default defineScene({
  name: 'quake-film',
  data: { quakes, earth: () => loadEarth(import.meta.url) },
  build: ({ quakes: rows, earth }) => {
    const reel = buildReel(rows, cues.sweep, cues.top);
    const shot = (f: Frame) => shotAt(reel, f.time);
    return video({
      name: 'quake-film',
      width: W,
      height: H,
      fps: FPS,
      markers: cues,
      duration: END,
      theme: { background: INK, foreground: '#f5f0e6', accent: '#ffb703' },
      render: [
        (f) => f.clear(INK),
        (f) => drawStars(f, 0.55 + 0.45 * f.tween(0.2, 1.6)),
        (f) => drawWorld(f, reel, earth),
        [cues.intro, cues.sweep - 0.15, (f) => drawTitle(f, shot(f)), [0.3, 0.5]],
        [cues.sweep + 0.12, cues.outro + 0.1, (f) => drawClock(f, shot(f)), [0.45, 0.4]],
        [cues.sweep, cues.top + 0.65, (f) => drawLedger(f, shot(f)), [0.4, 0.4]],
        [cues.top + 1.2, cues.outro, (f) => drawHighlight(f, shot(f)), [0.3, 0.35]],
        [cues.outro + 0.1, END, (f) => drawOutro(f, shot(f)), [0.5, 0]],
        (f) => {
          f.vignette({ strength: 0.42 });
          f.grain({ amount: 0.05, fps: 24 });
        },
      ],
    });
  },
});
