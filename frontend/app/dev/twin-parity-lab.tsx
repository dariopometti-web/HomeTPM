/**
 * TWIN PARITY LAB — Block 1 (Renderer Parity Meshy).
 * Route: /dev/twin-parity-lab
 *
 * SCOPE: QA-only. Isolated. Does NOT touch the Twin production/dev pipeline.
 * NO Overview / editor / walls / footprint / lifecycle logic.
 *
 * QUESTION THIS TOOL ANSWERS:
 *   "Can HomeTPM render our validated Meshy GLBs with visual fidelity
 *    close to the reference Meshy viewer, when we strip away all HomeTPM
 *    post-processing (extra lights, envMap intensity remapping,
 *    anisotropy runtime mutation, tone-mapping, etc.)?"
 *
 * PIPELINE (parity mode):
 *   GLB → GLTFLoader (with MeshoptDecoder) → three.js scene graph (untouched)
 *       → renderer with selectable profile (A/B/C) → user-visible result
 *
 * MATERIAL INTEGRITY:
 *   In profile A and B, we DO NOT call enhanceGLBMaterials or mutate any
 *   material property. The GLB is rendered exactly as GLTFLoader parses it.
 *   We snapshot material properties on load, and audit them post-mount.
 *   Any mutation is logged as WARNING in the console + inline banner.
 *
 * NOT IN SCOPE:
 *   • Wall system, room footprint, editor UX, scene lifecycle refactor.
 *   • Any change to /twin, /twin-onboarding, /twin-room, /dev/twin-3d-*.
 *   • Any change to src/twin3d/renderer-quality, environment-loader,
 *     RoomPresetShell, DollhouseRoot, or shared components.
 */
/* eslint-disable react/no-unknown-property, @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports, global-require */
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, Platform, Switch } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas, useLoader, useThree } from '@react-three/fiber/native';
import { OrbitControls } from '@react-three/drei/native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Asset } from 'expo-asset';
import * as THREE from 'three';

// Bundled HDR (already exists from Block B), used ONLY as environment in
// profiles A/B/C. Reused because it's a validated CC0 asset already in the
// bundle; not because we want to force HomeTPM lighting.
const HDR_ASSET_ID: number = require('@/assets/hdr/studio_neutral_512.hdr');

// ── Preset selection (from ROOM_PRESETS, unchanged) ──────────────────
// living_01 is REQUIRED because it demonstrated the material issue.
// kitchen_01 has varied materials (countertop, wood cabinets, appliances).
// bathroom_02 has PBR-heavy materials (tiles, ceramic, chrome).
interface ParityAsset {
  key: string;
  label: string;
  glbId: number;
}
const PARITY_ASSETS: ParityAsset[] = [
  { key: 'living_01',   label: 'Soggiorno Grande', glbId: require('@/assets/3d/presets/living_01.glb') },
  { key: 'kitchen_01',  label: 'Cucina L-shape',   glbId: require('@/assets/3d/presets/kitchen_01.glb') },
  { key: 'bathroom_02', label: 'Bagno Luxury',     glbId: require('@/assets/3d/presets/bathroom_02.glb') },
];

// ── Renderer profiles ────────────────────────────────────────────────
type ProfileKey = 'A' | 'B' | 'C';
type ToneKey = 'none' | 'linear' | 'aces';

interface Profile {
  key: ProfileKey;
  label: string;
  description: string;
  // Lighting (in-scene)
  ambientIntensity: number;
  hemisphereIntensity: number;
  directionalIntensity: number;
  // Env
  envIntensityDefault: number;
  // Whether to apply the CURRENT HomeTPM enhance step (Profile C only, for baseline).
  applyEnhance: boolean;
}
const PROFILES: Record<ProfileKey, Profile> = {
  A: {
    key: 'A',
    label: 'A · Neutral IBL',
    description: 'HDR only. Zero additional lights. Zero material mutation. Pure GLB.',
    ambientIntensity: 0,
    hemisphereIntensity: 0,
    directionalIntensity: 0,
    envIntensityDefault: 1.0,
    applyEnhance: false,
  },
  B: {
    key: 'B',
    label: 'B · IBL + Minimal Sun',
    description: 'HDR + 1 very soft directional (0.15). Zero material mutation.',
    ambientIntensity: 0,
    hemisphereIntensity: 0,
    directionalIntensity: 0.15,
    envIntensityDefault: 1.0,
    applyEnhance: false,
  },
  C: {
    key: 'C',
    label: 'C · Current HomeTPM',
    description: 'BASELINE: ambient 0.35 + hemi 0.6 + directional 0.9+0.35, env 0.18, enhance ON. Comparison only.',
    ambientIntensity: 0.35,
    hemisphereIntensity: 0.6,
    directionalIntensity: 0.9,
    envIntensityDefault: 0.18,
    applyEnhance: true,
  },
};

