/**
 * Premium Grid Material — Block C (Dollhouse Visual System).
 *
 * WHAT:
 *   Custom shader-based grid on a large XZ plane. Draws:
 *   • Minor grid (0.5m step) — subtle, thin
 *   • Major grid (5.0m step) — slightly brighter
 *   • Radial fade — grid fades to background over `fadeRadius` meters
 *     so no hard edge is visible at bounds
 *
 * WHY (Charter):
 *   `gridHelper` di three.js è dev-tool: righe piatte da orizzonte a
 *   orizzonte, senza fade, tinta arbitraria. Il nostro shader:
 *   - Fade morbido con distanza dalla camera (no CAD look)
 *   - Anti-aliasing basato su fwidth (linee crisp a qualsiasi zoom)
 *   - Theme-aware (dark/light passato via uniform)
 *   - Emissive-free → non contribuisce a bloom/tone map
 *
 * PERF:
 *   Un solo mesh (planeGeometry 80×80) con ShaderMaterial custom.
 *   Zero draw call in più rispetto a gridHelper, ma qualità premium.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three';

export interface PremiumGridOptions {
  minorStep?: number;      // default 0.5 m
  majorStep?: number;      // default 5.0 m
  fadeRadius?: number;     // default 22 m (grid completely transparent oltre)
  minorColor?: string;     // fallback derivato dark/light
  majorColor?: string;
  backgroundColor?: string;// deve matchare scene.background per fade morbido
  dark?: boolean;
}

const DEFAULTS: Required<Omit<PremiumGridOptions, 'dark'>> & { dark: boolean } = {
  minorStep: 0.5,
  majorStep: 5.0,
  fadeRadius: 22.0,
  minorColor: '#1B1F26',
  majorColor: '#2E353F',
  backgroundColor: '#0A0B0D',
  dark: true,
};

const LIGHT_DEFAULTS = {
  minorColor: '#D4CEBE',
  majorColor: '#B8B0A0',
  backgroundColor: '#F5F0E6',
};

const VERT = /* glsl */ `
  varying vec2 vWorldXZ;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldXZ = worldPos.xz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vWorldXZ;
  uniform float uMinorStep;
  uniform float uMajorStep;
  uniform float uFadeRadius;
  uniform vec3  uMinorColor;
  uniform vec3  uMajorColor;
  uniform vec3  uBgColor;

  // Robust grid shader by IQ — anti-aliased via fwidth
  float gridFactor(vec2 p, float step) {
    vec2 coord = p / step;
    vec2 grid  = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), 0.0001);
    float line = min(grid.x, grid.y);
    return 1.0 - min(line, 1.0);
  }

  void main() {
    float minor = gridFactor(vWorldXZ, uMinorStep);
    float major = gridFactor(vWorldXZ, uMajorStep);

    // Radial fade: grid density → 0 oltre fadeRadius; smoothstep evita banding
    float dist  = length(vWorldXZ);
    float fade  = 1.0 - smoothstep(uFadeRadius * 0.55, uFadeRadius, dist);

    // Combine minor (subtle) + major (leggermente più forte)
    vec3 col = uBgColor;
    col = mix(col, uMinorColor, minor * fade * 0.45);
    col = mix(col, uMajorColor, major * fade * 0.70);

    // Alpha per grounding contro background
    // Piccolo alpha di base per shadow catching senza cambiare tinta
    float alpha = fade * (minor * 0.35 + major * 0.75) + 0.02;
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createPremiumGridMaterial(opts: PremiumGridOptions = {}): THREE.ShaderMaterial {
  const dark = opts.dark ?? true;
  const themeDefaults = dark ? DEFAULTS : { ...DEFAULTS, ...LIGHT_DEFAULTS, dark: false };
  const cfg = { ...themeDefaults, ...opts };

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMinorStep: { value: cfg.minorStep },
      uMajorStep: { value: cfg.majorStep },
      uFadeRadius: { value: cfg.fadeRadius },
      uMinorColor: { value: new THREE.Color(cfg.minorColor!) },
      uMajorColor: { value: new THREE.Color(cfg.majorColor!) },
      uBgColor: { value: new THREE.Color(cfg.backgroundColor!) },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // Prevent grid from popping over walls at low camera angles
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  return material;
}

/** Update dark/light theme on an existing material (no dispose). */
export function updatePremiumGridTheme(mat: THREE.ShaderMaterial, dark: boolean) {
  const p = dark ? DEFAULTS : { ...DEFAULTS, ...LIGHT_DEFAULTS };
  (mat.uniforms.uMinorColor.value as THREE.Color).set(p.minorColor!);
  (mat.uniforms.uMajorColor.value as THREE.Color).set(p.majorColor!);
  (mat.uniforms.uBgColor.value as THREE.Color).set(p.backgroundColor!);
}
