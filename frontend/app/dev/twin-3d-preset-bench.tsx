/**
 * Digital Twin V2 — Room Preset POC (iter 44)
 * Route: /dev/twin-3d-preset-bench
 *
 * Confronto LOD0 vs LOD1 di kitchen_01 + benchmark HUD + hotspot POC.
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports, react/no-unknown-property, global-require */
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas, useLoader, useFrame, useThree } from '@react-three/fiber/native';
import { OrbitControls, ContactShadows } from '@react-three/drei/native';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Asset } from 'expo-asset';

const LOD0 = require('@/assets/3d/presets/kitchen_01.glb');
const LOD1 = require('@/assets/3d/presets/kitchen_01_lod1.glb');

// Hotspot registry per kitchen_01 (coordinate LOCALI, in metri, Y=0 al pavimento)
// Bbox modello: X 4.06m, Y 2.40m, Z 3.43m. Hotspot approssimati dal layout tipico.
const KITCHEN_01_HOTSPOTS = [
  { id: 'fridge',      deviceType: 'fridge',      lx: -1.60, ly: 1.00, lz: -1.30, radius: 0.45, label: 'Frigo' },
  { id: 'oven',        deviceType: 'oven',        lx:  0.20, ly: 0.35, lz: -1.55, radius: 0.30, label: 'Forno' },
  { id: 'cooktop',     deviceType: 'cooktop',     lx:  0.20, ly: 0.90, lz: -1.55, radius: 0.30, label: 'Piano cottura' },
  { id: 'dishwasher',  deviceType: 'dishwasher',  lx:  1.20, ly: 0.45, lz: -1.55, radius: 0.30, label: 'Lavastoviglie' },
  { id: 'sink',        deviceType: 'sink',        lx: -0.60, ly: 0.90, lz: -1.55, radius: 0.30, label: 'Lavello' },
];

// Preload helper con MeshoptDecoder per LOD1
async function preload(mod: number): Promise<string> {
  const a = Asset.fromModule(mod);
  if (!a.localUri) await a.downloadAsync();
  return a.localUri || a.uri;
}

function PresetGLB({ uri, onLoaded }: { uri: string; onLoaded?: (stats: { tris: number; verts: number; meshes: number }) => void }) {
  const gltf: any = useLoader(GLTFLoader, uri, (loader: any) => {
    try { loader.setMeshoptDecoder(MeshoptDecoder); } catch { /* ignore */ }
  });
  useEffect(() => {
    let tris = 0, verts = 0, meshes = 0;
    gltf.scene.traverse((o: any) => {
      if (o.isMesh) {
        meshes += 1;
        o.castShadow = true; o.receiveShadow = true;
        const g = o.geometry;
        if (g?.attributes?.position) {
          verts += g.attributes.position.count;
          const idx = g.index ? g.index.count : g.attributes.position.count;
          tris += Math.floor(idx / 3);
        }
      }
    });
    onLoaded?.({ tris, verts, meshes });
  }, [gltf, onLoaded]);
  return <primitive object={gltf.scene} />;
}