const TONE_MAPPINGS: Record<ToneKey, { label: string; three: number }> = {
  none:   { label: 'None',   three: THREE.NoToneMapping },
  linear: { label: 'Linear', three: THREE.LinearToneMapping },
  aces:   { label: 'ACES',   three: THREE.ACESFilmicToneMapping },
};

// ── Material Integrity snapshot ──────────────────────────────────────
// Records key mutable properties per material at load-time. On unmount we
// compare with the current values; any diff is logged as WARNING.
interface MaterialSnapshot {
  uuid: string;
  name: string;
  type: string;
  color: string | null;
  emissive: string | null;
  metalness: number | null;
  roughness: number | null;
  envMapIntensity: number | null;
  hasEnvMap: boolean;
  opacity: number;
  transparent: boolean;
  side: number;
  mapUuid: string | null;
  mapColorSpace: string | null;
  normalMapUuid: string | null;
  metalnessMapUuid: string | null;
  roughnessMapUuid: string | null;
  emissiveMapUuid: string | null;
  mapAnisotropy: number | null;
}

function snapshotMaterial(m: any): MaterialSnapshot {
  return {
    uuid: m.uuid,
    name: m.name || '(unnamed)',
    type: m.type,
    color: m.color ? '#' + m.color.getHexString() : null,
    emissive: m.emissive ? '#' + m.emissive.getHexString() : null,
    metalness: m.metalness ?? null,
    roughness: m.roughness ?? null,
    envMapIntensity: m.envMapIntensity ?? null,
    hasEnvMap: !!m.envMap,
    opacity: m.opacity ?? 1,
    transparent: !!m.transparent,
    side: m.side,
    mapUuid: m.map?.uuid ?? null,
    mapColorSpace: m.map?.colorSpace ?? null,
    normalMapUuid: m.normalMap?.uuid ?? null,
    metalnessMapUuid: m.metalnessMap?.uuid ?? null,
    roughnessMapUuid: m.roughnessMap?.uuid ?? null,
    emissiveMapUuid: m.emissiveMap?.uuid ?? null,
    mapAnisotropy: m.map?.anisotropy ?? null,
  };
}

function diffMaterialSnapshots(before: MaterialSnapshot, after: MaterialSnapshot): string[] {
  const diffs: string[] = [];
  const keys: (keyof MaterialSnapshot)[] = [
    'color', 'emissive', 'metalness', 'roughness', 'envMapIntensity', 'hasEnvMap',
    'opacity', 'transparent', 'side', 'mapColorSpace', 'mapAnisotropy',
  ];
  for (const k of keys) {
    if (before[k] !== after[k]) {
      diffs.push(`${before.name}.${k}: ${JSON.stringify(before[k])} → ${JSON.stringify(after[k])}`);
    }
  }
  return diffs;
}

// ── HDR Environment (loaded once per Canvas, cached in WeakMap) ──────
const envCacheByRenderer = new WeakMap<any, THREE.Texture>();

async function loadParityEnv(gl: any): Promise<THREE.Texture | null> {
  const cached = envCacheByRenderer.get(gl);
  if (cached) return cached;
  try {
    const asset = Asset.fromModule(HDR_ASSET_ID);
    if (!asset.localUri) await asset.downloadAsync();
    const uri = asset.localUri || asset.uri;
    const { RGBELoader } = require('three/examples/jsm/loaders/RGBELoader.js');
    const rgbe = new RGBELoader();
    const hdrTex: THREE.Texture = await new Promise((resolve, reject) => {
      rgbe.load(uri, (t: THREE.Texture) => resolve(t), undefined, reject);
    });
    hdrTex.mapping = THREE.EquirectangularReflectionMapping;
    const { PMREMGenerator } = require('three');
    const pmrem = new PMREMGenerator(gl);
    pmrem.compileEquirectangularShader();
    const envTex = pmrem.fromEquirectangular(hdrTex).texture;
    pmrem.dispose();
    hdrTex.dispose();
    envCacheByRenderer.set(gl, envTex);
    return envTex;
  } catch (err) {
    console.warn('[parity] HDR load failed:', (err as Error)?.message);
    return null;
  }
}

