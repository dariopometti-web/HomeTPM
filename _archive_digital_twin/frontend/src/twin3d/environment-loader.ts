/**
 * Environment Loader — Twin V2 Block B (PBR / Material Pipeline).
 *
 * WHAT:
 *   Bundled HDR (Poly Haven `studio_small_09` @ 512×256, ~403 KB, CC0)
 *   loaded via THREE.RGBELoader → PMREMGenerator → cached envMap.
 *
 * WHY:
 *   1. Chromatically neutral (imbalance 0.026): non altera i colori GLB Meshy
 *      → preserva materiali/tinte/roughness originali.
 *   2. Moderate dynamic range (lum_max 433, mean 0.71): produce highlight
 *      speculari puliti su metalli/vetri senza noise, senza clipping.
 *   3. Fits in <500 KB bundle budget mobile → nessun impatto startup.
 *
 * CONTRACT:
 *   • `loadHDREnvironment(renderer)` deve essere chiamato UNA volta per
 *     WebGLRenderer, dopo `applyRendererQuality`. Ritorna `Promise<Texture>`
 *     con la PMREM env map pronta per `material.envMap = tex`.
 *   • Il PMREM è cached per-renderer (WeakMap) — chiamate multiple non
 *     rifanno il bake.
 *   • Su fallimento (rete/parse) → fallback a `RoomEnvironment` sintetico
 *     (mantiene la scena renderizzabile ma con qualità PBR ridotta).
 *
 * NON MUTA:
 *   • `scene.environment` (evita shader-compile storm su expo-gl — vedi
 *     regression audit iter 55).
 *   • Nessuna proprietà del GLB (colore/roughness intatti — Charter).
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports, global-require */
import * as THREE from 'three';
import { Asset } from 'expo-asset';
import { ck } from './twin-checkpoints';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const HDR_ASSET_ID: number = require('@/assets/hdr/studio_neutral_512.hdr');

/**
 * Recommended env-map intensity per Charter HomeTPM (Block B):
 * 0.15–0.20. Moderata perché i GLB Meshy hanno già baked-in lighting.
 * Alzare oltre 0.25 satura i metalli, sotto 0.10 rende opachi i vetri.
 */
export const RECOMMENDED_ENV_INTENSITY = 0.18;

// Cache PMREM env per renderer instance (WeakMap prevents leaks)
const envCache = new WeakMap<any, THREE.Texture>();
// Track in-flight loads to prevent duplicate PMREM bakes if called reentrantly
const inFlight = new WeakMap<any, Promise<THREE.Texture>>();

/**
 * Load & PMREM-bake the bundled HDR. Idempotent per-renderer.
 * Fails softly to `RoomEnvironment` (procedural) if the HDR fetch fails.
 */
export function loadHDREnvironment(renderer: any): Promise<THREE.Texture> {
  const cached = envCache.get(renderer);
  if (cached) {
    ck('envLoader:cache-hit');
    return Promise.resolve(cached);
  }
  const pending = inFlight.get(renderer);
  if (pending) return pending;

  const p = (async (): Promise<THREE.Texture> => {
    ck('envLoader:load-start');
    const { PMREMGenerator } = require('three');
    const { RGBELoader } = require('three/examples/jsm/loaders/RGBELoader.js');

    let envTex: THREE.Texture;
    try {
      // Resolve bundled HDR to a file:// URI usable by RGBELoader
      const asset = Asset.fromModule(HDR_ASSET_ID);
      // NOTE: expo bundles resolve `.uri` synchronously post-metro; we still
      // call downloadAsync() to guarantee `localUri` on native (safe no-op on web).
      if (!asset.localUri) {
        await asset.downloadAsync();
      }
      const uri = asset.localUri || asset.uri;
      ck('envLoader:asset-ready', { size: asset.width ?? 'n/a' });

      const rgbe = new RGBELoader();
      // Radiance is a float-radiance format; keep default (HalfFloatType).
      const hdrTex: THREE.Texture = await new Promise((resolve, reject) => {
        rgbe.load(
          uri,
          (t: THREE.Texture) => resolve(t),
          undefined,
          (err: any) => reject(err),
        );
      });

      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      envTex = pmrem.fromEquirectangular(hdrTex).texture;
      pmrem.dispose();
      hdrTex.dispose();
      ck('envLoader:hdr-baked');
    } catch (err) {
      // Fallback: RoomEnvironment (procedural) — keeps PBR functional.
      console.warn('[TwinV2] HDR bake failed, fallback to RoomEnvironment:', (err as Error)?.message);
      ck('envLoader:hdr-failed-fallback', { message: (err as Error)?.message });
      const { PMREMGenerator: PMREM2 } = require('three');
      const { RoomEnvironment } = require('three/examples/jsm/environments/RoomEnvironment.js');
      const pmrem = new PMREM2(renderer);
      const room = pmrem.fromScene(new RoomEnvironment(), 0.04);
      envTex = room.texture;
      pmrem.dispose();
    }

    envCache.set(renderer, envTex);
    inFlight.delete(renderer);
    return envTex;
  })();

  inFlight.set(renderer, p);
  return p;
}

/**
 * Apply a PRE-LOADED envMap to a scene root, with SELECTIVE intensity:
 * • Materials with `envMapIntensity` field (MeshStandard/Physical) → assigned
 * • Metal-like materials (metalness > 0.6) → +20% intensity for cleaner reflections
 * • Preserves baseColor/roughness/metalness/textures (Charter).
 */
export function applyEnvMapToScene(
  root: THREE.Object3D,
  envMap: THREE.Texture,
  baseIntensity = RECOMMENDED_ENV_INTENSITY,
): { meshes: number; applied: number } {
  let meshes = 0;
  let applied = 0;
  root.traverse((o: any) => {
    if (!o.isMesh || !o.material) return;
    meshes++;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if ((m as any).envMapIntensity === undefined) continue;
      (m as any).envMap = envMap;
      const metalness = (m as any).metalness ?? 0;
      // Boost slightly on metals so speculars stay lively at low base intensity.
      const boost = metalness > 0.6 ? 1.2 : metalness > 0.3 ? 1.05 : 1.0;
      (m as any).envMapIntensity = baseIntensity * boost;
      (m as any).needsUpdate = false; // don't force recompile — envMap swap is safe
      applied++;
    }
  });
  return { meshes, applied };
}