function Hotspots({ onPick }: { onPick: (h: typeof KITCHEN_01_HOTSPOTS[number]) => void }) {
  return (
    <group>
      {KITCHEN_01_HOTSPOTS.map((h) => (
        <mesh
          key={h.id}
          position={[h.lx, h.ly, h.lz]}
          onClick={(e: any) => { e.stopPropagation(); onPick(h); }}
        >
          <sphereGeometry args={[h.radius, 16, 12]} />
          <meshBasicMaterial color="#248A59" transparent opacity={0.18} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

function RoomShellSimple() {
  // Cucina 4.4 × 3.5 m, walls 2.6m
  const w = 4.4, l = 3.5, h = 2.6, t = 0.08;
  return (
    <group>
      <mesh receiveShadow rotation={[-Math.PI/2, 0, 0]} position={[0, 0.001, 0]}>
        <planeGeometry args={[w, l]} />
        <meshStandardMaterial color="#B58860" roughness={0.7} />
      </mesh>
      <mesh position={[0, h/2, -l/2 - t/2]} castShadow receiveShadow>
        <boxGeometry args={[w + t*2, h, t]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
      <mesh position={[-w/2 - t/2, h/2, 0]} castShadow receiveShadow>
        <boxGeometry args={[t, h, l]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
      <mesh position={[w/2 + t/2, h/2, 0]} castShadow receiveShadow>
        <boxGeometry args={[t, h, l]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
    </group>
  );
}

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
      let tris = 0, meshes = 0;
      scene.traverse((o: any) => { if (o.isMesh) { meshes++; const g = o.geometry; if (g?.attributes?.position) { const idx = g.index ? g.index.count : g.attributes.position.count; tris += Math.floor(idx / 3); } } });
      const info: any = (gl as any).info;
      onSample({
        fps: frames.current,
        frameTime: (1000 / Math.max(1, frames.current)).toFixed(1),
        tris, meshes,
        drawCalls: drawCalls.current,
        geometries: info?.memory?.geometries ?? 0,
        textures: info?.memory?.textures ?? 0,
      });
      frames.current = 0; last.current = now;
    }
  });
  return null;
}

export default function Twin3DPresetBench() {
  const router = useRouter();
  const [lodLevel, setLodLevel] = useState<'lod0' | 'lod1'>('lod0');
  const [uri, setUri] = useState<string | null>(null);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [presetStats, setPresetStats] = useState<any>(null);
  const [bench, setBench] = useState<any>({ fps: 0, frameTime: '-', tris: 0, drawCalls: 0, geometries: 0, textures: 0 });
  const [picked, setPicked] = useState<any>(null);

  useEffect(() => {
    let cancelled = false;
    const t0 = performance.now();
    setUri(null); setLoadMs(null); setPresetStats(null);
    (async () => {
      try {
        const u = await preload(lodLevel === 'lod0' ? LOD0 : LOD1);
        if (!cancelled) { setUri(u); setLoadMs(Math.round(performance.now() - t0)); }
      } catch (e) { console.warn(e); }
    })();
    return () => { cancelled = true; };
  }, [lodLevel]);

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.canvasWrap}>
          {!uri ? (
            <View style={styles.center}><ActivityIndicator size="large" color="#248A59" /><Text style={styles.loadingText}>Loading {lodLevel}…</Text></View>
          ) : (
            <Canvas
              key={lodLevel}
              shadows
              camera={{ position: [5.5, 3.5, 6.5], fov: 50, near: 0.1, far: 100 }}
              gl={{ antialias: true, alpha: false }}
              onCreated={(s: any) => s.gl.setClearColor('#F0EDE3')}
            >
              <ambientLight intensity={0.35} />
              <hemisphereLight args={['#F6F0E0', '#B0A184', 0.55]} />
              <directionalLight
                position={[8, 12, 6]} intensity={1.15} castShadow
                shadow-mapSize-width={2048} shadow-mapSize-height={2048}
                shadow-camera-left={-8} shadow-camera-right={8}
                shadow-camera-top={8} shadow-camera-bottom={-8}
              />
              <directionalLight position={[-5, 7, -3]} intensity={0.35} />
              <RoomShellSimple />
              <Suspense fallback={null}>
                <PresetGLB uri={uri} onLoaded={setPresetStats} />
              </Suspense>
              <Hotspots onPick={setPicked} />
              <ContactShadows position={[0, 0.008, 0]} opacity={0.35} scale={8} blur={2.8} far={3.5} />
              <OrbitControls enablePan enableZoom enableRotate enableDamping dampingFactor={0.1} minDistance={2} maxDistance={20} maxPolarAngle={Math.PI / 2.05} target={[0, 0.8, 0]} />
              <Bench onSample={setBench} />
            </Canvas>
          )}

          <View style={styles.topBar}>
            <Pressable style={styles.iconBtn} onPress={() => router.back()}><Ionicons name="chevron-back" size={22} color="#FFF" /></Pressable>
            <View style={styles.titleBox}>
              <Text style={styles.title}>kitchen_01 · {lodLevel.toUpperCase()}</Text>
              <Text style={styles.subtitle}>{presetStats ? `${presetStats.tris.toLocaleString()} tris · ${presetStats.meshes} meshes` : 'loading…'}</Text>
            </View>
          </View>

          <View style={styles.hud}>
            <Text style={styles.hudRow}><Text style={styles.hudK}>FPS  </Text>{bench.fps}   <Text style={styles.hudK}>frame  </Text>{bench.frameTime}ms</Text>
            <Text style={styles.hudRow}><Text style={styles.hudK}>tris  </Text>{bench.tris.toLocaleString()}   <Text style={styles.hudK}>draws  </Text>{bench.drawCalls}</Text>
            <Text style={styles.hudRow}><Text style={styles.hudK}>geom  </Text>{bench.geometries}   <Text style={styles.hudK}>tex  </Text>{bench.textures}</Text>
            <Text style={styles.hudRow}><Text style={styles.hudK}>load  </Text>{loadMs ?? '…'}ms</Text>
          </View>

          <View style={styles.switcher}>
            <Pressable onPress={() => setLodLevel('lod0')} style={[styles.pill, lodLevel === 'lod0' && styles.pillActive]}>
              <Text style={[styles.pillText, lodLevel === 'lod0' && styles.pillTextActive]}>LOD0 · Room</Text>
            </Pressable>
            <Pressable onPress={() => setLodLevel('lod1')} style={[styles.pill, lodLevel === 'lod1' && styles.pillActive]}>
              <Text style={[styles.pillText, lodLevel === 'lod1' && styles.pillTextActive]}>LOD1 · Overview</Text>
            </Pressable>
          </View>

          {picked && (
            <View style={styles.pickCard}>
              <View style={styles.pickHeader}>
                <Ionicons name="cube-outline" size={18} color="#248A59" />
                <Text style={styles.pickTitle}>{picked.label}</Text>
                <Pressable onPress={() => setPicked(null)} hitSlop={10}><Ionicons name="close" size={20} color="#4A5450" /></Pressable>
              </View>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>deviceType: </Text>{picked.deviceType}</Text>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>hotspotId: </Text>{picked.id}</Text>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>local: </Text>({picked.lx.toFixed(2)}, {picked.ly.toFixed(2)}, {picked.lz.toFixed(2)})</Text>
            </View>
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
  hud: { position: 'absolute', top: 68, right: 12, backgroundColor: 'rgba(255,255,255,0.94)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, minWidth: 170 },
  hudRow: { fontFamily: 'monospace', fontSize: 11, color: '#0F1614', lineHeight: 16 },
  hudK: { color: '#248A59', fontWeight: '700' },
  switcher: { position: 'absolute', bottom: 20, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 8 },
  pill: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.9)', borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)' },
  pillActive: { backgroundColor: '#248A59', borderColor: '#248A59' },
  pillText: { fontSize: 13, fontWeight: '600', color: '#4A5450' },
  pillTextActive: { color: '#FFF' },
  pickCard: { position: 'absolute', bottom: 80, left: 16, right: 16, backgroundColor: '#FFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: 'rgba(36,138,89,0.25)' },
  pickHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  pickTitle: { flex: 1, color: '#0F1614', fontSize: 14, fontWeight: '700' },
  pickRow: { color: '#4A5450', fontSize: 11, fontFamily: 'monospace', marginTop: 1 },
  pickLabel: { color: '#248A59', fontWeight: '700' },
});