// ── The GLB rendered as-is (no material mutation in profile A/B) ─────
function ParityModel({
  assetId,
  applyEnhance,
  envIntensity,
  envMap,
  onSnapshot,
}: {
  assetId: number;
  applyEnhance: boolean;
  envIntensity: number;
  envMap: THREE.Texture | null;
  onSnapshot: (s: { before: MaterialSnapshot[]; after: MaterialSnapshot[]; mutations: string[]; totalMeshes: number }) => void;
}) {
  const uri = Asset.fromModule(assetId).uri;
  const gltf: any = useLoader(GLTFLoader, uri, (loader: any) => {
    try { loader.setMeshoptDecoder(MeshoptDecoder); } catch { /* ignore */ }
  });

  // Snapshot BEFORE any HomeTPM interference (right after GLTFLoader parse)
  const beforeSnap = useMemo(() => {
    if (!gltf?.scene) return [];
    const out: MaterialSnapshot[] = [];
    gltf.scene.traverse((o: any) => {
      if (o.isMesh && o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) out.push(snapshotMaterial(m));
      }
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltf?.scene?.uuid]);

  // Apply env / enhance based on profile (parity: NO enhance, ONLY env assign)
  useEffect(() => {
    if (!gltf?.scene) return;
    gltf.scene.traverse((o: any) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if ((m as any).envMapIntensity !== undefined) {
          // Assign env; intensity uses the profile-provided value.
          // NOTE: this IS a mutation, but it's the minimum required to make
          // PBR materials sample the environment. In profile C we ALSO run
          // the legacy anisotropy pass to reproduce the current behavior.
          (m as any).envMap = envMap;
          (m as any).envMapIntensity = envIntensity;
        }
      }
    });

    if (applyEnhance) {
      // Profile C ONLY: reproduce the current HomeTPM enhance step verbatim
      // (anisotropy runtime mutation). We import lazily to keep isolation.
      try {
        const { enhanceGLBMaterials } = require('@/src/twin3d/renderer-quality');
        enhanceGLBMaterials(gltf.scene, { envMap, envMapIntensity: envIntensity });
      } catch { /* not fatal */ }
    }

    // Post-mount snapshot for audit
    const after: MaterialSnapshot[] = [];
    let meshCount = 0;
    gltf.scene.traverse((o: any) => {
      if (o.isMesh) meshCount++;
      if (o.isMesh && o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) after.push(snapshotMaterial(m));
      }
    });

    // Compute diff (before → after) — highlight any mutation beyond envMap
    const mutations: string[] = [];
    for (let i = 0; i < Math.min(beforeSnap.length, after.length); i++) {
      const diffs = diffMaterialSnapshots(beforeSnap[i], after[i]);
      // Filter out envMap-only changes (expected in all profiles)
      const nonEnv = diffs.filter((d) => !d.startsWith(beforeSnap[i].name + '.hasEnvMap') && !d.startsWith(beforeSnap[i].name + '.envMapIntensity'));
      if (nonEnv.length > 0) mutations.push(...nonEnv);
    }

    onSnapshot({ before: beforeSnap, after, mutations, totalMeshes: meshCount });
  }, [gltf, envMap, envIntensity, applyEnhance, beforeSnap, onSnapshot]);

  if (!gltf?.scene) return null;
  return <primitive object={gltf.scene} />;
}

