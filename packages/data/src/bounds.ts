/** @layout Geographic bounds normalization shared by data loaders and the CLI */

import { type GeoBounds, validateGeoBounds } from '@video/renderer';

export type BBoxTuple = readonly [west: number, south: number, east: number, north: number];

export function validatedBBox(bounds: GeoBounds, owner?: string): BBoxTuple {
  const box = validateGeoBounds(bounds, owner);
  return [box.west, box.south, box.east, box.north];
}

export function osmBBox(bounds: GeoBounds, owner?: string): BBoxTuple {
  const tuple = validatedBBox(bounds, owner);
  const [west, south, east, north] = tuple;
  if (west < -180 || east > 180 || south < -90 || north > 90) {
    throw new Error(`Invalid bbox [${tuple.join(', ')}]: coordinates out of range`);
  }
  return tuple;
}
