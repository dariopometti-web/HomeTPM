/**
 * Asset preloader — risolve i require() Metro in URI locali usabili da GLTFLoader.
 * Cache in-memory: preload lazy on-demand (per stanza o per casa).
 */
import { Asset } from 'expo-asset';
import { ASSET_MODULES } from './asset-registry';

const uriCache: Record<string, string> = {};

export async function preloadAssetById(assetId: string): Promise<string> {
  if (uriCache[assetId]) return uriCache[assetId];
  const mod = ASSET_MODULES[assetId];
  if (mod == null) throw new Error(`Asset not found in registry: ${assetId}`);
  const a = Asset.fromModule(mod);
  if (!a.localUri) await a.downloadAsync();
  const uri = a.localUri || a.uri;
  uriCache[assetId] = uri;
  return uri;
}

export async function preloadAssets(assetIds: string[]): Promise<Record<string, string>> {
  const unique = Array.from(new Set(assetIds));
  const results = await Promise.all(
    unique.map(async (id) => [id, await preloadAssetById(id)] as const)
  );
  const out: Record<string, string> = {};
  for (const [id, uri] of results) out[id] = uri;
  return out;
}

export function getCachedUri(assetId: string): string | undefined {
  return uriCache[assetId];
}
