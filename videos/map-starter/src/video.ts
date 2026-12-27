import {
  at,
  cameraForBounds,
  cameraKeyframes,
  drawCallout,
  drawGeoJSON,
  drawGraticule,
  drawMarker,
  drawRoute,
  locationToScreen,
  easeInOutQuad,
  fadeWindow,
  stagger,
  tween,
  type CameraKeyframe,
  type LonLat,
  type VideoSpec,
} from '@video/renderer';
import timeline from '../timeline.json';
import { borders, countries } from './data/world.ts';

const viewport = { width: 1920, height: 1080 };

const route: LonLat[] = [
  [-0.1276, 51.5072], // London
  [2.3522, 48.8566],  // Paris
  [12.4964, 41.9028], // Rome
];

const cities = [
  { name: 'London', location: route[0]!, color: '#58d5ff' },
  { name: 'Paris', location: route[1]!, color: '#ffcf5c' },
  { name: 'Rome', location: route[2]!, color: '#ff6b8b' },
];

const highlightedCountries = new Set(['826', '250', '380']); // UK, France, Italy

const cameraTrack: CameraKeyframe[] = [
  {
    at: 0,
    value: cameraForBounds({ west: -170, south: -60, east: 170, north: 75 }, viewport, 0.04),
  },
  {
    at: timeline.zoomEurope,
    value: cameraForBounds({ west: -15, south: 35, east: 25, north: 60 }, viewport, 0.12),
    ease: easeInOutQuad,
  },
  {
    at: timeline.drawRoute + 0.8,
    value: cameraForBounds({ west: -6, south: 38, east: 18, north: 55 }, viewport, 0.15),
    ease: easeInOutQuad,
  },
];

export const video: VideoSpec = {
  name: 'map-starter',
  width: viewport.width,
  height: viewport.height,
  fps: 60,
  duration: 12,
  markers: timeline,
  theme: {
    background: '#081122',
    water: '#0b1a33',
    land: '#1e3154',
    border: '#43618f',
    accent: '#58d5ff',
  },
  render(frame) {
    const t = frame.time;
    const camera = cameraKeyframes(t, cameraTrack);
    const { theme } = frame;

    frame.clear(theme.water);
    drawGraticule(frame, { camera, step: 15, alpha: 0.45, labels: true });

    const highlightAlpha = tween(t, timeline.zoomEurope, 1, easeInOutQuad);
    drawGeoJSON(frame, countries, {
      camera,
      fill: theme.land,
      stroke: theme.border,
      lineWidth: 1.2,
      featureStyle: feature =>
        highlightedCountries.has(String(feature.id))
          ? { fill: '#2c4d7a', alpha: 0.7 + 0.3 * highlightAlpha }
          : undefined,
    });
    drawGeoJSON(frame, borders, {
      camera,
      stroke: theme.border,
      lineWidth: 1.4,
      alpha: 0.8,
    });

    // Route reveal, synced to narration via timeline.json markers.
    const routeAlpha = fadeWindow(t, timeline.drawRoute, 0.4, timeline.outro, 0.8);
    drawRoute(frame, {
      camera,
      points: route,
      progress: tween(t, timeline.drawRoute, 2.6, easeInOutQuad),
      color: theme.accent,
      width: 7,
      head: true,
      alpha: routeAlpha,
    });

    cities.forEach((city, index) => {
      const progress = stagger(t, index, timeline.showCities, 0.5, 0.6);
      if (progress <= 0) return;
      drawMarker(frame, {
        camera,
        location: city.location,
        label: city.name,
        color: city.color,
        alpha: progress * fadeWindow(t, timeline.showCities - 0.1, 0.3, timeline.outro, 0.8),
        pulse: (t * 0.55 + index * 0.33) % 1,
      });
    });

    const titleAlpha = fadeWindow(t, 0.2, 0.8, timeline.zoomEurope + 0.6, 0.7);
    frame.withAlpha(titleAlpha, () => {
      frame.text('Maps that move with your story', 90, 110, {
        fontSize: 68,
        align: 'left',
        fontWeight: 700,
        strokeColor: theme.background,
        strokeWidth: 8,
      });
      frame.text('A custom @video/renderer demo', 94, 180, {
        fontSize: 32,
        align: 'left',
        color: theme.muted,
      });
    });

    const calloutAlpha = fadeWindow(t, timeline.drawRoute + 2.4, 0.6, timeline.outro, 0.8);
    if (calloutAlpha > 0) {
      drawCallout(frame, {
        at: locationToScreen(route[1]!, frame, camera),
        text: 'Animated route + screen-space labels',
        offset: [260, -180],
        alpha: calloutAlpha,
      });
    }
  },
};

export default video;
