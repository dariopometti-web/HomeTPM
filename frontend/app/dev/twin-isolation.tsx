/**
 * Twin V2 — Native Crash Isolation Harness. Route: /dev/twin-isolation
 *
 * Scenari incrementali per identificare quale step causa il crash native iOS.
 * Ogni scenario è UN Canvas montato/smontato pulito quando cambi tab in alto.
 *
 * Ordine consigliato di test (da fare in sequenza sullo stesso device):
 *   1. canvas   → Canvas vuoto (solo gl init + tone mapping)
 *   2. camera   → Canvas + TwinCameraControls (camera-controls@3.1.0)
 *   3. orbit    → Canvas + OrbitControls (fallback, per isolare camera-controls)
 *   4. env      → Canvas + HomeEnvironment + luci
 *   5. ibl      → Canvas + PMREM/RoomEnvironment (SPERIMENTALE - può crashare)
 *   6. r1       → 1 stanza LOD2 (living_01)
 *   7. r2       → 2 stanze LOD2
 *   8. r4       → 4 stanze LOD2
 *   9. r6       → 6 stanze LOD2
 *  10. r9       → 9 stanze LOD2 (target Overview)
 *  11. r9lod1   → 9 stanze LOD1 (per confrontare peso asset)
 *
 * Nota: ogni scenario ha `key` diversa sul <Canvas> → mount pulito, nessun
 * carry-over di scene/renderer tra un test e l'altro.
 */
/* eslint-disable react/no-unknown-property, @typescript-eslint/no-explicit-any */
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas } from '@react-three/fiber/native';
import { OrbitControls, PerspectiveCamera } from '@react-three/drei/native';
import * as THREE from 'three';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { applyRendererQuality } from '@/src/twin3d/renderer-quality';
import { TwinCameraControls } from '@/src/twin3d/editor/TwinCameraControls';
import { HomeEnvironment } from '@/src/twin3d/editor/HomeEnvironment';
import { RoomPresetShell } from '@/src/twin3d/editor/RoomPresetShell';
import { PresetErrorBoundary } from '@/src/twin3d/editor/PresetErrorBoundary';
import { ck, TwinV2DebugOverlay } from '@/src/twin3d/twin-checkpoints';
import type { RoomPlacement } from '@/src/twin3d/types';

type Scenario =
  | 'canvas'
  | 'camera'
  | 'orbit'
  | 'env'
  | 'ibl'
  | 'r1'
  | 'r2'
  | 'r4'
  | 'r6'
  | 'r9'
  | 'r9lod1';

const SCENARIOS: { key: Scenario; label: string; desc: string }[] = [
  { key: 'canvas', label: '1 · Canvas', desc: 'Canvas vuoto (solo gl init)' },
  { key: 'camera', label: '2 · CameraCtrl', desc: 'Canvas + TwinCameraControls (camera-controls@3.1.0)' },
  { key: 'orbit',  label: '3 · Orbit',      desc: 'Canvas + OrbitControls (fallback)' },
  { key: 'env',    label: '4 · Env+Lights', desc: 'Canvas + camera + HomeEnvironment + luci' },
  { key: 'ibl',    label: '5 · IBL/PMREM',  desc: 'Env + PMREM RoomEnvironment (sperimentale)' },
  { key: 'r1',     label: '6 · 1 room L2',  desc: '1 stanza LOD2 (living_01)' },
  { key: 'r2',     label: '7 · 2 rooms L2', desc: '2 stanze LOD2' },
  { key: 'r4',     label: '8 · 4 rooms L2', desc: '4 stanze LOD2' },
  { key: 'r6',     label: '9 · 6 rooms L2', desc: '6 stanze LOD2' },
  { key: 'r9',     label: '10 · 9 rooms L2',desc: '9 stanze LOD2 (target Overview)' },
  { key: 'r9lod1', label: '11 · 9 rooms L1',desc: '9 stanze LOD1 (asset più pesanti)' },
];

// Preset di test — un set fisso ordinato per identità deterministica.
const R9 = [
  'living_01', 'kitchen_01', 'dining_02', 'bedroom_03', 'kids_bedroom_01',
  'bathroom_02', 'studio_01', 'foyer_01', 'terrace_01',
];

function makeRoom(pid: string, x: number, z: number): RoomPlacement {
  return {
    roomId: `iso_${pid}`,
    type: 'living_room' as any,
    x, z, rotationY: 0,
    width: 4, length: 4, height: 2.7,
    label: pid,
    floor: 0,
  };
}

