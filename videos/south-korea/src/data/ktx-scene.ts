/** @layout Lazy KTX scene data loader: route, world, city/region basemaps, and optional terrain */

import {
  type BBox,
  dataDir,
  dataFile,
  type GeoJSONFeatureCollection,
  loadOsmBasemaps,
  loadTerrain,
  loadWorldMap,
  type OsmLayer,
  type TerrainGrid,
  type WithAttribution,
  type WorldMap,
} from '@video/data';

import { type KtxData, loadKtxData } from './ktx.ts';

/** OSM layers requested for the Seoul and Busan detail basemaps. */
export const KTX_DETAIL_LAYERS: readonly OsmLayer[] = [
  'ocean',
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];

/** OSM layers requested for the regional basemaps. */
export const KTX_REGION_LAYERS: readonly OsmLayer[] = ['ocean', 'green', 'water', 'road_major'];

/** Geographic bounds for the KTX detail basemaps, regional basemaps, and terrain grid. */
export const KTX_BBOX = {
  seoul: [126.93, 37.52, 127.02, 37.58],
  busan: [129.0, 35.08, 129.1, 35.15],
  seoulRegion: [126.25, 36.96, 127.55, 37.69],
  busanRegion: [128.48, 34.99, 129.78, 35.75],
  terrain: [126.2, 34.85, 129.8, 37.85],
} as const satisfies Record<string, BBox>;

/** All data the KTX scene loads: route, world map, four basemaps, and optional terrain. */
export interface KtxSceneData {
  ktx: KtxData;
  world: WithAttribution<WorldMap>;
  seoulBasemap: WithAttribution<GeoJSONFeatureCollection>;
  busanBasemap: WithAttribution<GeoJSONFeatureCollection>;
  seoulRegion: WithAttribution<GeoJSONFeatureCollection>;
  busanRegion: WithAttribution<GeoJSONFeatureCollection>;
  terrain?: WithAttribution<TerrainGrid>;
}

async function loadOptionalTerrain(): Promise<WithAttribution<TerrainGrid> | undefined> {
  try {
    return await loadTerrain(KTX_BBOX.terrain, {
      cache: dataFile('ktx-terrain.json', import.meta.url),
      zoom: 9,
      size: 512,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`KTX terrain backdrop unavailable, continuing without it: ${message}`);
    return undefined;
  }
}

function basemapRequests() {
  return {
    seoul: {
      bbox: KTX_BBOX.seoul,
      layers: KTX_DETAIL_LAYERS,
      simplify: true,
      file: 'ktx-seoul-basemap.json',
    },
    busan: {
      bbox: KTX_BBOX.busan,
      layers: KTX_DETAIL_LAYERS,
      simplify: true,
      file: 'ktx-busan-basemap.json',
    },
    seoulRegion: {
      bbox: KTX_BBOX.seoulRegion,
      layers: KTX_REGION_LAYERS,
      simplify: true,
      file: 'ktx-seoul-region.json',
    },
    busanRegion: {
      bbox: KTX_BBOX.busanRegion,
      layers: KTX_REGION_LAYERS,
      simplify: true,
      file: 'ktx-busan-region.json',
    },
  };
}

/** Load all KTX scene data in parallel, reusing the existing local cache filenames. */
export async function loadKtxSceneData(): Promise<KtxSceneData> {
  const [ktx, world, basemaps, terrain] = await Promise.all([
    loadKtxData(),
    loadWorldMap({ resolution: '50m' }),
    loadOsmBasemaps(basemapRequests(), { dir: dataDir(import.meta.url) }),
    loadOptionalTerrain(),
  ]);
  return {
    ktx,
    world,
    seoulBasemap: basemaps.seoul,
    busanBasemap: basemaps.busan,
    seoulRegion: basemaps.seoulRegion,
    busanRegion: basemaps.busanRegion,
    terrain,
  };
}
