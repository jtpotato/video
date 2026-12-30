/** @layout Geographic bounds normalization shared by data loaders and the CLI */

import { type GeoBounds, validateGeoBounds } from '@video/renderer';

/** Canonical 4-number bounds tuple `[west, south, east, north]`. */
export type BBoxTuple = readonly [west: number, south: number, east: number, north: number];

/**
 * Validate geographic bounds (tuple or object, ignoring padding) and return the
 * canonical 4-number tuple used by cache metadata and upstream queries.
 *
 * @param bounds Geographic bounds in degrees.
 * @param owner Optional owner name shown in error messages.
 */
export function validatedBBox(bounds: GeoBounds, owner?: string): BBoxTuple {
  const box = validateGeoBounds(bounds, owner);
  return [box.west, box.south, box.east, box.north];
}

/**
 * Validate OSM geographic bounds, additionally checking longitude/latitude ranges.
 *
 * @param bounds Geographic bounds in degrees.
 * @param owner Optional owner name shown in error messages.
 */
export function osmBBox(bounds: GeoBounds, owner?: string): BBoxTuple {
  const tuple = validatedBBox(bounds, owner);
  const [west, south, east, north] = tuple;
  if (west < -180 || east > 180 || south < -90 || north > 90) {
    throw new Error(`Invalid bbox [${tuple.join(', ')}]: coordinates out of range`);
  }
  return tuple;
}