// Distribuisce N room in griglia 3×3 con step 5m.
function makeRooms(n: number): { room: RoomPlacement; presetId: string }[] {
  const out: { room: RoomPlacement; presetId: string }[] = [];
  for (let i = 0; i < Math.min(n, R9.length); i++) {
    const col = i % 3;
    const row = Math.floor(i / 3);
    out.push({
      room: makeRoom(R9[i], (col - 1) * 5, (row - 1) * 5),
      presetId: R9[i],
    });
  }
  return out;
}

const DEFAULT_BBOX = { minX: -8, maxX: 8, minZ: -8, maxZ: 8 };

// IBL toggle: forziamo IBL su solo per scenario "ibl". Il flag globale
// EXPO_PUBLIC_TWIN_V2_IBL resta OFF di default; qui usiamo un provider locale
// che decide se chiamare applyRendererQuality con IBL forzata.
function applyRendererQualityForced(gl: any, scene: any, forceIBL: boolean) {
  // Reimplementiamo qui la parte non-IBL per non toccare la funzione condivisa.
  const srgb = (THREE as any).SRGBColorSpace;
  gl.toneMapping = (THREE as any).ACESFilmicToneMapping ?? THREE.NoToneMapping;
  gl.toneMappingExposure = 1.0;
  if (srgb) gl.outputColorSpace = srgb;
  gl.physicallyCorrectLights = true;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFShadowMap;
  ck('iso:gl-tuning-done');
  if (forceIBL) {
    ck('iso:ibl-attempt');
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
      const { PMREMGenerator } = require('three');
      // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
      const { RoomEnvironment } = require('three/examples/jsm/environments/RoomEnvironment.js');
      const pmrem = new PMREMGenerator(gl);
      pmrem.compileEquirectangularShader();
      const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = env.texture;
      pmrem.dispose();
      ck('iso:ibl-ok');
    } catch (err) {
      ck('iso:ibl-fail', { message: (err as Error)?.message });
    }
  }
}

