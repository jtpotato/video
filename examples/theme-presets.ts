/** @layout Example: mapStylePresets palettes and mixTheme interpolation */

import {
  createTheme,
  type Frame,
  mapStylePresets,
  mixTheme,
  type Theme,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Theme presets and blending';
export const summary = 'mapStylePresets style every basemap layer; mixTheme blends between looks.';

const cues = timeline({ intro: 0, blend: 0, outro: 3.2 });

function drawSwatches(f: Frame, theme: Theme): void {
  Object.entries(mapStylePresets).forEach(([name, preset], index) => {
    const swatch = createTheme(preset);
    const x = 60 + index * 168;
    f.rect([x, 390, 144, 90], { fill: swatch.background, stroke: swatch.accent, width: 2 });
    f.rect([x + 12, 404, 120, 30], { fill: swatch.land });
    f.circle([x + 120, 458], 10, swatch.accent);
    f.text(name, x + 72, 500, { size: 20, align: 'center', color: theme.foreground });
  });
}

export default video({
  name: 'theme-presets',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  theme: mapStylePresets.midnight,
  render: [
    (f) => {
      const blend = f.tween('blend', 2.8);
      const theme = mixTheme(mapStylePresets.midnight, mapStylePresets.neon, blend);
      f.clear(theme.background);
      f.rect([60, 120, 840, 200], { fill: theme.water });
      f.rect([60, 180, 840, 140], { fill: theme.land, stroke: theme.border, width: 2 });
      f.text('midnight → neon', 480, 100, {
        size: 48,
        align: 'center',
        weight: 700,
        color: theme.foreground,
      });
      f.text(`blend ${blend.toFixed(2)}`, 480, 340, {
        size: 24,
        align: 'center',
        color: theme.accent,
      });
      drawSwatches(f, theme);
    },
  ],
});
