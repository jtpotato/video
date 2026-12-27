import {
  cameraForBounds,
  type CameraKeyframe,
  drawCallout,
  drawGeoJSON,
  drawGraticule,
  drawMarker,
  drawRoute,
  easeInOutQuad,
  type Frame,
  locationToScreen,
  type LonLat,
  scene,
  stagger,
  tween,
  type VideoSpec,
} from '@video/renderer';

import timeline from '../timeline.json';
import { borders, countries } from './data/world.ts';

const viewport = { width: 1920, height: 1080 };
const route: LonLat[] = [
  [-0.1276, 51.5072], // London
  [2.3522, 48.8566], // Paris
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

const drawBaseMap = (frame: Frame) => {
  const { theme } = frame;
  frame.clear(theme.water);
  drawGraticule(frame, { step: 15, alpha: 0.45, labels: true });
  const highlight = tween(frame.time, frame.at('zoomEurope'), 1, easeInOutQuad);
  drawGeoJSON(frame, countries, {
    fill: theme.land,
    stroke: theme.border,
    lineWidth: 1.2,
    featureStyle: (feature) =>
      highlightedCountries.has(String(feature.id))
        ? { fill: '#2c4d7a', alpha: 0.7 + 0.3 * highlight }
        : undefined,
  });
  drawGeoJSON(frame, borders, { stroke: theme.border, lineWidth: 1.4, alpha: 0.8 });
};

const drawTitle = (frame: Frame) => {
  frame.text('Maps that move with your story', 90, 110, {
    fontSize: 68,
    align: 'left',
    fontWeight: 700,
    strokeColor: frame.theme.background,
    strokeWidth: 8,
  });
  frame.text('A custom @video/renderer demo', 94, 180, {
    fontSize: 32,
    align: 'left',
    color: frame.theme.muted,
  });
};

const drawRouteLayer = (frame: Frame) => {
  drawRoute(frame, {
    points: route,
    progress: tween(frame.time, frame.at('drawRoute'), 2.6, easeInOutQuad),
    color: frame.theme.accent,
    width: 7,
    head: true,
  });
};

const drawCities = (frame: Frame) => {
  cities.forEach((city, index) => {
    const progress = stagger(frame.time, {
      index,
      start: frame.at('showCities'),
      step: 0.5,
      duration: 0.6,
    });
    if (progress <= 0) {
      return;
    }
    drawMarker(frame, {
      location: city.location,
      label: city.name,
      color: city.color,
      alpha: progress,
      pulse: (frame.time * 0.55 + index * 0.33) % 1,
    });
  });
};

const drawCalloutLayer = (frame: Frame) => {
  drawCallout(frame, {
    at: locationToScreen(route[1]!, frame),
    text: 'Animated route + screen-space labels',
    offset: [260, -180],
  });
};

export const video: VideoSpec = {
  name: 'map-starter',
  width: viewport.width,
  height: viewport.height,
  fps: 60,
  duration: 12,
  markers: timeline,
  camera: cameraTrack,
  theme: {
    background: '#081122',
    water: '#0b1a33',
    land: '#1e3154',
    border: '#43618f',
    accent: '#58d5ff',
  },
  render: [
    drawBaseMap,
    scene({ in: 0.2, fadeIn: 0.8, out: timeline.zoomEurope + 0.6, fadeOut: 0.7 }, drawTitle),
    scene({ in: 'drawRoute', fadeIn: 0.4, out: 'outro', fadeOut: 0.8 }, drawRouteLayer),
    scene({ in: timeline.showCities - 0.1, fadeIn: 0.3, out: 'outro', fadeOut: 0.8 }, drawCities),
    scene(
      { in: timeline.drawRoute + 2.4, fadeIn: 0.6, out: 'outro', fadeOut: 0.8 },
      drawCalloutLayer,
    ),
  ],
};

export default video;
