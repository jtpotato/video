/** @layout Loads world-atlas TopoJSON into countries and borders */

import type { GeoJSONFeatureCollection, GeoJSONGeometry } from '@video/renderer';
import { feature, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import world from 'world-atlas/countries-110m.json';

type WorldTopology = Topology<{
  countries: GeometryCollection<{ name: string }>;
  land: GeometryCollection;
}>;

const topology = world as unknown as WorldTopology;

export const countries = feature(
  topology,
  topology.objects.countries,
) as unknown as GeoJSONFeatureCollection;

/** Shared country borders without duplicate strokes. */
export const borders = mesh(topology, topology.objects.countries) as unknown as GeoJSONGeometry;
