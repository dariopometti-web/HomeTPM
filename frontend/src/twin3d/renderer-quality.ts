/**
 * Renderer Quality Config — Digital Twin V2 (POST-CRASH-AUDIT).
 *
 * IMPORTANTE: PMREM/RoomEnvironment è ora **OPT-IN** via env var.
 * Motivo: iOS Expo Go con expo-gl bridge può crashare durante
 * `PMREMGenerator.compileEquirectangularShader()` o `fromScene()` per
 * limiti nel context WebGL emulato (render target compilation).
 * Default: OFF su native. On-demand attivabile via env var per validare
 * quando la pipeline è stabile.
 *
 * Il resto della pipeline (tone mapping, sRGB, physically correct lights,
 * shadow map, castShadow/receiveShadow, anisotropy) resta invariato.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Platform } from 'react-native';
import * as THREE from 'three';
import { ck } from './twin-checkpoints';

// Feature flag IBL. Default: OFF (sicuro). Per abilitare, settare
// `EXPO_PUBLIC_TWIN_V2_IBL=1` nel .env e ri-avviare Metro.
const IBL_ENABLED = process.env.EXPO_PUBLIC_TWIN_V2_IBL === '1';

/** Applica setup gl+scene una-tantum al canvas onCreated. */
export function applyRendererQuality(gl: any, scene: any) {
  ck('applyRendererQuality:start', { platform: Platform.OS });

  // Tone mapping cinematico
  gl.toneMapping = (THREE as any).ACESFilmicToneMapping ?? THREE.NoToneMapping;
  gl.toneMappingExposure = 1.0;

  // Color management corretto (sRGB output).
  const srgb = (THREE as any).SRGBColorSpace;
  if (srgb) gl.outputColorSpace = srgb;

  // Physically correct lights (falloff realistico r²)
  gl.physicallyCorrectLights = true;

  // Shadow map: DISABILITATO su native (POST-CRASH-AUDIT).
  // Su iOS Expo Go la generazione shadow map per 9 rooms × ~5 mesh
  // è un candidato #1 per OOM/GPU crash. Su web resta abilitata
  // (browser gestisce meglio la memoria GPU).
  const nativeSafeMode = Platform.OS !== 'web';
  gl.shadowMap.enabled = !nativeSafeMode;
  if (!nativeSafeMode) {
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.shadowMap.autoUpdate = true;
  }

  ck('applyRendererQuality:gl-tuning-done', { shadows: gl.shadowMap.enabled });

  // Environment IBL — OPT-IN. Su native (iOS/Android) è OFF di default
  // perché PMREM può crashare l'app in Expo Go/expo-gl bridge.
  if (IBL_ENABLED && !scene.environment) {
    ck('applyRendererQuality:ibl-attempt', { enabled: IBL_ENABLED });
    try {
      // Import lazy: se PMREM/RoomEnvironment non è compatibile, il try
      // deve catturare TUTTO — inclusi errori di import runtime.
      // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
      const { PMREMGenerator } = require('three');
      // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
      const { RoomEnvironment } = require('three/examples/jsm/environments/RoomEnvironment.js');
      const pmrem = new PMREMGenerator(gl);
      pmrem.compileEquirectangularShader();
      const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = env.texture;
      pmrem.dispose();
      ck('applyRendererQuality:ibl-ok');
    } catch (err) {
      // NON RILANCIARE: la scene funziona senza IBL usando le luci
      // scenegraph (ambient/hemi/directional).
      // eslint-disable-next-line no-console
      console.warn('[TwinV2] PMREM/RoomEnvironment fallito, IBL disabilitata:', (err as Error)?.message);
    }
  } else {
    ck('applyRendererQuality:ibl-skipped', { flag: IBL_ENABLED });
  }

  ck('applyRendererQuality:done');
}

/**
 * Ottimizzazioni non invasive sui GLB caricati.
 * NON MUTA le proprietà PBR.
 */
export function enhanceGLBMaterials(scene: any, opts: { anisotropy?: number } = {}) {
  const aniso = opts.anisotropy ?? 8;
  let meshCount = 0;
  const nativeSafeMode = Platform.OS !== 'web';
  scene.traverse((o: any) => {
    if (o.isMesh) {
      meshCount++;
      // Shadow flags: solo su web. Su native (Safe Mode) lo shadow map è
      // disabilitato in applyRendererQuality → castShadow/receiveShadow
      // sono no-op ma consumano comunque cicli di traverse. Skip.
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
  ck('enhanceGLBMaterials:done', { meshCount, safeMode: nativeSafeMode });
}