// ── Renderer configurator (applies tonemap/exposure/output on Canvas onCreated)
function useRendererConfig(gl: any, tone: ToneKey, exposure: number) {
  useEffect(() => {
    if (!gl) return;
    gl.toneMapping = TONE_MAPPINGS[tone].three;
    gl.toneMappingExposure = exposure;
    // outputColorSpace is fixed to SRGBColorSpace (correct default for browsers/native)
    const srgb = (THREE as any).SRGBColorSpace;
    if (srgb) gl.outputColorSpace = srgb;
    gl.physicallyCorrectLights = true;
  }, [gl, tone, exposure]);
}

// ── Scene setup: lights vary per profile ─────────────────────────────
function ProfileLights({ profile }: { profile: Profile }) {
  return (
    <>
      {profile.ambientIntensity > 0 && (
        <ambientLight intensity={profile.ambientIntensity} color="#FFF8EC" />
      )}
      {profile.hemisphereIntensity > 0 && (
        <hemisphereLight args={['#FFF4DE', '#5A4C36', profile.hemisphereIntensity]} />
      )}
      {profile.directionalIntensity > 0 && (
        <directionalLight position={[6, 10, 6]} intensity={profile.directionalIntensity} color="#FFF3D8" />
      )}
      {/* Profile C reproduces the FloorScene 2nd directional too */}
      {profile.key === 'C' && (
        <directionalLight position={[-4, 8, -3]} intensity={0.35} color="#D4E0F0" />
      )}
    </>
  );
}

// ── Env setup: load HDR, expose to model, optionally show as background
function EnvSetup({ envMap, showAsBg, bgColor }: { envMap: THREE.Texture | null; showAsBg: boolean; bgColor: string }) {
  const { scene } = useThree();
  useEffect(() => {
    if (showAsBg && envMap) {
      scene.background = envMap;
    } else {
      scene.background = new THREE.Color(bgColor);
    }
    // Explicit: we do NOT set scene.environment. Model receives envMap
    // per-material (as done in ParityModel).
    scene.environment = null;
    scene.fog = null;
  }, [scene, envMap, showAsBg, bgColor]);
  return null;
}

