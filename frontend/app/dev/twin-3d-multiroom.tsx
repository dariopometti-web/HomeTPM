/**
 * Multi-Room Overview — Vertical Alignment Test (Batch 2, iter 51)
 * Route: /dev/twin-3d-multiroom
 *
 * Renders Batch 2 (F..J) preset side-by-side to verify that all walls
 * terminate at the same STANDARD_ROOM_HEIGHT (2.70m) regardless of GLB
 * bbox.y. RoomShell = source of truth. GLBs are NEVER scaled/deformed.
 *
 * Additional QA:
 *  • Runtime bbox scan → logs any element that overshoots 2.70m
 *  • Green wireframe reference plane at y=2.70m (ceiling reference)
 *  • Red wireframe reference plane at y=0 (floor reference)
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports, react/no-unknown-property */
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import { Canvas, useLoader } from '@react-three/fiber/native';
import { OrbitControls } from '@react-three/drei/native';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Asset, useAssets } from 'expo-asset';
import * as THREE from 'three';
import { STANDARD_ROOM_HEIGHT, getPresetBbox } from '@/src/twin3d/device-anchors';
import { enhanceGLBMaterials, applyRendererQuality } from '@/src/twin3d/renderer-quality';

type PresetId =
  | 'kids_bedroom_01' | 'kids_bedroom_02' | 'kids_bedroom_03'
  | 'kitchen_05' | 'bedroom_03';

// Batch 2 uses LOD2 (Overview) for lightweight multi-room composition.
const ASSETS: Record<PresetId, number> = {
  kids_bedroom_01: require('@/assets/3d/presets/kids_bedroom_01_lod2.glb'),
  kids_bedroom_02: require('@/assets/3d/presets/kids_bedroom_02_lod2.glb'),
  kids_bedroom_03: require('@/assets/3d/presets/kids_bedroom_03_lod2.glb'),
  kitchen_05:      require('@/assets/3d/presets/kitchen_05_lod2.glb'),
  bedroom_03:      require('@/assets/3d/presets/bedroom_03_lod2.glb'),
};

// Layout for Batch 2 — 2 rows, spacing tuned to actual bboxes.
// Row A (z=-3):  kids_bedroom_01 (3.6×3.67)  ·  kitchen_05 (4.36×2.69)  ·  kids_bedroom_02 (4.44×3.68)
// Row B (z=+3):  bedroom_03 (4.24×4.30)      ·  kids_bedroom_03 (4.38×4.39)
const LAYOUT: { id: PresetId; x: number; z: number }[] = [
  { id: 'kids_bedroom_01', x: -6.0, z: -2.6 },
  { id: 'kitchen_05',      x:  0.0, z: -2.9 },
  { id: 'kids_bedroom_02', x:  6.2, z: -2.6 },
  { id: 'bedroom_03',      x: -3.2, z:  3.2 },
  { id: 'kids_bedroom_03', x:  3.4, z:  3.2 },
];

type Overshoot = { id: string; maxY: number };

