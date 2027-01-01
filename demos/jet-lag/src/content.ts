/** @layout Jet Lag demo content: routes, pins, radius ring, penalty stamp, challenge card and shop */

import type {
  GeoJSONFeatureCollection,
  JetlagContent,
  JetlagDestinationContent,
  JetlagPinContent,
  JetlagRadiusContent,
  JetlagRouteContent,
  JetlagShopContent,
} from '@video/renderer';

const routes: JetlagRouteContent[] = [
  {
    id: 'red',
    colour: 'accent',
    points: [
      [2.4, 50.9],
      [3.1, 51.05],
      [3.7, 51.2],
      [4.2, 51.3],
      [4.8, 51.6],
      [5.4, 51.9],
    ],
    dashed: true,
    start: 'routes',
    end: 'pins',
  },
  {
    id: 'blue',
    colour: 'route',
    points: [
      [3.0, 50.2],
      [3.8, 50.4],
      [4.5, 50.7],
      [5.1, 50.6],
      [5.8, 50.6],
    ],
    dashed: true,
    start: 'routes',
    end: 'pins',
  },
  {
    id: 'gold',
    colour: 'emphasis',
    points: [
      [2.6, 49.9],
      [3.3, 50.3],
      [3.9, 50.8],
      [4.4, 51.1],
      [4.8, 51.2],
    ],
    dashed: true,
    start: 'routes',
    end: 'pins',
  },
];

const pins: JetlagPinContent[] = [
  { at: [4.2, 51.3], colour: 'accent', initials: 'JM', ribbon: 'RUNNER', appearAt: 'pins' },
  { at: [5.0, 50.9], colour: 'route', initials: 'AL', ribbon: 'CHASERS', appearAt: 'pins' },
  { at: [3.4, 50.6], colour: 'highlight', initials: 'KT', ribbon: 'RUNNER', appearAt: 'pins' },
];

const destinations: JetlagDestinationContent[] = [
  { at: [5.4, 51.9], colour: 'accent', label: 'Lille', appearAt: 'pins' },
  { at: [5.8, 50.6], colour: 'route', label: 'Namur', appearAt: 'pins' },
  { at: [4.8, 51.2], colour: 'emphasis', label: 'Den Haag', appearAt: 'pins' },
];

const radius: JetlagRadiusContent = {
  at: [4.2, 51.3],
  colour: 'accent',
  sectors: [
    { colour: 'accent', from: 0.0, to: 0.32 },
    { colour: 'route', from: 0.32, to: 0.55 },
    { colour: 'emphasis', from: 0.55, to: 0.72 },
    { colour: 'highlight', from: 0.72, to: 0.88 },
  ],
  icons: ['train', 'bus', 'tram', 'plane', 'ferry', 'bike'],
  from: 'radius',
  to: 'card',
};

const shop: JetlagShopContent = {
  title: 'The Shop',
  from: 'shop',
  to: 'close',
  columns: [
    {
      heading: 'TRAVEL',
      colour: 'accent',
      rows: [
        { icon: 'train', label: '1 minute travel', cost: '25 coins' },
        { icon: 'plane', label: '1 minute travel', cost: '100 coins' },
      ],
    },
    {
      heading: 'POWERUPS',
      colour: 'route',
      rows: [
        { icon: 'star', label: 'Double value', cost: '250 coins' },
        { icon: 'bolt', label: 'Find out where', cost: '1,000 coins' },
      ],
    },
  ],
};

const card = {
  title: 'EAT AT THE WORST RESTAURANT',
  subtitle: 'TEAM RED · CHALLENGE',
  body: 'Using Trip Advisor, determine the worst-reviewed restaurant within 2 miles. It must have at least 10 reviews. Reward: 1,200',
  colour: 'accent' as const,
  at: 'card',
  duration: 2.0,
};

const stamp = {
  text: '30-MINUTE\nPENALTY',
  colour: 'accent' as const,
  at: 'caught',
  duration: 1.5,
};

export function jetlagContent(
  map: GeoJSONFeatureCollection,
  teams: GeoJSONFeatureCollection,
): JetlagContent {
  return {
    basemap: { data: map },
    regions: {
      data: teams,
      teams: { red: 'accent', blue: 'route', yellow: 'emphasis' },
      start: 'open',
      end: 'pins',
    },
    routes,
    pins,
    destinations,
    pulses: [{ at: [4.2, 51.3], colour: 'accent', from: 'pins', to: 'caught' }],
    radius,
    stamp,
    card,
    shop,
    scoreboard: { from: 'pins', valueAt: 'pins' },
  };
}
