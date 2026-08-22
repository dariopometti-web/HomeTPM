/**
 * Renderer Quality Config — Digital Twin V2 (POST-AUDIT rewrite).
 *
 * Responsabilità di QUESTO file dopo il refactor:
 *   • Impostare tone mapping (ACES Filmic), esposizione neutra (1.0),
 *     output color space sRGB, physically-correct lights.
 *   • Shadow map basic per performance mobile.
 *   • NON toccare più: background/fog (gestiti da HomeEnvironment),
 *     envMapIntensity/roughness/metalness dei materiali (regola PBR
 *     uniforme via `scene.environment` in applyRendererQuality/IBL —
 *     vedi enableSceneEnvironment sotto).
 *
 * enhanceGLBMaterials NON MUTA PIÙ i materiali dei GLB validati.
 * Applica solo:
 *   • castShadow/receiveShadow
 *   • anisotropy 8× sulle texture (nitidezza in obliquo, non altera colore)
 *
 * L'illuminazione IBL uniforme è fornita da scene.environment (RoomEnvironment):
 *   costo ~0.5 MB, un bake una tantum, applicato a TUTTE le stanze
 *   allo stesso modo → nessuna compensazione per singolo preset.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { PMREMGenerator } from 'three';

/** Applica setup gl+scene una-tantum al canvas onCreated. */
export function applyRendererQuality(gl: any, scene: any) {
  // Tone mapping cinematico
  gl.toneMapping = (THREE as any).ACESFilmicToneMapping ?? THREE.NoToneMapping;
  // Esposizione neutra: NIENTE compensazione. Se la pipeline PBR è corretta
  // (IBL + sRGB + tone mapping) 1.0 è il valore giusto. Se serve più/meno
  // luce indoor va aggiunto un fill light coerente alla shell, NON un fudge
  // sull'esposizione.
  gl.toneMappingExposure = 1.0;

  // Color management corretto (sRGB output).
  const srgb = (THREE as any).SRGBColorSpace;
  if (srgb) gl.outputColorSpace = srgb;

  // Physically correct lights (falloff realistico r²)
  gl.physicallyCorrectLights = true;

  // Shadow map basic per performance mobile
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFShadowMap; // Cheaper than PCFSoft
  gl.shadowMap.autoUpdate = true;
  gl.shadowMap.needsUpdate = true;

  // Environment IBL uniforme: PMREM di RoomEnvironment. Fornisce
  // illuminazione ambientale coerente per tutti i materiali PBR dei preset
  // Meshy, SENZA modificarne le proprietà. Bake una-tantum.
  try {
    if (!scene.environment) {
      const pmrem = new PMREMGenerator(gl);
      pmrem.compileEquirectangularShader();
      const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = env.texture;
      pmrem.dispose();
    }
  } catch (err) {
    // Ambiente PMREM non disponibile su questa release Three → i PBR
    // useranno solo le luci di scena. Loggato per diagnostica.
    // eslint-disable-next-line no-console
    console.warn('[applyRendererQuality] PMREM env unavailable:', (err as Error)?.message);
  }
}

/**
 * Ottimizzazioni non invasive sui GLB caricati.
 * NON MUTA le proprietà PBR (color/roughness/metalness/envMapIntensity).
 */
export function enhanceGLBMaterials(scene: any, opts: { anisotropy?: number } = {}) {
  const aniso = opts.anisotropy ?? 8;
  scene.traverse((o: any) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      const mat = o.material;
      if (!mat) return;
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) {
        // Solo anisotropy: nitidezza a distanza, non altera il colore.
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
}
