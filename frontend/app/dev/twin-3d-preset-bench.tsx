/**
 * Digital Twin V2 — Room Preset Multi-LOD Bench (iter 48)
 * Route: /dev/twin-3d-preset-bench
 *
 * Preset switcher (K01/K02/K03/K04) × LOD tier (LOD0/LOD1/LOD2) con:
 *   • Benchmark HUD (FPS · draw calls · tris · GPU mem · load ms)
 *   • Mode switcher: Room View (con DeviceMarker) / Home Overview (no marker)
 *   • Toggle markers show/hide (solo Room View)
 *   • Detail card premium sul tap marker (mock HomeTPM info)
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports, react/no-unknown-property, global-require */
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Pressable, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas, useLoader, useFrame, useThree } from '@react-three/fiber/native';
import { OrbitControls, ContactShadows } from '@react-three/drei/native';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Asset } from 'expo-asset';
import { getPresetAnchors, STANDARD_ROOM_HEIGHT } from '@/src/twin3d/device-anchors';
import { getUserDevicesForRoom, type UserDevice } from '@/src/twin3d/user-devices';
import { DeviceMarker3D } from '@/src/twin3d/DeviceMarker3D';
import { applyRendererQuality, enhanceGLBMaterials } from '@/src/twin3d/renderer-quality';

// ── Asset table ────────────────────────────────────────────────────────────
type LODKey = 'lod0' | 'lod1' | 'lod2';
type PresetKey = 'kitchen_01' | 'kitchen_02' | 'kitchen_03' | 'kitchen_04' | 'kitchen_05'
  | 'bedroom_01' | 'bedroom_02' | 'bedroom_03'
  | 'kids_bedroom_01' | 'kids_bedroom_02' | 'kids_bedroom_03'
  | 'dining_01' | 'living_01' | 'living_02';
type ViewMode = 'room' | 'overview';

const ASSETS: Record<PresetKey, Record<LODKey, number>> = {
  kitchen_01: {
    lod0: require('@/assets/3d/presets/kitchen_01.glb'),
    lod1: require('@/assets/3d/presets/kitchen_01_lod1.glb'),
    lod2: require('@/assets/3d/presets/kitchen_01_lod2.glb'),
  },
  kitchen_02: {
    lod0: require('@/assets/3d/presets/kitchen_02.glb'),
    lod1: require('@/assets/3d/presets/kitchen_02_lod1.glb'),
    lod2: require('@/assets/3d/presets/kitchen_02_lod2.glb'),
  },
  kitchen_03: {
    lod0: require('@/assets/3d/presets/kitchen_03.glb'),
    lod1: require('@/assets/3d/presets/kitchen_03_lod1.glb'),
    lod2: require('@/assets/3d/presets/kitchen_03_lod2.glb'),
  },
  kitchen_04: {
    lod0: require('@/assets/3d/presets/kitchen_04.glb'),
    lod1: require('@/assets/3d/presets/kitchen_04_lod1.glb'),
    lod2: require('@/assets/3d/presets/kitchen_04_lod2.glb'),
  },
  bedroom_01: {
    lod0: require('@/assets/3d/presets/bedroom_01.glb'),
    lod1: require('@/assets/3d/presets/bedroom_01_lod1.glb'),
    lod2: require('@/assets/3d/presets/bedroom_01_lod2.glb'),
  },
  bedroom_02: {
    lod0: require('@/assets/3d/presets/bedroom_02.glb'),
    lod1: require('@/assets/3d/presets/bedroom_02_lod1.glb'),
    lod2: require('@/assets/3d/presets/bedroom_02_lod2.glb'),
  },
  dining_01: {
    lod0: require('@/assets/3d/presets/dining_01.glb'),
    lod1: require('@/assets/3d/presets/dining_01_lod1.glb'),
    lod2: require('@/assets/3d/presets/dining_01_lod2.glb'),
  },
  living_01: {
    lod0: require('@/assets/3d/presets/living_01.glb'),
    lod1: require('@/assets/3d/presets/living_01_lod1.glb'),
    lod2: require('@/assets/3d/presets/living_01_lod2.glb'),
  },
  living_02: {
    lod0: require('@/assets/3d/presets/living_02.glb'),
    lod1: require('@/assets/3d/presets/living_02_lod1.glb'),
    lod2: require('@/assets/3d/presets/living_02_lod2.glb'),
  },
  kitchen_05: {
    lod0: require('@/assets/3d/presets/kitchen_05.glb'),
    lod1: require('@/assets/3d/presets/kitchen_05_lod1.glb'),
    lod2: require('@/assets/3d/presets/kitchen_05_lod2.glb'),
  },
  bedroom_03: {
    lod0: require('@/assets/3d/presets/bedroom_03.glb'),
    lod1: require('@/assets/3d/presets/bedroom_03_lod1.glb'),
    lod2: require('@/assets/3d/presets/bedroom_03_lod2.glb'),
  },
  kids_bedroom_01: {
    lod0: require('@/assets/3d/presets/kids_bedroom_01.glb'),
    lod1: require('@/assets/3d/presets/kids_bedroom_01_lod1.glb'),
    lod2: require('@/assets/3d/presets/kids_bedroom_01_lod2.glb'),
  },
  kids_bedroom_02: {
    lod0: require('@/assets/3d/presets/kids_bedroom_02.glb'),
    lod1: require('@/assets/3d/presets/kids_bedroom_02_lod1.glb'),
    lod2: require('@/assets/3d/presets/kids_bedroom_02_lod2.glb'),
  },
  kids_bedroom_03: {
    lod0: require('@/assets/3d/presets/kids_bedroom_03.glb'),
    lod1: require('@/assets/3d/presets/kids_bedroom_03_lod1.glb'),
    lod2: require('@/assets/3d/presets/kids_bedroom_03_lod2.glb'),
  },
};

