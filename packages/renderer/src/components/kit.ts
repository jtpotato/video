/** @layout Component kit: design-bound factories returning draw layers for each component */

import type { Draw } from '../core/scene.ts';
import type { DesignSystem } from '../design/types.ts';
import { creditLine, type CreditLineProps } from './credit-line.ts';
import { featuredCallout, type FeaturedCalloutProps } from './featured-callout.ts';
import { legendCard, type LegendCardProps } from './legend-card.ts';
import { marker, type MarkerProps } from './marker.ts';
import { pillStrip, type PillStripProps } from './pill-strip.ts';
import { pin, type PinProps } from './pin.ts';
import { placeLabel, type PlaceLabelProps } from './place-label.ts';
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
}

function bind<Props>(design: DesignSystem, component: Component<Props>): (props: Props) => Draw {
  return (props) => (frame) => {
    const footprint = component({ frame, design }, props);
    if (footprint !== undefined) {
      frame.recordFootprint(footprint);
    }
  };
}

export function componentsFor(design: DesignSystem): ComponentKit {
  return {
    pillStrip: bind(design, pillStrip),
    featuredCallout: bind(design, featuredCallout),
    placeLabel: bind(design, placeLabel),
    stationChip: bind(design, stationChip),
    stationMarker: bind(design, stationMarker),
    creditLine: bind(design, creditLine),
    titleBlock: bind(design, titleBlock),
    legendCard: bind(design, legendCard),
    pin: bind(design, pin),
    track: bind(design, track),
    marker: bind(design, marker),
    tick: bind(design, tick),
    surveyGrid: bind(design, surveyGrid),
    textLabel: bind(design, textLabel),
  };
}