// ── Main component ─────────────────────────────────────────────────────
export default function TwinParityLab() {
  const router = useRouter();
  const params = useLocalSearchParams<{ asset?: string; profile?: string; tone?: string; exp?: string; env?: string; bg?: string }>();
  // Init from URL params (for QA screenshot automation), fallback to defaults
  const initialAssetIdx = Math.max(0, PARITY_ASSETS.findIndex((a) => a.key === params.asset));
  const [assetIdx, setAssetIdx] = useState(initialAssetIdx === -1 ? 0 : initialAssetIdx);
  const [profileKey, setProfileKey] = useState<ProfileKey>(
    (params.profile === 'B' || params.profile === 'C') ? (params.profile as ProfileKey) : 'A',
  );
  const [tone, setTone] = useState<ToneKey>(
    (params.tone === 'linear' || params.tone === 'aces') ? (params.tone as ToneKey) : 'none',
  );
  const initialExp = params.exp ? parseFloat(params.exp) : 1.0;
  const [exposure, setExposure] = useState(Number.isFinite(initialExp) ? initialExp : 1.0);
  const profile = PROFILES[profileKey];
  const initialEnv = params.env ? parseFloat(params.env) : profile.envIntensityDefault;
  const [envIntensity, setEnvIntensity] = useState(Number.isFinite(initialEnv) ? initialEnv : profile.envIntensityDefault);
  const [showEnvBg, setShowEnvBg] = useState(params.bg === '1');
  const [envMap, setEnvMap] = useState<THREE.Texture | null>(null);
  const [audit, setAudit] = useState<{ mutations: string[]; totalMeshes: number; materialCount: number } | null>(null);
  const glRef = useRef<any>(null);

  // Reset env intensity when profile changes via UI (not on initial mount from URL params)
  const didMountRef = useRef(false);
  useEffect(() => {
    if (didMountRef.current) {
      setEnvIntensity(PROFILES[profileKey].envIntensityDefault);
    } else {
      didMountRef.current = true;
    }
  }, [profileKey]);

  // Reset audit on config change
  useEffect(() => { setAudit(null); }, [assetIdx, profileKey, tone]);

  useRendererConfig(glRef.current, tone, exposure);

  const asset = PARITY_ASSETS[assetIdx];
  const bgColor = '#7A7A7A'; // neutral mid gray (product-viewer standard)

  return (
    <GestureHandlerRootView style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* Header */}
        <View style={styles.header}>
          <Pressable style={styles.iconBtn} onPress={() => router.back()}>
            <Ionicons name="chevron-back" size={20} color="#FFF" />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>PARITY LAB · {asset.label}</Text>
            <Text style={styles.subtitle}>
              Profile {profile.key} · Tone {TONE_MAPPINGS[tone].label} · Exp {exposure.toFixed(2)} · Env {envIntensity.toFixed(2)}
            </Text>
          </View>
        </View>

        {/* 3D Canvas */}
        <View style={styles.canvasWrap} collapsable={false}>
          <Canvas
            gl={{ antialias: Platform.OS === 'web', alpha: false }}
            camera={{ position: [4, 3, 6], fov: 40, near: 0.1, far: 100 }}
            onCreated={async (state: any) => {
              glRef.current = state.gl;
              state.gl.toneMapping = TONE_MAPPINGS[tone].three;
              state.gl.toneMappingExposure = exposure;
              const srgb = (THREE as any).SRGBColorSpace;
              if (srgb) state.gl.outputColorSpace = srgb;
              state.gl.physicallyCorrectLights = true;
              // Shadow map OFF (native safety)
              state.gl.shadowMap.enabled = false;
              const tex = await loadParityEnv(state.gl);
              setEnvMap(tex);
            }}
          >
            <EnvSetup envMap={envMap} showAsBg={showEnvBg} bgColor={bgColor} />
            <ProfileLights profile={profile} />
            <OrbitControls
              makeDefault
              enablePan
              enableZoom
              enableRotate
              enableDamping
              dampingFactor={0.05}
              minDistance={0.5}
              maxDistance={30}
              target={[0, 1.2, 0]}
            />
            <Suspense fallback={null}>
              <ParityModel
                key={`${asset.key}-${profile.key}`}
                assetId={asset.glbId}
                applyEnhance={profile.applyEnhance}
                envIntensity={envIntensity}
                envMap={envMap}
                onSnapshot={(s) => setAudit({ mutations: s.mutations, totalMeshes: s.totalMeshes, materialCount: s.after.length })}
              />
            </Suspense>
          </Canvas>

          {/* Material Integrity banner */}
          {audit && (
            <View style={[styles.auditBanner, { backgroundColor: audit.mutations.length === 0 ? '#1F5A3D' : '#8A2F27' }]}>
              <Ionicons name={audit.mutations.length === 0 ? 'checkmark-circle' : 'warning'} size={12} color="#FFF" />
              <Text style={styles.auditText}>
                {audit.mutations.length === 0
                  ? `Material Integrity OK · ${audit.materialCount} mat · ${audit.totalMeshes} mesh · zero mutation beyond envMap`
                  : `Material Integrity ALTERED · ${audit.mutations.length} mutation(s): ${audit.mutations.slice(0,2).join(' | ')}${audit.mutations.length > 2 ? ' +…' : ''}`}
              </Text>
            </View>
          )}
        </View>

        {/* Bottom control panel */}
        <ScrollView style={styles.panel} contentContainerStyle={styles.panelInner} keyboardShouldPersistTaps="always">
          {/* Asset selector */}
          <Text style={styles.groupLabel}>Preset</Text>
          <View style={styles.chipRow}>
            {PARITY_ASSETS.map((a, i) => (
              <Pressable
                key={a.key}
                style={[styles.chip, assetIdx === i && styles.chipActive]}
                onPress={() => setAssetIdx(i)}
              >
                <Text style={[styles.chipText, assetIdx === i && styles.chipTextActive]}>{a.label}</Text>
              </Pressable>
            ))}
          </View>

          {/* Profile selector */}
          <Text style={styles.groupLabel}>Renderer Profile</Text>
          <View style={styles.chipRow}>
            {(['A', 'B', 'C'] as ProfileKey[]).map((k) => (
              <Pressable
                key={k}
                style={[styles.chipWide, profileKey === k && styles.chipActive]}
                onPress={() => setProfileKey(k)}
              >
                <Text style={[styles.chipText, profileKey === k && styles.chipTextActive]}>{PROFILES[k].label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.desc}>{profile.description}</Text>

          {/* Tone mapping */}
          <Text style={styles.groupLabel}>Tone Mapping</Text>
          <View style={styles.chipRow}>
            {(['none', 'linear', 'aces'] as ToneKey[]).map((k) => (
              <Pressable
                key={k}
                style={[styles.chip, tone === k && styles.chipActive]}
                onPress={() => setTone(k)}
              >
                <Text style={[styles.chipText, tone === k && styles.chipTextActive]}>{TONE_MAPPINGS[k].label}</Text>
              </Pressable>
            ))}
          </View>

          {/* Exposure stepper */}
          <Text style={styles.groupLabel}>Exposure · {exposure.toFixed(2)}</Text>
          <View style={styles.stepperRow}>
            {[0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0].map((v) => (
              <Pressable
                key={v}
                style={[styles.stepBtn, Math.abs(exposure - v) < 0.01 && styles.stepBtnActive]}
                onPress={() => setExposure(v)}
              >
                <Text style={[styles.stepText, Math.abs(exposure - v) < 0.01 && styles.chipTextActive]}>{v.toFixed(2)}</Text>
              </Pressable>
            ))}
          </View>

          {/* Env intensity stepper */}
          <Text style={styles.groupLabel}>Environment Intensity · {envIntensity.toFixed(2)}</Text>
          <View style={styles.stepperRow}>
            {[0.0, 0.18, 0.35, 0.5, 0.75, 1.0, 1.25].map((v) => (
              <Pressable
                key={v}
                style={[styles.stepBtn, Math.abs(envIntensity - v) < 0.02 && styles.stepBtnActive]}
                onPress={() => setEnvIntensity(v)}
              >
                <Text style={[styles.stepText, Math.abs(envIntensity - v) < 0.02 && styles.chipTextActive]}>{v.toFixed(2)}</Text>
              </Pressable>
            ))}
          </View>

          {/* Show env as background */}
          <View style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>Show HDR as background</Text>
            <Switch value={showEnvBg} onValueChange={setShowEnvBg} />
          </View>
        </ScrollView>
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#111418' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 12, paddingVertical: 8,
    backgroundColor: '#0A0B0D',
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#232830',
  },
  iconBtn: {
    width: 32, height: 32, borderRadius: 8,
    backgroundColor: '#1E252D',
    alignItems: 'center', justifyContent: 'center',
  },
  title: { color: '#7AF0AF', fontSize: 12, fontWeight: '800' },
  subtitle: { color: '#F0EDE3', fontSize: 10, marginTop: 2 },

  canvasWrap: { flex: 1, backgroundColor: '#7A7A7A', position: 'relative' },
  auditBanner: {
    position: 'absolute', top: 8, left: 8, right: 8,
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 6,
  },
  auditText: { color: '#FFF', fontSize: 9, fontWeight: '600', flex: 1 },

  panel: { maxHeight: 320, backgroundColor: '#0A0B0D' },
  panelInner: { padding: 12, gap: 8 },
  groupLabel: { color: '#7A8378', fontSize: 10, fontWeight: '800', textTransform: 'uppercase', marginTop: 4 },
  desc: { color: '#7A8378', fontSize: 10, fontStyle: 'italic', marginTop: -2 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    backgroundColor: '#1E252D',
    borderWidth: 1, borderColor: 'transparent',
    paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 8,
  },
  chipWide: {
    backgroundColor: '#1E252D',
    borderWidth: 1, borderColor: 'transparent',
    paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 8, flex: 1,
  },
  chipActive: { backgroundColor: '#248A59', borderColor: '#7AF0AF' },
  chipText: { color: '#F0EDE3', fontSize: 11, fontWeight: '700' },
  chipTextActive: { color: '#FFF' },

  stepperRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  stepBtn: {
    backgroundColor: '#1E252D',
    paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 6, minWidth: 46, alignItems: 'center',
  },
  stepBtnActive: { backgroundColor: '#248A59' },
  stepText: { color: '#F0EDE3', fontSize: 10, fontWeight: '700', fontVariant: ['tabular-nums'] },

  toggleRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 8, paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#232830',
  },
  toggleLabel: { color: '#F0EDE3', fontSize: 11, fontWeight: '600' },
});
