/**
 * Renderer Quality — Twin V2 (Block B, PBR pipeline).
 *
 * PIPELINE (post-Charter refactor):
 *   1. `applyRendererQuality(gl, scene)` — sincrono:
 *      - tone mapping ACESFilmic, exposure 1.0
 *      - outputColorSpace = SRGBColorSpace
 *      - physicallyCorrectLights on
 *      - shadow map disabled su native (retina saturation avoided)
 *      NON tocca `scene.environment` (evita shader storm su expo-gl).
 *
 *   2. `applyHDREnvironment(gl, root)` — async (chiamato durante warming):
 *      - Carica il bundled HDR (Poly Haven neutral 512, ~400KB)
 *      - PMREM bake una sola volta, cache per-renderer
 *      - Applica envMap SELETTIVA (intensity 0.18) ai materiali GLB
 *        senza toccare colore/roughness/metalness/mappe (Charter).
 *
 *   3. `enhanceGLBMaterials(scene)` — sincrono, per-GLB:
 *      - Anisotropy sulle texture (16× su web, 8× su native)
 *      - envMap uniforme se già disponibile in cache
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Platform } from 'react-native';
import * as THREE from 'three';
import { ck } from './twin-checkpoints';
import { loadHDREnvironment, applyEnvMapToScene, RECOMMENDED_ENV_INTENSITY } from './environment-loader';

const IBL_DISABLED = process.env.EXPO_PUBLIC_TWIN_V2_NO_IBL === '1';

// Cache PMREM env texture per renderer for enhanceGLBMaterials fallback path
const rendererEnvCache = new WeakMap<any, THREE.Texture>();

export function applyRendererQuality(gl: any, _scene: any) {
  ck('applyRendererQuality:start', { platform: Platform.OS });

  gl.toneMapping = (THREE as any).ACESFilmicToneMapping ?? THREE.NoToneMapping;
  gl.toneMappingExposure = 1.0;
  const srgb = (THREE as any).SRGBColorSpace;
  if (srgb) gl.outputColorSpace = srgb;
  gl.physicallyCorrectLights = true;

  const nativeSafeMode = Platform.OS !== 'web';
  gl.shadowMap.enabled = !nativeSafeMode;
  if (!nativeSafeMode) {
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.shadowMap.autoUpdate = true;
  }
  ck('applyRendererQuality:gl-tuning-done', { shadows: gl.shadowMap.enabled });
}

/**
 * WARMING helper: carica HDR, applica envMap alla scena root e ritorna la
 * texture PMREM per successivi apply su materiali che si aggiungeranno
 * (nuove stanze in edit mode). Da chiamare UNA volta post-mount.
 *
 * On IBL_DISABLED → no-op, ritorna null.
 */
export async function applyHDREnvironment(gl: any, root: THREE.Object3D): Promise<THREE.Texture | null> {
  if (IBL_DISABLED) {
    ck('applyHDREnvironment:disabled-by-flag');
    return null;
  }
  try {
    const envTex = await loadHDREnvironment(gl);
    rendererEnvCache.set(gl, envTex);
    const stats = applyEnvMapToScene(root, envTex, RECOMMENDED_ENV_INTENSITY);
    ck('applyHDREnvironment:applied', stats);
    return envTex;
  } catch (err) {
    console.warn('[TwinV2] applyHDREnvironment failed:', (err as Error)?.message);
    ck('applyHDREnvironment:error', { message: (err as Error)?.message });
    return null;
  }
}

/** Non muta baseColor / roughness / metalness (Charter). */
export function enhanceGLBMaterials(scene: any, opts: { anisotropy?: number; envMap?: THREE.Texture | null; envMapIntensity?: number } = {}) {
  const aniso = opts.anisotropy ?? (Platform.OS === 'web' ? 16 : 8);
  const env = opts.envMap ?? null;
  const envInt = opts.envMapIntensity ?? RECOMMENDED_ENV_INTENSITY;
  const nativeSafeMode = Platform.OS !== 'web';
  let meshCount = 0;
  let envAppliedCount = 0;

  scene.traverse((o: any) => {
    if (o.isMesh) {
      meshCount++;
      if (!nativeSafeMode) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
      const mat = o.material;
      if (!mat) return;
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) {
        if (env && (m as any).envMapIntensity !== undefined && !(m as any).envMap) {
          const metalness = (m as any).metalness ?? 0;
          const boost = metalness > 0.6 ? 1.2 : metalness > 0.3 ? 1.05 : 1.0;
          (m as any).envMap = env;
          (m as any).envMapIntensity = envInt * boost;
          envAppliedCount++;
        }
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
          const tex = (m as any)[key];
          if (tex && tex.anisotropy !== undefined) {
            tex.anisotropy = aniso;
            tex.needsUpdate = true;
          }
        }
      }
    }
  });
  ck('enhanceGLBMaterials:done', { meshCount, envAppliedCount, hasEnv: !!env });
}

/** Legge (se già caricata) la env texture per un renderer. */
export function getCachedEnvTexture(gl: any): THREE.Texture | null {
  return rendererEnvCache.get(gl) ?? null;
}
