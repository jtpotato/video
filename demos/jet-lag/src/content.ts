/** @layout Jet Lag demo content: Kansai race routes, pins, radius ring, challenge card and shop */

import type {
  GeoJSONFeatureCollection,
  JetlagContent,
  JetlagDestinationContent,
  JetlagPinContent,
  JetlagRadiusContent,
  JetlagRouteContent,
  JetlagShopContent,
} from '@video/renderer';

import { places, TEAM_COLOURS } from './map.ts';

const TAKATSUKI: [number, number] = [135.6185, 34.846];

const routes: JetlagRouteContent[] = [
  {
    id: 'red',
    colour: 'accent',
    points: [
      [135.5023, 34.6937],
      [135.568, 34.816],
      [135.6185, 34.846],
      [135.58, 35.02],
      [135.7681, 35.0116],
    ],
    dashed: true,
    start: 0.55,
    end: 2.15,
  },
  {
    id: 'blue',
    colour: 'route',
    points: [
      [135.8048, 34.6851],
      [135.7997, 34.8844],
      [135.7681, 35.0116],
    ],
    dashed: true,
    start: 0.35,
    end: 1.6,
  },
  {
    id: 'gold',
    colour: 'emphasis',
    points: [
      [135.1955, 34.6901],
      [135.34, 34.738],
      [135.415, 34.733],
      [135.5023, 34.6937],
      [135.649, 34.813],
      [135.7681, 35.0116],
    ],
    dashed: true,
    start: 0.3,
    end: 1.9,
  },
];

const pins: JetlagPinContent[] = [
  { at: TAKATSUKI, colour: 'accent', initials: 'JM', ribbon: 'RUNNER', appearAt: 1.5 },
  { at: [135.7997, 34.8844], colour: 'route', initials: 'AL', ribbon: 'CHASERS', appearAt: 1.05 },
  { at: [135.34, 34.738], colour: 'highlight', initials: 'KT', ribbon: 'RUNNER', appearAt: 0.7 },
];

const destinations: JetlagDestinationContent[] = [
  { at: [135.7681, 35.0116], colour: 'accent', label: 'Kyoto', appearAt: 2.2 },
  { at: [135.5023, 34.6937], colour: 'route', label: 'Osaka', appearAt: 1.6 },
  { at: [135.1955, 34.6901], colour: 'emphasis', label: 'Kobe', appearAt: 1.0 },
];

const radius: JetlagRadiusContent = {
  at: TAKATSUKI,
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
      colour: 'accent',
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

export function jetlagContent(
  map: GeoJSONFeatureCollection,
  teams: GeoJSONFeatureCollection,
): JetlagContent {
  return {
    basemap: { data: map },
    regions: {
      data: teams,
      teams: TEAM_COLOURS,
      start: 'open',
      end: 'pins',
    },
    routes,
    pins,
    destinations,
    places,
    pulses: [{ at: TAKATSUKI, colour: 'accent', from: 1.5, to: 'radius' }],
    radius,
    card,
    shop,
    scoreboard: { from: 1.2, valueAt: 1.2 },
  };
}