const PRESETS: PresetKey[] = ['kitchen_01', 'kitchen_02', 'kitchen_03', 'kitchen_04', 'kitchen_05', 'bedroom_01', 'bedroom_02', 'bedroom_03', 'kids_bedroom_01', 'kids_bedroom_02', 'kids_bedroom_03', 'dining_01', 'living_01', 'living_02'];
const LODS: { key: LODKey; label: string; note: string }[] = [
  { key: 'lod0', label: 'LOD0', note: 'Master' },
  { key: 'lod1', label: 'LOD1', note: 'Room' },
  { key: 'lod2', label: 'LOD2', note: 'Overview' },
];

// ── Preload ────────────────────────────────────────────────────────────────
async function preload(mod: number): Promise<string> {
  const a = Asset.fromModule(mod);
  if (!a.localUri) await a.downloadAsync();
  return a.localUri || a.uri;
}

// ── GLB primitive ──────────────────────────────────────────────────────────
function PresetGLB({ uri, onLoaded }: { uri: string; onLoaded?: (s: { tris: number; verts: number; meshes: number }) => void }) {
  const gltf: any = useLoader(GLTFLoader, uri, (loader: any) => {
    try { loader.setMeshoptDecoder(MeshoptDecoder); } catch { /* ignore */ }
  });
  useEffect(() => {
    let tris = 0, verts = 0, meshes = 0;
    gltf.scene.traverse((o: any) => {
      if (o.isMesh) {
        meshes += 1;
        const g = o.geometry;
        if (g?.attributes?.position) {
          verts += g.attributes.position.count;
          const idx = g.index ? g.index.count : g.attributes.position.count;
          tris += Math.floor(idx / 3);
        }
      }
    });
    // Apply premium material enhancements (anisotropy, roughness tune, shadows)
    enhanceGLBMaterials(gltf.scene, { anisotropy: 8 });
    onLoaded?.({ tris, verts, meshes });
  }, [gltf, onLoaded]);
  return <primitive object={gltf.scene} />;
}

