/** @layout Component kit: design-bound factories returning draw layers for each component */

import type { Draw } from '../core/scene.ts';
import type { DesignSystem } from '../design/types.ts';
import { isCleanLayerRole, type LayoutFootprintRole } from '../scene/ledger.ts';
import { cardReveal, type CardRevealProps } from './card-reveal.ts';
import { creditLine, type CreditLineProps } from './credit-line.ts';
import { featuredCallout, type FeaturedCalloutProps } from './featured-callout.ts';
import {
  avatarPin,
  type AvatarPinProps,
  hexBadge,
  type HexBadgeProps,
  iconRow,
  type IconRowProps,
  radiusRing,
  type RadiusRingProps,
  shopStrip,
  type ShopStripProps,
} from './jetlag.ts';
import { legendCard, type LegendCardProps } from './legend-card.ts';
import { marker, type MarkerProps } from './marker.ts';
import { pillStrip, type PillStripProps } from './pill-strip.ts';
import { pin, type PinProps } from './pin.ts';
import { placeLabel, type PlaceLabelProps } from './place-label.ts';
import { pulseRing, type PulseRingProps } from './pulse-ring.ts';
import { scoreboard, type ScoreboardProps } from './scoreboard.ts';
import { scribbleLine, type ScribbleLineProps } from './scribble.ts';
import { stamp, type StampProps } from './stamp.ts';
import { stationChip, type StationChipProps } from './station-chip.ts';
import { stationMarker, type StationMarkerProps } from './station-marker.ts';
import { surveyGrid, type SurveyGridProps } from './survey-grid.ts';
import { textLabel, type TextLabelProps } from './text-label.ts';
import { tick, type TickProps } from './tick.ts';
import { titleBlock, type TitleBlockProps } from './title-block.ts';
import { track, type TrackProps } from './track.ts';
import type { Component } from './types.ts';

export interface ComponentKit {
  pillStrip(props: PillStripProps): Draw;
  featuredCallout(props: FeaturedCalloutProps): Draw;
  placeLabel(props: PlaceLabelProps): Draw;
  stationChip(props: StationChipProps): Draw;
  stationMarker(props: StationMarkerProps): Draw;
  creditLine(props: CreditLineProps): Draw;
  titleBlock(props: TitleBlockProps): Draw;
  legendCard(props: LegendCardProps): Draw;
  pin(props: PinProps): Draw;
  track(props: TrackProps): Draw;
  marker(props: MarkerProps): Draw;
  tick(props: TickProps): Draw;
  surveyGrid(props: SurveyGridProps): Draw;
  textLabel(props: TextLabelProps): Draw;
  pulseRing(props: PulseRingProps): Draw;
  stamp(props: StampProps): Draw;
  scoreboard(props: ScoreboardProps): Draw;
  cardReveal(props: CardRevealProps): Draw;
  scribbleLine(props: ScribbleLineProps): Draw;
  avatarPin(props: AvatarPinProps): Draw;
  hexBadge(props: HexBadgeProps): Draw;
  iconRow(props: IconRowProps): Draw;
  radiusRing(props: RadiusRingProps): Draw;
  shopStrip(props: ShopStripProps): Draw;
}

type ComponentRole = LayoutFootprintRole | 'grid';

function bind<Props>(
  design: DesignSystem,
  component: Component<Props>,
  role: ComponentRole,
  forceClean?: boolean,
): (props: Props) => Draw {
  const clean = forceClean ?? (role === 'grid' || isCleanLayerRole(role));
  return (props) => (frame) => {
    let footprint: ReturnType<Component<Props>>;
    if (clean) {
      frame.withCleanLayer(() => {
        footprint = component({ frame, design }, props);
      });
    } else {
      footprint = component({ frame, design }, props);
    }
    if (footprint !== undefined) {
      frame.recordFootprint(footprint);
    }
  };
}

export function componentsFor(design: DesignSystem): ComponentKit {
  return {
    pillStrip: bind(design, pillStrip, 'pill'),
    featuredCallout: bind(design, featuredCallout, 'callout'),
    placeLabel: bind(design, placeLabel, 'map-label'),
    stationChip: bind(design, stationChip, 'chip'),
    stationMarker: bind(design, stationMarker, 'marker'),
    creditLine: bind(design, creditLine, 'credit'),
    titleBlock: bind(design, titleBlock, 'title'),
    legendCard: bind(design, legendCard, 'legend'),
    pin: bind(design, pin, 'pin'),
    track: bind(design, track, 'map'),
    marker: bind(design, marker, 'marker'),
    tick: bind(design, tick, 'title'),
    surveyGrid: bind(design, surveyGrid, 'grid'),
    textLabel: bind(design, textLabel, 'map'),
    pulseRing: bind(design, pulseRing, 'marker'),
    stamp: bind(design, stamp, 'callout'),
    scoreboard: bind(design, scoreboard, 'legend'),
    cardReveal: bind(design, cardReveal, 'callout'),
    scribbleLine: bind(design, scribbleLine, 'other', true),
    avatarPin: bind(design, avatarPin, 'marker'),
    hexBadge: bind(design, hexBadge, 'marker'),
    iconRow: bind(design, iconRow, 'marker'),
    radiusRing: bind(design, radiusRing, 'marker'),
    shopStrip: bind(design, shopStrip, 'legend'),
  };
}
