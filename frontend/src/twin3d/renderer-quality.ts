/**
 * Renderer Quality Config — Twin V2 (viewport/DPR/materiali pass).
 *
 * CAMBIAMENTI CRITICI vs versione precedente:
 *   1. `scene.environment` NON è più impostato globalmente. Su expo-gl
 *      questo causava shader recompilation di TUTTI i MeshStandard/Physical
 *      con envMap=null (fallback su scene.environment) → shader storm dopo
 *      il mount → OOM/Jetsam kill.
 *   2. Al posto: `envMap` applicato UNIFORMEMENTE via `enhanceGLBMaterials`
 *      con `envMapIntensity=0.35` moderata. Nessuna selezione per
 *      metalness/roughness → NESSUN materiale ritoccato per contenuto.
 *   3. `baseColor`, `roughness`, `metalness` dei GLB rimangono INTATTI.
 *   4. Env texture PMREM è baked UNA volta per renderer (WeakMap).
 *
 * DPR: NON chiamato qui — gestito dai chiamanti con Platform.OS === 'web'.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Platform } from 'react-native';
import * as THREE from 'three';
import { ck } from './twin-checkpoints';

const IBL_DISABLED = process.env.EXPO_PUBLIC_TWIN_V2_NO_IBL === '1';

// Cache PMREM env per WebGLRenderer instance
const pmremEnvCache = new WeakMap<any, THREE.Texture>();
// Cache ultima env texture per esporla a enhanceGLBMaterials
let lastEnvTexture: THREE.Texture | null = null;

export function applyRendererQuality(gl: any, scene: any) {
  ck('applyRendererQuality:start', { platform: Platform.OS });

  gl.toneMapping = (THREE as any).ACESFilmicToneMapping ?? THREE.NoToneMapping;
  gl.toneMappingExposure = 1.0;
  const srgb = (THREE as any).SRGBColorSpace;
  if (srgb) gl.outputColorSpace = srgb;
  gl.physicallyCorrectLights = true;

  // Shadow map disabled on native
  const nativeSafeMode = Platform.OS !== 'web';
  gl.shadowMap.enabled = !nativeSafeMode;
  if (!nativeSafeMode) {
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.shadowMap.autoUpdate = true;
  }
  ck('applyRendererQuality:gl-tuning-done', { shadows: gl.shadowMap.enabled });

  if (IBL_DISABLED) {
    ck('applyRendererQuality:ibl-disabled-by-flag');
    lastEnvTexture = null;
    return;
  }

  // Bake env texture UNA volta per renderer. Non impostiamo scene.environment
  // (per evitare shader storm su expo-gl); esponiamo la texture globale
  // affinché enhanceGLBMaterials la assegni a material.envMap per-material.
  const cached = pmremEnvCache.get(gl);
  if (cached) {
    lastEnvTexture = cached;
    ck('applyRendererQuality:ibl-from-cache');
    return;
  }

  ck('applyRendererQuality:ibl-bake-start');
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
    const { PMREMGenerator } = require('three');
    // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
    const { RoomEnvironment } = require('three/examples/jsm/environments/RoomEnvironment.js');
    const pmrem = new PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
    lastEnvTexture = env.texture;
    pmremEnvCache.set(gl, env.texture);
    pmrem.dispose();
    ck('applyRendererQuality:ibl-baked');
  } catch (err) {
    console.warn('[TwinV2] PMREM bake fallito, fallback multi-light:', (err as Error)?.message);
    lastEnvTexture = null;
    ck('applyRendererQuality:ibl-failed', { message: (err as Error)?.message });
  }
}

/**
 * Applica ottimizzazioni non invasive + envMap UNIFORME MODERATA ai GLB.
 * NON MUTA baseColor / roughness / metalness / color.
 */
export function enhanceGLBMaterials(scene: any, opts: { anisotropy?: number; envMapIntensity?: number } = {}) {
  const aniso = opts.anisotropy ?? 8;
  const envInt = opts.envMapIntensity ?? 0.35;
  const nativeSafeMode = Platform.OS !== 'web';
  const env = lastEnvTexture;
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
        // envMap UNIFORME: se il materiale supporta envMap (isMeshStandard/Physical
        // detectato via presenza di `envMapIntensity`), assegna la stessa texture
        // e la stessa intensity. Nessuna selezione per contenuto materiale.
        if (env && (m as any).envMapIntensity !== undefined && !(m as any).envMap) {
          (m as any).envMap = env;
          (m as any).envMapIntensity = envInt;
          (m as any).needsUpdate = true;
          envAppliedCount++;
        }
        // Anisotropy sulle texture (nitidezza, no impatto colore).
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
  ck('enhanceGLBMaterials:done', { meshCount, envAppliedCount });
}