// ── Device Markers (Room View only) ────────────────────────────────────────
function DeviceMarkersLayer({ presetId, onPress }: { presetId: string; onPress: (d: UserDevice) => void }) {
  const anchors = useMemo(() => getPresetAnchors(presetId), [presetId]);
  const userDevices = useMemo(() => getUserDevicesForRoom(presetId), [presetId]);
  const markers = useMemo(() =>
    userDevices
      .map((d) => {
        const anchor = anchors.find((a) => a.deviceType === d.deviceType);
        return anchor ? { anchor, device: d } : null;
      })
      .filter(Boolean) as { anchor: (typeof anchors)[number]; device: UserDevice }[],
  [anchors, userDevices]);
  return (
    <group>
      {markers.map(({ anchor, device }) => (
        <DeviceMarker3D key={device.id} anchor={anchor} device={device} onPress={onPress} />
      ))}
    </group>
  );
}

// ── RoomShell dinamico ──────────────────────────────────────────────────────
function RoomShell({ w, d, h }: { w: number; d: number; h: number }) {
  const t = 0.08;
  return (
    <group>
      <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color="#B58860" roughness={0.7} />
      </mesh>
      <mesh position={[0, h / 2, -d / 2 - t / 2]} castShadow receiveShadow>
        <boxGeometry args={[w + t * 2, h, t]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
      <mesh position={[-w / 2 - t / 2, h / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[t, h, d]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
      <mesh position={[w / 2 + t / 2, h / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[t, h, d]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
    </group>
  );
}

// ── Bench sampler ──────────────────────────────────────────────────────────
function Bench({ onSample }: { onSample: (m: any) => void }) {
  const { gl, scene } = useThree();
  const last = useRef(performance.now());
  const frames = useRef(0);
  const drawCalls = useRef(0);
  useEffect(() => {
    const anyGl: any = gl;
    const orig = anyGl.render?.bind(anyGl);
    if (!orig || anyGl.__b) return;
    anyGl.__b = true;
    anyGl.render = (s: any, c: any) => { orig(s, c); const inf = anyGl.info; if (inf?.render?.calls) drawCalls.current = inf.render.calls; };
    return () => { anyGl.render = orig; anyGl.__b = false; };
  }, [gl]);
  useFrame(() => {
    frames.current += 1;
    const now = performance.now();
    if (now - last.current >= 1000) {
      let tris = 0;
      scene.traverse((o: any) => { if (o.isMesh) { const g = o.geometry; if (g?.attributes?.position) { const idx = g.index ? g.index.count : g.attributes.position.count; tris += Math.floor(idx / 3); } } });
      const info: any = (gl as any).info;
      onSample({
        fps: frames.current,
        frameTime: (1000 / Math.max(1, frames.current)).toFixed(1),
        tris,
        drawCalls: drawCalls.current,
        geometries: info?.memory?.geometries ?? 0,
        textures: info?.memory?.textures ?? 0,
      });
      frames.current = 0; last.current = now;
    }
  });
  return null;
}

// ── Main Screen ────────────────────────────────────────────────────────────
export default function Twin3DPresetBench() {
  const router = useRouter();
  const [preset, setPreset] = useState<PresetKey>('kitchen_03');
  const [lod, setLod] = useState<LODKey>('lod0');
  const [viewMode, setViewMode] = useState<ViewMode>('room');
  const [markersVisible, setMarkersVisible] = useState<boolean>(true);
  const [uri, setUri] = useState<string | null>(null);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [presetStats, setPresetStats] = useState<any>(null);
  const [bench, setBench] = useState<any>({ fps: 0, frameTime: '-', tris: 0, drawCalls: 0, geometries: 0, textures: 0 });
  const [pickedDevice, setPickedDevice] = useState<UserDevice | null>(null);

  const anchors = useMemo(() => getPresetAnchors(preset), [preset]);
  const userDevices = useMemo(() => getUserDevicesForRoom(preset), [preset]);
  const markerCount = useMemo(
    () => userDevices.filter((d) => anchors.some((a) => a.deviceType === d.deviceType)).length,
    [anchors, userDevices]
  );

  // Camera position depends on view mode
  const camera = useMemo(
    () => (viewMode === 'overview'
      ? { position: [0, 12, 12] as [number, number, number], fov: 45 }
      : { position: [5.5, 3.8, 6.8] as [number, number, number], fov: 50 }),
    [viewMode]
  );

  // Deriva dimensioni RoomShell dal bbox del preset (+ margine 20cm)
  const shellDims = useMemo(() => {
    const bboxes: Record<PresetKey, { min: [number, number, number]; max: [number, number, number] }> = {
      kitchen_01: { min: [-2.03, 0, -1.71], max: [2.03, 2.40, 1.71] },
      kitchen_02: { min: [-1.82, 0, -1.05], max: [1.82, 2.40, 1.05] },
      kitchen_03: { min: [-1.84, 0, -0.88], max: [1.84, 2.20, 0.87] },
      kitchen_04: { min: [-1.89, 0, -1.37], max: [1.88, 2.20, 1.36] },
      bedroom_01: { min: [-3.47, 0, -3.07], max: [3.46, 2.50, 3.07] },
      bedroom_02: { min: [-2.42, 0, -2.06], max: [2.42, 2.20, 2.04] },
      dining_01:  { min: [-2.03, 0, -2.03], max: [2.03, 2.50, 2.03] },
      living_01:  { min: [-3.36, 0, -3.33], max: [3.36, 2.50, 3.32] },
      living_02:  { min: [-3.19, 0, -3.19], max: [3.19, 2.50, 3.18] },
    };
    const b = bboxes[preset];
    // ⚠️ STANDARD_ROOM_HEIGHT è la source of truth per l'altezza. NON usiamo bbox.max[1]
    // per determinare l'altezza della stanza — questo garantisce uniformità architettonica
    // nel multi-room Overview (tutti i muri terminano alla stessa quota).
    return { w: (b.max[0] - b.min[0]) + 0.4, d: (b.max[2] - b.min[2]) + 0.4, h: STANDARD_ROOM_HEIGHT };
  }, [preset]);

  // Validator: preset con bbox.y > STANDARD_ROOM_HEIGHT genera warning
  const heightWarning = useMemo(() => {
    const b = { kitchen_01: 2.40, kitchen_02: 2.40, kitchen_03: 2.20, kitchen_04: 2.20, kitchen_05: 2.00, bedroom_01: 2.50, bedroom_02: 2.20, bedroom_03: 2.50, kids_bedroom_01: 2.20, kids_bedroom_02: 2.00, kids_bedroom_03: 2.00, dining_01: 2.50, living_01: 2.50, living_02: 2.50 };
    const maxY = (b as Record<string, number>)[preset] ?? 2.50;
    return maxY > STANDARD_ROOM_HEIGHT ? `⚠ asset height ${maxY.toFixed(2)}m > shell ${STANDARD_ROOM_HEIGHT}m` : null;
  }, [preset]);

  useEffect(() => {
    let cancelled = false;
    const t0 = performance.now();
    setUri(null); setLoadMs(null); setPresetStats(null); setPickedDevice(null);
    (async () => {
      try {
        const u = await preload(ASSETS[preset][lod]);
        if (!cancelled) { setUri(u); setLoadMs(Math.round(performance.now() - t0)); }
      } catch (e) { console.warn(e); }
    })();
    return () => { cancelled = true; };
  }, [preset, lod]);

  const canvasKey = `${preset}-${lod}-${viewMode}`;
  // Markers renderizzati SOLO in Room View AND markersVisible=true
  const showMarkers = viewMode === 'room' && markersVisible;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.canvasWrap}>
          {!uri ? (
            <View style={styles.center}><ActivityIndicator size="large" color="#248A59" /><Text style={styles.loadingText}>Loading {preset} · {lod.toUpperCase()}…</Text></View>
          ) : (
            <Canvas
              key={canvasKey}
              shadows
              camera={camera}
              gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
              onCreated={(s: any) => applyRendererQuality(s.gl, s.scene)}
            >
              {/* Ambient soft base */}
              <ambientLight intensity={0.28} color="#FFF6E5" />
              {/* Sky/ground fill (natural interior tone) */}
              <hemisphereLight args={['#FFF2D9', '#8A7458', 0.65]} />
              {/* Key directional (window-like), warm */}
              <directionalLight
                position={[6, 10, 5]}
                intensity={1.35}
                color="#FFF3D8"
                castShadow
                shadow-mapSize-width={1024}
                shadow-mapSize-height={1024}
                shadow-camera-left={-6}
                shadow-camera-right={6}
                shadow-camera-top={6}
                shadow-camera-bottom={-6}
                shadow-camera-near={0.5}
                shadow-camera-far={30}
                shadow-bias={-0.0005}
              />
              {/* Fill directional (cool side, softer) */}
              <directionalLight position={[-5, 7, -3]} intensity={0.28} color="#D4E0F0" />
              {/* Bounce light from floor (warm up) */}
              <pointLight position={[0, 0.4, 0]} intensity={0.18} distance={5} decay={2} color="#F5C990" />
              <RoomShell w={shellDims.w} d={shellDims.d} h={shellDims.h} />
              <Suspense fallback={null}>
                <PresetGLB uri={uri} onLoaded={setPresetStats} />
              </Suspense>
              {showMarkers && <DeviceMarkersLayer presetId={preset} onPress={setPickedDevice} />}
              <ContactShadows position={[0, 0.008, 0]} opacity={0.35} scale={10} blur={2.8} far={3.5} />
              <OrbitControls enablePan enableZoom enableRotate enableDamping dampingFactor={0.1} minDistance={2} maxDistance={22} maxPolarAngle={Math.PI / 2.05} target={[0, 0.9, 0]} />
              <Bench onSample={setBench} />
            </Canvas>
          )}

          {/* Top Bar */}
          <View style={styles.topBar}>
            <Pressable style={styles.iconBtn} onPress={() => router.back()}><Ionicons name="chevron-back" size={22} color="#FFF" /></Pressable>
            <View style={styles.titleBox}>
              <Text style={styles.title}>{preset} · {lod.toUpperCase()} · {viewMode === 'room' ? 'Room' : 'Overview'}</Text>
              <Text style={styles.subtitle}>
                {presetStats ? `${presetStats.tris.toLocaleString()} tris · load ${loadMs}ms · ${viewMode === 'room' ? `${markerCount} device marker` : 'no markers'}` : 'loading…'}
              </Text>
            </View>
            {viewMode === 'room' && (
              <Pressable
                style={[styles.iconBtn, { backgroundColor: markersVisible ? '#248A59' : '#8E9995' }]}
                onPress={() => setMarkersVisible((v) => !v)}
              >
                <Ionicons name={markersVisible ? 'pricetag' : 'pricetag-outline'} size={20} color="#FFF" />
              </Pressable>
            )}
          </View>

          {/* HUD */}
          <View style={styles.hud}>
            <Text style={styles.hudRow}><Text style={styles.hudK}>FPS   </Text>{bench.fps}   <Text style={styles.hudK}>frame  </Text>{bench.frameTime}ms</Text>
            <Text style={styles.hudRow}><Text style={styles.hudK}>tris  </Text>{bench.tris.toLocaleString()}   <Text style={styles.hudK}>draws  </Text>{bench.drawCalls}</Text>
            <Text style={styles.hudRow}><Text style={styles.hudK}>geom  </Text>{bench.geometries}   <Text style={styles.hudK}>tex    </Text>{bench.textures}</Text>
            <Text style={styles.hudRow}><Text style={styles.hudK}>load  </Text>{loadMs ?? '…'}ms   <Text style={styles.hudK}>mrk    </Text>{showMarkers ? markerCount : 0}</Text>
          </View>

          {/* Preset switcher */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.presetSwitcher}
            contentContainerStyle={styles.presetSwitcherContent}
          >
            {PRESETS.map((p) => (
              <Pressable key={p} onPress={() => setPreset(p)} style={[styles.presetPill, preset === p && styles.presetPillActive]}>
                <Text style={[styles.presetPillText, preset === p && styles.presetPillTextActive]}>{p.replace('kitchen_', 'K')}</Text>
              </Pressable>
            ))}
          </ScrollView>

          {/* View mode + LOD switcher */}
          <View style={styles.bottomBar}>
            <View style={styles.viewModeSwitcher}>
              <Pressable onPress={() => setViewMode('room')} style={[styles.modePill, viewMode === 'room' && styles.modePillActive]}>
                <Ionicons name="home" size={13} color={viewMode === 'room' ? '#FFF' : '#4A5450'} />
                <Text style={[styles.modePillText, viewMode === 'room' && styles.modePillTextActive]}>Room</Text>
              </Pressable>
              <Pressable onPress={() => setViewMode('overview')} style={[styles.modePill, viewMode === 'overview' && styles.modePillActive]}>
                <Ionicons name="map" size={13} color={viewMode === 'overview' ? '#FFF' : '#4A5450'} />
                <Text style={[styles.modePillText, viewMode === 'overview' && styles.modePillTextActive]}>Overview</Text>
              </Pressable>
            </View>
            <View style={styles.lodSwitcher}>
              {LODS.map((l) => (
                <Pressable key={l.key} onPress={() => setLod(l.key)} style={[styles.pill, lod === l.key && styles.pillActive]}>
                  <Text style={[styles.pillText, lod === l.key && styles.pillTextActive]}>{l.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Device Detail Card (premium HomeTPM info) */}
          {pickedDevice && (
            <ScrollView style={styles.deviceCard} contentContainerStyle={styles.deviceCardContent}>
              <View style={styles.deviceCardHeader}>
                <View style={styles.deviceCardIcon}>
                  <Ionicons name={pickedDevice.deviceType === 'fridge' ? 'snow' : pickedDevice.deviceType === 'oven' ? 'flame' : pickedDevice.deviceType === 'cooktop' ? 'bonfire' : pickedDevice.deviceType === 'sink' ? 'water' : pickedDevice.deviceType === 'microwave' ? 'flash' : pickedDevice.deviceType === 'coffee_machine' ? 'cafe' : pickedDevice.deviceType === 'hood' ? 'cloud' : pickedDevice.deviceType === 'dishwasher' ? 'sync' : 'hardware-chip-outline'} size={22} color="#FFF" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.deviceCardTitle}>{pickedDevice.brand ? `${pickedDevice.brand} ${pickedDevice.model || ''}`.trim() : pickedDevice.deviceType}</Text>
                  <Text style={styles.deviceCardSubtitle}>{pickedDevice.deviceType}{pickedDevice.installDate ? ` · installato ${pickedDevice.installDate.slice(0, 7)}` : ''}</Text>
                </View>
                <Pressable onPress={() => setPickedDevice(null)} hitSlop={10}>
                  <Ionicons name="close-circle" size={26} color="#4A5450" />
                </Pressable>
              </View>

              {/* Maintenance list */}
              {pickedDevice.upcomingMaintenances && pickedDevice.upcomingMaintenances.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Prossime manutenzioni</Text>
                  {pickedDevice.upcomingMaintenances.map((m) => (
                    <View key={m.id} style={styles.maintRow}>
                      <View style={[styles.maintDot, { backgroundColor: m.status === 'overdue' ? '#E74C3C' : m.status === 'warning' ? '#F39C12' : '#248A59' }]} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.maintTitle}>{m.title}</Text>
                        <Text style={styles.maintDue}>{m.daysLeft != null ? (m.daysLeft < 0 ? `${Math.abs(m.daysLeft)} giorni fa` : `tra ${m.daysLeft} giorni`) : m.dueDate}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {/* Consumables */}
              {pickedDevice.consumables && pickedDevice.consumables.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Consumabili</Text>
                  {pickedDevice.consumables.map((c, i) => (
                    <View key={i} style={styles.maintRow}>
                      <Ionicons name="cube-outline" size={16} color="#4A5450" />
                      <View style={{ flex: 1, marginLeft: 6 }}>
                        <Text style={styles.maintTitle}>{c.name}</Text>
                        {c.nextRefillDate && <Text style={styles.maintDue}>prossimo refill {c.nextRefillDate}</Text>}
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {/* Recent activities */}
              {pickedDevice.recentActivities && pickedDevice.recentActivities.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Storico recente</Text>
                  {pickedDevice.recentActivities.map((a, i) => (
                    <View key={i} style={styles.maintRow}>
                      <Ionicons name="checkmark-circle" size={16} color="#248A59" />
                      <View style={{ flex: 1, marginLeft: 6 }}>
                        <Text style={styles.maintTitle}>{a.title}</Text>
                        <Text style={styles.maintDue}>{a.date}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>
          )}
        </View>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F0EDE3' },
  canvasWrap: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: '#4A5450' },
  topBar: { position: 'absolute', top: 12, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#248A59', alignItems: 'center', justifyContent: 'center' },
  titleBox: { flex: 1 },
  title: { color: '#0F1614', fontSize: 15, fontWeight: '700' },
  subtitle: { color: '#4A5450', fontSize: 11, marginTop: 2 },
  hud: { position: 'absolute', top: 68, right: 12, backgroundColor: 'rgba(255,255,255,0.94)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, minWidth: 180 },
  hudRow: { fontFamily: 'monospace', fontSize: 11, color: '#0F1614', lineHeight: 16 },
  hudK: { color: '#248A59', fontWeight: '700' },
  presetSwitcher: { position: 'absolute', bottom: 130, left: 0, right: 0, maxHeight: 44 },
  presetSwitcherContent: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  presetPill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.9)', borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)' },
  presetPillActive: { backgroundColor: '#0F1614', borderColor: '#0F1614' },
  presetPillText: { fontSize: 12, fontWeight: '600', color: '#4A5450' },
  presetPillTextActive: { color: '#FFF' },
  bottomBar: { position: 'absolute', bottom: 24, left: 0, right: 0, alignItems: 'center', gap: 10 },
  viewModeSwitcher: { flexDirection: 'row', gap: 8, backgroundColor: 'rgba(255,255,255,0.9)', padding: 4, borderRadius: 22, borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)' },
  modePill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 14, paddingVertical: 6, borderRadius: 16 },
  modePillActive: { backgroundColor: '#248A59' },
  modePillText: { fontSize: 12, fontWeight: '600', color: '#4A5450' },
  modePillTextActive: { color: '#FFF' },
  lodSwitcher: { flexDirection: 'row', gap: 8 },
  pill: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.9)', borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)' },
  pillActive: { backgroundColor: '#0F1614', borderColor: '#0F1614' },
  pillText: { fontSize: 12, fontWeight: '700', color: '#4A5450' },
  pillTextActive: { color: '#FFF' },
  deviceCard: { position: 'absolute', bottom: 180, left: 16, right: 16, maxHeight: 320, backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: 'rgba(0,0,0,0.08)', shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.15, shadowRadius: 16, elevation: 8 },
  deviceCardContent: { padding: 14 },
  deviceCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  deviceCardIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#248A59', alignItems: 'center', justifyContent: 'center' },
  deviceCardTitle: { color: '#0F1614', fontSize: 15, fontWeight: '700' },
  deviceCardSubtitle: { color: '#4A5450', fontSize: 11, marginTop: 1 },
  section: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: 'rgba(0,0,0,0.06)' },
  sectionTitle: { color: '#248A59', fontSize: 11, fontWeight: '700', textTransform: 'uppercase', marginBottom: 6 },
  maintRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  maintDot: { width: 10, height: 10, borderRadius: 5 },
  maintTitle: { color: '#0F1614', fontSize: 12, fontWeight: '600' },
  maintDue: { color: '#4A5450', fontSize: 10, marginTop: 1 },
});
