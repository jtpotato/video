/** @layout Declared USGS earthquake dataset for the quake-pulse demo */

import { datasets } from '@video/data';

export const quakes = datasets(import.meta.url).earthquakes({ window: 'month', minMagnitude: 4.5 });