export default function TwinIsolation() {
  const router = useRouter();
  const params = useLocalSearchParams<{ s?: string }>();
  const initial = (SCENARIOS.find((x) => x.key === params.s)?.key ?? 'canvas') as Scenario;
  const [scenario, setScenario] = useState<Scenario>(initial);

  useEffect(() => {
    ck('iso:route-mounted');
    return () => ck('iso:route-unmounted');
  }, []);

  useEffect(() => {
    ck('iso:scenario-selected', { scenario });
  }, [scenario]);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#0A0B0D' }}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom']}>
        {/* Top bar */}
        <View style={styles.topBar}>
          <Pressable onPress={() => router.back()} hitSlop={12}>
            <Ionicons name="chevron-back" size={22} color="#FFF" />
          </Pressable>
          <View style={{ flex: 1, marginLeft: 10 }}>
            <Text style={styles.title}>Isolation Harness</Text>
            <Text style={styles.subtitle}>{SCENARIOS.find((x) => x.key === scenario)?.desc}</Text>
          </View>
        </View>

        {/* Scenario tabs */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs} contentContainerStyle={{ paddingHorizontal: 8 }}>
          {SCENARIOS.map((s) => (
            <Pressable
              key={s.key}
              onPress={() => setScenario(s.key)}
              style={[styles.tab, scenario === s.key ? styles.tabOn : null]}
            >
              <Text style={[styles.tabText, scenario === s.key ? styles.tabTextOn : null]}>{s.label}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {/* Canvas area — key su scenario forza mount/unmount pulito. */}
        <View style={{ flex: 1 }}>
          <ScenarioCanvas key={scenario} scenario={scenario} />
        </View>

        {/* Overlay checkpoints */}
        <TwinV2DebugOverlay visible />
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

function ScenarioCanvas({ scenario }: { scenario: Scenario }) {
  const forceIBL = scenario === 'ibl';
  const showEnv = scenario === 'env' || scenario === 'ibl' || scenario.startsWith('r');
  const useOrbitOnly = scenario === 'orbit';
  const useCameraCtrl = scenario !== 'canvas' && scenario !== 'orbit';
  const rooms = useMemo(() => {
    if (scenario === 'r1') return makeRooms(1);
    if (scenario === 'r2') return makeRooms(2);
    if (scenario === 'r4') return makeRooms(4);
    if (scenario === 'r6') return makeRooms(6);
    if (scenario === 'r9') return makeRooms(9);
    if (scenario === 'r9lod1') return makeRooms(9);
    return [];
  }, [scenario]);
  const lod: 'lod1' | 'lod2' = scenario === 'r9lod1' ? 'lod1' : 'lod2';

  useEffect(() => {
    ck('iso:scenario-canvas-mount', { scenario, rooms: rooms.length, lod });
    return () => ck('iso:scenario-canvas-unmount', { scenario });
  }, [scenario, rooms.length, lod]);

  return (
    // collapsable={false} → previene crash iOS New Architecture
    <View style={{ flex: 1 }} collapsable={false}>
    <Canvas
      shadows
      gl={{ antialias: true, alpha: false }}
      onCreated={(s: any) => {
        ck('iso:Canvas:onCreated', { scenario });
        try {
          const w: any = (globalThis as any).window;
          const target = Math.min(2, (w && w.devicePixelRatio) || 2);
          s.gl.setPixelRatio(target);
        } catch { /* ignore */ }
        applyRendererQualityForced(s.gl, s.scene, forceIBL);
        ck('iso:Canvas:renderer-ready');
      }}
    >
      {/* Camera: default o TwinCameraControls o OrbitControls */}
      {!useCameraCtrl && !useOrbitOnly && <PerspectiveCamera makeDefault position={[6, 6, 8]} fov={45} />}
      {useCameraCtrl && (
        <TwinCameraControls bbox={DEFAULT_BBOX} mode="overview" />
      )}
      {useOrbitOnly && (
        <>
          <PerspectiveCamera makeDefault position={[6, 6, 8]} fov={45} />
          <OrbitControls
            makeDefault
            enablePan enableZoom enableRotate enableDamping
            dampingFactor={0.12}
            rotateSpeed={0.6}
            zoomSpeed={0.85}
            minDistance={2}
            maxDistance={40}
            target={[0, 0.4, 0]}
          />
        </>
      )}

      {showEnv && (
        <>
          <HomeEnvironment enabled dark />
          <ambientLight intensity={0.5} color="#FFF6E5" />
          <hemisphereLight args={['#FFF2D9', '#8A7458', 0.85]} />
          <directionalLight
            position={[10, 18, 10]} intensity={1.2} color="#FFF3D8" castShadow
            shadow-mapSize-width={1024} shadow-mapSize-height={1024}
            shadow-camera-left={-25} shadow-camera-right={25}
            shadow-camera-top={25} shadow-camera-bottom={-25}
            shadow-camera-near={0.5} shadow-camera-far={70}
          />
        </>
      )}

      {/* Marker geometry visibile per confermare che il canvas renderizza. */}
      {scenario === 'canvas' && (
        <mesh position={[0, 0.5, 0]}>
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial color="#7AF0AF" />
        </mesh>
      )}

      {/* Staggered room mount con 300ms tra una e l'altra */}
      {rooms.length > 0 && <RoomsStaggered rooms={rooms} lod={lod} />}
    </Canvas>
    </View>
  );
}

function RoomsStaggered({ rooms, lod }: { rooms: { room: RoomPlacement; presetId: string }[]; lod: 'lod1' | 'lod2' }) {
  const [visible, setVisible] = useState(0);
  useEffect(() => {
    setVisible(0);
    ck('iso:rooms-staggered-start', { count: rooms.length, lod });
    let cur = 0;
    const tick = () => {
      cur += 1;
      ck('iso:rooms-mount', { idx: cur, of: rooms.length });
      setVisible(cur);
      if (cur < rooms.length) {
        timer = setTimeout(tick, 300);
      } else {
        ck('iso:rooms-staggered-done', { total: rooms.length });
      }
    };
    let timer: ReturnType<typeof setTimeout> = setTimeout(tick, 250);
    return () => clearTimeout(timer);
  }, [rooms.length, lod]);
  const visibleRooms = rooms.slice(0, visible);
  return (
    <>
      {visibleRooms.map(({ room, presetId }) => (
        <Suspense key={room.roomId} fallback={null}>
          <PresetErrorBoundary roomId={room.roomId} presetId={presetId}>
            <RoomPresetShell
              room={room}
              presetId={presetId}
              lod={lod}
              hideCeiling
            />
          </PresetErrorBoundary>
        </Suspense>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#22222220', backgroundColor: '#111214' },
  title: { fontSize: 14, fontWeight: '800', color: '#FFFFFF' },
  subtitle: { fontSize: 11, color: '#B0B4BA', marginTop: 2 },
  tabs: { maxHeight: 44, backgroundColor: '#111214', borderBottomWidth: 1, borderBottomColor: '#22222220' },
  tab: { paddingHorizontal: 10, paddingVertical: 8, marginHorizontal: 3, borderRadius: 999, backgroundColor: '#22252A' },
  tabOn: { backgroundColor: '#248A59' },
  tabText: { color: '#B0B4BA', fontSize: 11, fontWeight: '700' },
  tabTextOn: { color: '#FFFFFF' },
});
