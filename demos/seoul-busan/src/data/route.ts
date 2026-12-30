/** @layout Demo datasets: Gyeongbu KTX route and Natural Earth land for the corridor map */

import { datasets } from '@video/data';

const data = datasets(import.meta.url);

export const route = data.osmRoute({ relation: 11214334 });
export const world = data.worldMap({ resolution: '50m' });
