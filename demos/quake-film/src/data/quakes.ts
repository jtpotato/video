/** @layout Declared USGS earthquake dataset for the quake-film demo */

import { datasets } from '@video/data';

export const quakes = datasets(import.meta.url).earthquakes({ window: 'month', minMagnitude: 4.5 });
