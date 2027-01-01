/** @layout Credit line component: design-bound attribution text with optional plate */

import type { AttributionOptions } from '../draw/attribution.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { SlotName } from '../scene/slots.ts';
import type { Component } from './types.ts';

export interface CreditLineProps {
  readonly text?: string;
  readonly licence?: string;
  readonly slot?: SlotName;
  readonly options?: AttributionOptions;
}

export const creditLine: Component<CreditLineProps> = ({ frame, design }, props) => {
  if (props.text !== undefined) {
    frame.credit({
      text: props.text,
      ...(props.licence === undefined ? {} : { licence: props.licence }),
    });
  }
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    footprint = frame.drawCredits({
      fontSize: design.type.role.credit.fontSize,
      color: design.colour.role.credit,
      ...(props.slot === undefined ? {} : { slot: props.slot }),
      ...props.options,
    });
  });
  return footprint;
};
