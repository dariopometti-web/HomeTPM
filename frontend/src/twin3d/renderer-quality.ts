/**
 * Renderer Quality Config — Digital Twin V2 (iter 49)
 *
 * Applica setup rendering premium a low-cost per il POC Room Preset:
 *
 *   • Tone mapping: ACES Filmic (colori cinematici, no clipping)
 *   • Exposure: 1.05 (leggero over per compensare tone mapping)
 *   • Output color space: sRGB
 *   • Physically correct lights: true (falloff realistico)
 *   • Anisotropy 8x su tutte le texture del preset (sharpness a distanza)
 *   • Shadow map size ridotto a 1024 (perf boost mobile, qualità ottima)
 *
 * NON aggiungiamo:
 *   • SSAO/bloom postprocessing → costo elevato, guadagno marginale
 *   • Environment map HDR grande → asset extra, poco valore per interior room
 *   • Multiple area lights → costo shading, low benefit
 *
 * Se il limite grafico è dentro il GLB (texture Meshy) migliorare alla fonte.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three';

/** Applica setup gl+scene una-tantum al canvas onCreated. */
export function applyRendererQuality(gl: any, scene: any) {
  // Tone mapping cinematico
  gl.toneMapping = (THREE as any).ACESFilmicToneMapping ?? THREE.NoToneMapping;
  gl.toneMappingExposure = 1.18;

  // Color management corretto
  const srgb = (THREE as any).SRGBColorSpace;
  if (srgb) gl.outputColorSpace = srgb;

  // Physically correct lights (falloff realistico r²)
  gl.physicallyCorrectLights = true;

  // Shadow map basic per performance mobile
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFShadowMap; // Cheaper than PCFSoft
  // Auto-update disabled per animation-free scene → shadows updated only on change
  gl.shadowMap.autoUpdate = true;
  gl.shadowMap.needsUpdate = true;

  // Clear color premium warm off-white
  gl.setClearColor('#DCD3BF', 1);

  // Scene background/environment: fog pushed FAR (was 12-30m, killed Overview contrast)
  // Overview camera can be ~20m away with a 5-room home. Extend fog to 45-95m so it
  // provides subtle depth cue in Room View without desaturating the Overview.
  // Fog color MATCHES background (was #EDE7DA, mismatched with runtime overrides).
  scene.background = new THREE.Color('#DCD3BF');
  scene.fog = new THREE.Fog('#DCD3BF', 45, 95);
}

/**
 * Applica ottimizzazioni texture al modello GLB caricato.
 * Chiamare dopo gltf load, prima di aggiungere alla scena.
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
        // Anisotropic filtering: sharper textures at grazing angles
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
          const tex = (m as any)[key];
          if (tex && tex.anisotropy !== undefined) {
            tex.anisotropy = aniso;
            tex.needsUpdate = true;
          }
        }
        // Slight roughness bump for less "plastic" look on Meshy materials
        if (m.roughness !== undefined && m.roughness < 0.15) {
          m.roughness = 0.20; // avoid ultra-shiny fake plastic
        }
        // Env intensity: keep default (1.0)
        if (m.envMapIntensity !== undefined) {
          m.envMapIntensity = 0.65;
        }
      }
    }
  });
}