// RoomShell — architectural source of truth. Height = STANDARD_ROOM_HEIGHT.
// GLB dimensions are NEVER used to compute height.
function RoomShellStd({ x, z, w, d }: { x: number; z: number; w: number; d: number }) {
  const t = 0.06;
  const h = STANDARD_ROOM_HEIGHT;
  return (
    <group position={[x, 0, z]}>
      {/* Floor (y=0, perfectly complanar across all rooms) */}
      <mesh receiveShadow rotation={[-Math.PI/2,0,0]} position={[0, 0.001, 0]}>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color="#B58860" roughness={0.75} />
      </mesh>
      {/* Back wall */}
      <mesh position={[0, h/2, -d/2 - t/2]} castShadow receiveShadow>
        <boxGeometry args={[w + t*2, h, t]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
      {/* Left wall */}
      <mesh position={[-w/2 - t/2, h/2, 0]} castShadow receiveShadow>
        <boxGeometry args={[t, h, d]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
      {/* Wall-height marker cap (verify perfect alignment) */}
      <mesh position={[0, h + 0.005, 0]} rotation={[-Math.PI/2, 0, 0]}>
        <planeGeometry args={[w * 0.9, d * 0.9]} />
        <meshBasicMaterial color="#00FF88" transparent opacity={0.06} />
      </mesh>
    </group>
  );
}

function PresetGLB({
  id, x, z, onScan,
}: { id: PresetId; x: number; z: number; onScan: (r: Overshoot) => void }) {
  const uri = Asset.fromModule(ASSETS[id]).uri;
  const gltf: any = useLoader(GLTFLoader, uri, (loader: any) => {
    try { loader.setMeshoptDecoder(MeshoptDecoder); } catch { /* ignore */ }
  });
  useEffect(() => {
    enhanceGLBMaterials(gltf.scene);
    // Compute actual world-space bbox of the loaded scene → verify no scaling.
    const box = new THREE.Box3().setFromObject(gltf.scene);
    onScan({ id, maxY: +box.max.y.toFixed(3) });
  }, [gltf, id, onScan]);
  // primitive is placed at (x, 0, z) — NO scale applied to preserve real dims.
  return <primitive object={gltf.scene} position={[x, 0, z]} />;
}

export default function MultiRoomOverview() {
  const [assets] = useAssets([
    ASSETS.kids_bedroom_01, ASSETS.kids_bedroom_02, ASSETS.kids_bedroom_03,
    ASSETS.kitchen_05, ASSETS.bedroom_03,
  ] as any);

  const [scans, setScans] = useState<Record<string, number>>({});
  const onScan = React.useCallback((r: Overshoot) => {
    setScans((s) => ({ ...s, [r.id]: r.maxY }));
  }, []);

  const overshoots = useMemo(
    () => Object.entries(scans).filter(([, y]) => y > STANDARD_ROOM_HEIGHT + 0.01),
    [scans]
  );

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top','bottom']}>
        <View style={styles.header}>
          <Text style={styles.title}>Batch 2 · Multi-Room Overview — Vertical Alignment</Text>
          <Text style={styles.subtitle}>
            RoomShell = source of truth · h={STANDARD_ROOM_HEIGHT}m · 5 preset (kids×3, kitchen, bedroom)
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.scanRow}>
            {LAYOUT.map(({ id }) => {
              const y = scans[id];
              const ok = y !== undefined && y <= STANDARD_ROOM_HEIGHT + 0.01;
              return (
                <View key={id} style={[styles.scanChip, { borderColor: ok ? '#7AF0AF' : '#FFB347' }]}>
                  <Text style={styles.scanChipTitle}>{id}</Text>
                  <Text style={[styles.scanChipVal, { color: ok ? '#7AF0AF' : '#FFB347' }]}>
                    maxY={y !== undefined ? y.toFixed(2) : '…'} · {ok ? 'FIT' : (y === undefined ? '' : 'OVER')}
                  </Text>
                </View>
              );
            })}
          </ScrollView>
          {overshoots.length > 0 && (
            <Text style={styles.warn}>
              ⚠ Overshoot: {overshoots.map(([k,v]) => `${k}=${v.toFixed(2)}m`).join(', ')}
            </Text>
          )}
        </View>
        {assets && (
          <Canvas
            shadows
            camera={{ position: [11, 9, 12], fov: 45 }}
            gl={{ antialias: true, alpha: false }}
            onCreated={(s: any) => {
              applyRendererQuality(s.gl, s.scene);
              s.scene.background = new THREE.Color('#DCD3BF');
            }}
          >
            <ambientLight intensity={0.55} color="#FFF6E5" />
            <hemisphereLight args={['#FFF2D9', '#8A7458', 0.9]} />
            <directionalLight
              position={[10, 18, 10]} intensity={1.35} color="#FFF3D8" castShadow
              shadow-mapSize-width={2048} shadow-mapSize-height={2048}
              shadow-camera-left={-20} shadow-camera-right={20}
              shadow-camera-top={20} shadow-camera-bottom={-20}
              shadow-camera-near={0.5} shadow-camera-far={60}
            />
            <directionalLight position={[-8, 12, -6]} intensity={0.3} color="#D4E0F0" />
            <Suspense fallback={null}>
              {LAYOUT.map((room) => {
                const b = getPresetBbox(room.id);
                const w = b ? (b.max[0]-b.min[0]) + 0.4 : 4.0;
                const d = b ? (b.max[2]-b.min[2]) + 0.4 : 4.0;
                return (
                  <React.Fragment key={room.id}>
                    <RoomShellStd x={room.x} z={room.z} w={w} d={d} />
                    <PresetGLB id={room.id} x={room.x} z={room.z} onScan={onScan} />
                  </React.Fragment>
                );
              })}
            </Suspense>
            {/* Ceiling reference: continuous wireframe plane at STANDARD_ROOM_HEIGHT */}
            <mesh position={[0, STANDARD_ROOM_HEIGHT, 0]} rotation={[-Math.PI/2, 0, 0]}>
              <planeGeometry args={[32, 20, 32, 20]} />
              <meshBasicMaterial color="#00FF88" transparent opacity={0.28} wireframe />
            </mesh>
            {/* Floor reference: perfectly complanar y=0 */}
            <mesh position={[0, 0.002, 0]} rotation={[-Math.PI/2, 0, 0]}>
              <planeGeometry args={[32, 20, 32, 20]} />
              <meshBasicMaterial color="#FF5544" transparent opacity={0.10} wireframe />
            </mesh>
            <OrbitControls
              enablePan enableZoom enableRotate enableDamping
              minDistance={6} maxDistance={45}
              maxPolarAngle={Math.PI/2.05}
              target={[0, 1.35, 0]}
              makeDefault
            />
          </Canvas>
        )}
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#EDE7DA' },
  header: {
    position: 'absolute', top: 12, left: 12, right: 12, zIndex: 10,
    backgroundColor: 'rgba(15,22,20,0.88)', padding: 10, borderRadius: 10,
  },
  title: { color: '#7AF0AF', fontSize: 12, fontWeight: '700' },
  subtitle: { color: '#F0EDE3', fontSize: 10, marginTop: 2 },
  scanRow: { marginTop: 8, flexGrow: 0 },
  scanChip: {
    borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4,
    marginRight: 6, backgroundColor: 'rgba(255,255,255,0.05)',
  },
  scanChipTitle: { color: '#F0EDE3', fontSize: 9, fontWeight: '600' },
  scanChipVal: { fontSize: 9, marginTop: 1, fontWeight: '700' },
  warn: { color: '#FFB347', fontSize: 10, marginTop: 6, fontWeight: '700' },
});
