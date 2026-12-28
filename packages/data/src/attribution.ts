/**
 * @layout Attribution metadata attached to every @video/data loader result
 *
 * Loaders return their data with an `attribution` list of upstream credits, so
 * projects render source credits straight from the loaded data.
 */

/** Credit for one upstream data source. */
export interface Attribution {
  /** Credit text to display, e.g. `Geology: KIGAM 1:50,000 digital geologic map`. */
  text: string;
  /** Source page to link the credit to. */
  url?: string;
  /** Licence label, e.g. `CC BY-NC` or `ODbL 1.0`. */
  licence?: string;
}

/** Loaded data with the upstream credits that must be shown alongside it. */
export type WithAttribution<T> = T & {
  /** Upstream source credits for this data. */
  attribution: Attribution[];
};

/**
 * Attach upstream credits to loaded data without mutating it.
 *
 * @param data Data returned by a loader.
 * @param attribution Credits for the data's upstream sources.
 */
export function withAttribution<T extends object>(
  data: T,
  attribution: Attribution[],
): WithAttribution<T> {
  return { ...data, attribution };
}
