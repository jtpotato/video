/** @layout Fetches the NASA Black Marble VIIRS night-lights mosaic into the demo data cache */

import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const BLUE_MARBLE_SOURCE =
  'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0' +
  '&LAYERS=VIIRS_Black_Marble&FORMAT=image/png&TRANSPARENT=TRUE&TIME=2016-01-01' +
  '&WIDTH=8192&HEIGHT=4096&CRS=EPSG:4326&BBOX=-90,-180,90,180';

const target = fileURLToPath(new URL('../src/data/black-marble.png', import.meta.url));

if (existsSync(target)) {
  console.log(`cached  night-lights  ${target}`);
} else {
  await mkdir(dirname(target), { recursive: true });
  console.log('fetching night-lights  NASA GIBS VIIRS Black Marble');
  const response = await fetch(BLUE_MARBLE_SOURCE);
  if (!response.ok) {
    throw new Error(`Night-lights fetch failed with HTTP ${response.status}`);
  }
  const bytes = await response.arrayBuffer();
  await Bun.write(target, bytes);
  console.log(`fetched night-lights  ${bytes.byteLength}B  ${target}`);
}
