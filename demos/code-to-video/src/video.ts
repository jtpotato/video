import { loadWorldMap, type WorldMap } from '@video/data';
/** @layout Demo: code-to-video — a snippet types itself out beside the frame it renders */
import {
  defineScene,
  easeInOutCubic,
  filmLook,
  type Frame,
  printDesign,
  video,
} from '@video/renderer';

import { drawChrome, drawEditor } from './editor.ts';
import { drawOutro, ENDCARD_HOLD_AT } from './endcard.ts';
import { drawMap } from './map.ts';
import {
  CAM_END,
  CAM_OUTRO,
  CAM_PLATE,
  CAM_WORLD,
  drawBackdrop,
  drawMapEdge,
  drawPanelBase,
  drawPanelRim,
  EDITOR,
  EDITOR_STOPS,
  PANEL_RADIUS,
  PREVIEW,
  PREVIEW_STOPS,
} from './stage.ts';
import { cues, DURATION, FPS, ramp } from './timeline.ts';

const LOOK = filmLook({
  bloomThreshold: 0.8,
  bloomIntensity: 0.024,
  halationThreshold: 0.75,
  halationIntensity: 0.05,
  halationSpread: 0.3,
  diffusion: 0.05,
  vignette: 0.16,
  grain: 0.024,
  grainChroma: 0.28,
  mtfSoftness: 0.45,
  printWarmth: 0.12,
  logContrast: 1.06,
  shutterAngle: 180,
});

interface StageMood {
  focus: number;
  chrome: number;
}

function drawPreview(f: Frame, world: WorldMap, mood: StageMood): void {
  f.withAlpha(mood.chrome, () => drawPanelBase(f, PREVIEW, PREVIEW_STOPS));
  f.withClip({ rect: [PREVIEW.x, PREVIEW.y, PREVIEW.w, PREVIEW.h], radius: PANEL_RADIUS }, () => {
    drawMap(f, world, mood.focus, mood.chrome);
    drawMapEdge(f, mood.chrome);
  });
  f.withAlpha(mood.chrome, () => drawPanelRim(f, PREVIEW));
}

function drawStage(f: Frame, world: WorldMap): void {
  const mood: StageMood = {
    focus: 1 - 0.48 * easeInOutCubic(ramp(f.time, cues.push, cues.plate - cues.push)),
    chrome: 1 - ramp(f.time, cues.outro, 0.45),
  };
  drawPreview(f, world, mood);
  f.withAlpha(mood.chrome, () => {
    drawPanelBase(f, EDITOR, EDITOR_STOPS);
    drawPanelRim(f, EDITOR);
    drawEditor(f, mood.focus);
    drawChrome(f);
  });
}

export default defineScene({
  name: 'code-to-video',
  data: { world: () => loadWorldMap({ resolution: '50m' }) },
  build: ({ world }) =>
    video({
      design: printDesign,
      name: 'code-to-video',
      width: 1920,
      height: 1080,
      fps: FPS,
      duration: DURATION,
      markers: cues,
      holds: [[ENDCARD_HOLD_AT, DURATION]],
      theme: { background: '#0b0b0e' },
      look: LOOK,
      camera: [
        [0, CAM_WORLD],
        ['push', CAM_WORLD],
        ['plate', CAM_PLATE],
        ['outro', CAM_OUTRO],
        [DURATION, CAM_END],
      ],
      render: [(f) => drawBackdrop(f), (f) => drawStage(f, world), (f) => drawOutro(f)],
    }),
});
