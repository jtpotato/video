/** @layout Map-starter demo design: dark navy world map with cyan route and city accents */

import { defineDesignSystem, printDesign } from '@video/renderer';

export const design = defineDesignSystem({
  ...printDesign,
  name: 'map-starter',
  colour: {
    primitive: {
      ...printDesign.colour.primitive,
      background: '#081122',
      water: '#0b1a33',
      land: '#1e3154',
      border: '#43618f',
      accent: '#58d5ff',
      highlight: '#2c4d7a',
    },
    role: {
      ...printDesign.colour.role,
      canvas: '#081122',
      ink: '#58d5ff',
      muted: '#9fb4d4',
      accent: '#58d5ff',
      emphasis: '#ffcf5c',
      route: '#58d5ff',
      highlight: '#2c4d7a',
      line: { accent: '#58d5ff', highlight: '#2c4d7a', city2: '#ffcf5c', city3: '#ff6b8b' },
      land: '#1e3154',
      water: '#0b1a33',
      border: '#43618f',
      grid: '#1b2d4d',
      plate: '#0f1e38',
      credit: '#9fb4d4',
    },
  },
  map: {
    variant: 'dark',
    flavour: 'digital',
    styles: { ...printDesign.map.styles, ocean: { fill: '#0b1a33' } },
  },
  components: {
    ...printDesign.components,
    route: { width: 7 },
    geo: { borderWidth: 1.2, strokeWidth: 1.4 },
  },
  chart: {
    ...printDesign.chart,
    categorical: ['#58d5ff', '#ffcf5c', '#ff6b8b'],
  },
});
