/** @layout Demo: quake-film — thirty days of earthquakes playing out on the real Earth */
import {
  defineScene,
  earth,
  easeOutCubic,
  easeOutQuad,
  filmLook,
  type Frame,
  type Layer,
  loadRasterImage,
  printDesign,
  type RasterPixels,
  video,
} from '@video/renderer';

import { quakes } from './data/quakes.ts';
import {
  AMBER,
  cues,
  CX,
  CY,
  END,
  FPS,
  H,
  INK,
  PAPER,
  radiusAt,
  ROLL,
  shotAt,
  viewOf,
  W,
} from './film.ts';
import { drawBeats, drawStars } from './overlay.ts';
import { buildReel, type QuakeReel } from './quakes.ts';
import { drawClock, drawHighlight, drawLedger, drawOutro, drawTitle } from './type.ts';

interface EarthTextures {
  day: RasterPixels;
  night: RasterPixels;
}

async function loadEarth(metaUrl: string): Promise<EarthTextures | undefined> {
  try {
    const [day, night] = await Promise.all([
      loadRasterImage(new URL('../assets/earth/day.jpg', metaUrl)),
      loadRasterImage(new URL('../assets/earth/night.jpg', metaUrl)),
    ]);
    return { day, night };
  } catch (error) {
    console.warn('Earth imagery unavailable; drawing without the globe', error);
    return undefined;
  }
}

function filmLayers(reel: QuakeReel, textures: EarthTextures | undefined): Layer[] {
  const shot = (f: Frame) => shotAt(reel, f.time);
  return [
    (f: Frame) => f.clear(INK),
    (f: Frame) => drawStars(f, 0.55 + 0.45 * f.tween(0.1, 0.9)),
    earth({
      day: textures?.day,
      night: textures?.night,
      center: (f: Frame) => [shot(f).lon, shot(f).lat],
      radius: (f: Frame) => radiusAt(f.time),
      x: CX,
      y: CY,
      tilt: ROLL,
      sun: (f: Frame) => [shot(f).sunLon, shot(f).sunLat],
      alpha: (f: Frame) => 0.78 + 0.22 * f.tween(0, 1.0, easeOutQuad),
      nightGain: 1.05,
      bloom: 0.3,
    }),
    (f: Frame) => {
      if (f.time >= cues.sweep - 0.02) {
        drawBeats(f, viewOf(f, shot(f)), reel.beats);
      }
    },
    [cues.intro, cues.sweep - 0.6, (f: Frame) => drawTitle(f, shot(f)), [0.3, 0.5]],
    [cues.sweep + 0.12, cues.outro - 0.4, (f: Frame) => drawClock(f, shot(f)), [0.45, 0.4]],
    [cues.sweep, cues.top + 0.65, (f: Frame) => drawLedger(f, shot(f)), [0.4, 0.4]],
    [cues.top + 1.2, cues.outro, (f: Frame) => drawHighlight(f, shot(f)), [0.3, 0.35]],
    [cues.outro + 0.1, END, (f: Frame) => drawOutro(f, shot(f)), [0.5, 0]],
    [END - 0.5, END, (f: Frame) => f.rect([0, 0, W, H], { fill: INK }), [0.5, 0]],
  ];
}

export default defineScene({
  name: 'quake-film',
  data: { quakes, earth: () => loadEarth(import.meta.url) },
  build: ({ quakes: rows, earth: textures }) =>
    video({
      design: printDesign,
      name: 'quake-film',
      width: W,
      height: H,
      fps: FPS,
      markers: cues,
      duration: END,
      theme: { background: INK, foreground: PAPER, accent: AMBER },
      look: filmLook(),
      holds: [
        [cues.title, ['sweep', 0.15]],
        [['top', 1.8], END],
      ],
      render: filmLayers(buildReel(rows, cues.sweep, cues.top), textures),
    }),
});
