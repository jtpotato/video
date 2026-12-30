/** Synthetic test fixture for the map-starter scene (bundled world-atlas; not a data cache). */

import { loadWorldMap } from '@video/data';

export const mapStarterFixtures = {
  world: await loadWorldMap(),
};
