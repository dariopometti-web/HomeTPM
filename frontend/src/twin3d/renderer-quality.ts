/**
 * Renderer Quality Config — Twin V2 (Loading/Grid/Framing pass).
 *
 * IBL RIPRISTINATO: PMREM+RoomEnvironment come DEFAULT. Root cause del crash
 * nativo iOS era il pattern async loader (fixato in bisect). PMREM stesso
 * non è mai stato provato colpevole → riabilito.
 *
 * Difese:
 *   - PMREM inizializzato UNA sola volta per WebGLRenderer via WeakMap
 *     (evita ricreazione ad ogni onCreated / re-mount del Canvas).
 *   - PMREM risorse disposed correttamente quando il renderer viene
 *     scartato.
 *   - Fallback multi-light aggressive se PMREM fallisce → scena
 *     leggibile in ogni caso (materiali Meshy con roughness/metalness).
 *   - Flag `EXPO_PUBLIC_TWIN_V2_NO_IBL=1` per disabilitare in emergenza.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Platform } from 'react-native';
import * as THREE from 'three';
import { ck } from './twin-checkpoints';

const IBL_DISABLED = process.env.EXPO_PUBLIC_TWIN_V2_NO_IBL === '1';

// WeakMap: chiave = WebGLRenderer, valore = env texture PMREM già baked.
// Evita ricreazione se lo stesso renderer viene riusato tra route.
const pmremEnvCache = new WeakMap<any, THREE.Texture>();

export function applyRendererQuality(gl: any, scene: any) {
  ck('applyRendererQuality:start', { platform: Platform.OS });

  gl.toneMapping = (THREE as any).ACESFilmicToneMapping ?? THREE.NoToneMapping;
  gl.toneMappingExposure = 1.0;
  const srgb = (THREE as any).SRGBColorSpace;
  if (srgb) gl.outputColorSpace = srgb;
  gl.physicallyCorrectLights = true;

  // Shadow map disabled on native (unchanged from bisect fix).
  const nativeSafeMode = Platform.OS !== 'web';
  gl.shadowMap.enabled = !nativeSafeMode;
  if (!nativeSafeMode) {
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.shadowMap.autoUpdate = true;
  }
  ck('applyRendererQuality:gl-tuning-done', { shadows: gl.shadowMap.enabled });

  if (IBL_DISABLED) {
    ck('applyRendererQuality:ibl-disabled-by-flag');
    return;
  }

  // Se il renderer ha già un PMREM env cached → riusa. Se scene già ha
  // environment → skip. Altrimenti bake nuovo, cache per renderer.
  if (scene.environment) {
    ck('applyRendererQuality:ibl-scene-already-set');
    return;
  }
  const cached = pmremEnvCache.get(gl);
  if (cached) {
    scene.environment = cached;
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
    // NOTA: compileEquirectangularShader() era il candidato #1 crash-inducente
    // su expo-gl. Ora skipped: fromScene() lo compila implicitamente ma con
    // meno pressure GPU (usa cube camera invece di equirect precompute).
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = env.texture;
    pmremEnvCache.set(gl, env.texture);
    pmrem.dispose();
    ck('applyRendererQuality:ibl-baked');
  } catch (err) {
    // Fallback: scene funziona con multi-light rig configurato dai chiamanti.
    // NON rilanciamo — il fallback lighting è già montato nel FloorScene.
    // eslint-disable-next-line no-console
    console.warn('[TwinV2] PMREM bake fallito, fallback multi-light:', (err as Error)?.message);
    ck('applyRendererQuality:ibl-failed', { message: (err as Error)?.message });
  }
}

export function enhanceGLBMaterials(scene: any, opts: { anisotropy?: number } = {}) {
  const aniso = opts.anisotropy ?? 8;
  let meshCount = 0;
  const nativeSafeMode = Platform.OS !== 'web';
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
  ck('enhanceGLBMaterials:done', { meshCount });
}
