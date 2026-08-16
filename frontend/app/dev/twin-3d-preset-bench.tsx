/**
 * Digital Twin V2 — Room Preset Multi-LOD Bench (iter 45)
 * Route: /dev/twin-3d-preset-bench
 *
 * Confronto 4 Kitchen preset × 3 LOD tier (LOD0 master, LOD1 room, LOD2 overview)
 * con benchmark HUD live (FPS · draw calls · tris · GPU mem) e hotspot picking
 * su fused mesh via HotspotRegistry.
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
import { getHotspots, getPresetInfo, type Hotspot } from '@/src/twin3d/hotspot-registry';

// ── Asset table ────────────────────────────────────────────────────────────
type LODKey = 'lod0' | 'lod1' | 'lod2';
type PresetKey = 'kitchen_01' | 'kitchen_02' | 'kitchen_03' | 'kitchen_04';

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
};

const PRESETS: PresetKey[] = ['kitchen_01', 'kitchen_02', 'kitchen_03', 'kitchen_04'];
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

// ── Hotspots (box + sphere) ────────────────────────────────────────────────
function Hotspots({ hotspots, onPick, visible }: { hotspots: Hotspot[]; onPick: (h: Hotspot) => void; visible: boolean }) {
  const opacity = visible ? 0.22 : 0.0; // opacity 0 = invisible ma pickable
  return (
    <group>
      {hotspots.map((h) => {
        const color = h.confidence === 'high' ? '#248A59' : h.confidence === 'medium' ? '#F0A020' : '#D14060';
        if (h.shape === 'box') {
          const [cx, cy, cz] = h.center;
          const [sx, sy, sz] = h.size;
          return (
            <group key={h.id} position={[cx, cy, cz]} rotation={[0, h.rotation || 0, 0]}>
              <mesh onClick={(e: any) => { e.stopPropagation(); onPick(h); }}>
                <boxGeometry args={[sx, sy, sz]} />
                <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
              </mesh>
              {visible && (
                <lineSegments>
                  <edgesGeometry args={[new (require('three').BoxGeometry)(sx, sy, sz)]} />
                  <lineBasicMaterial color={color} linewidth={2} />
                </lineSegments>
              )}
            </group>
          );
        }
        return (
          <mesh
            key={h.id}
            position={[h.lx, h.ly, h.lz]}
            onClick={(e: any) => { e.stopPropagation(); onPick(h); }}
          >
            <sphereGeometry args={[h.radius, 16, 12]} />
            <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
          </mesh>
        );
      })}
    </group>
  );
}

// ── RoomShell derivato dal bbox ────────────────────────────────────────────
function RoomShell({ w, d, h }: { w: number; d: number; h: number }) {
  const t = 0.08;
  return (
    <group>
      <mesh receiveShadow rotation={[-Math.PI/2, 0, 0]} position={[0, 0.001, 0]}>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color="#B58860" roughness={0.7} />
      </mesh>
      <mesh position={[0, h/2, -d/2 - t/2]} castShadow receiveShadow>
        <boxGeometry args={[w + t*2, h, t]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
      <mesh position={[-w/2 - t/2, h/2, 0]} castShadow receiveShadow>
        <boxGeometry args={[t, h, d]} />
        <meshStandardMaterial color="#F1EDE3" roughness={0.9} />
      </mesh>
      <mesh position={[w/2 + t/2, h/2, 0]} castShadow receiveShadow>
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
  const [preset, setPreset] = useState<PresetKey>('kitchen_01');
  const [lod, setLod] = useState<LODKey>('lod0');
  const [uri, setUri] = useState<string | null>(null);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [presetStats, setPresetStats] = useState<any>(null);
  const [bench, setBench] = useState<any>({ fps: 0, frameTime: '-', tris: 0, drawCalls: 0, geometries: 0, textures: 0 });
  const [picked, setPicked] = useState<Hotspot | null>(null);
  // hotspotsVisible: null=off, true=visible, false=invisible-but-pickable (picking test)
  const [hotspotsVisible, setHotspotsVisible] = useState<boolean | null>(true);

  const hotspots = useMemo(() => getHotspots(preset), [preset]);
  const bboxInfo = useMemo(() => getPresetInfo(preset)?.bbox, [preset]);

  // Deriva dimensioni RoomShell dal bbox del preset (+ margine 20cm)
  const shellDims = useMemo(() => {
    if (!bboxInfo) return { w: 4.4, d: 3.5, h: 2.6 };
    const w = (bboxInfo.max[0] - bboxInfo.min[0]) + 0.4;
    const d = (bboxInfo.max[2] - bboxInfo.min[2]) + 0.4;
    const h = Math.max(2.4, bboxInfo.max[1] + 0.1);
    return { w, d, h };
  }, [bboxInfo]);

  useEffect(() => {
    let cancelled = false;
    const t0 = performance.now();
    setUri(null); setLoadMs(null); setPresetStats(null); setPicked(null);
    (async () => {
      try {
        const u = await preload(ASSETS[preset][lod]);
        if (!cancelled) { setUri(u); setLoadMs(Math.round(performance.now() - t0)); }
      } catch (e) { console.warn(e); }
    })();
    return () => { cancelled = true; };
  }, [preset, lod]);

  const canvasKey = `${preset}-${lod}`;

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
              camera={{ position: [5.5, 3.8, 6.8], fov: 50, near: 0.1, far: 100 }}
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
              <RoomShell w={shellDims.w} d={shellDims.d} h={shellDims.h} />
              <Suspense fallback={null}>
                <PresetGLB uri={uri} onLoaded={setPresetStats} />
              </Suspense>
              {hotspotsVisible !== null && <Hotspots hotspots={hotspots} onPick={setPicked} visible={hotspotsVisible} />}
              <ContactShadows position={[0, 0.008, 0]} opacity={0.35} scale={10} blur={2.8} far={3.5} />
              <OrbitControls enablePan enableZoom enableRotate enableDamping dampingFactor={0.1} minDistance={2} maxDistance={22} maxPolarAngle={Math.PI / 2.05} target={[0, 0.9, 0]} />
              <Bench onSample={setBench} />
            </Canvas>
          )}

          {/* Top Bar */}
          <View style={styles.topBar}>
            <Pressable style={styles.iconBtn} onPress={() => router.back()}><Ionicons name="chevron-back" size={22} color="#FFF" /></Pressable>
            <View style={styles.titleBox}>
              <Text style={styles.title}>{preset} · {lod.toUpperCase()}</Text>
              <Text style={styles.subtitle}>{presetStats ? `${presetStats.tris.toLocaleString()} tris · ${presetStats.meshes} mesh · load ${loadMs}ms` : 'loading…'}</Text>
            </View>
            <Pressable
              style={[styles.iconBtn, { backgroundColor: hotspotsVisible === true ? '#248A59' : hotspotsVisible === false ? '#F0A020' : '#8E9995' }]}
              onPress={() => setHotspotsVisible((v) => v === true ? false : v === false ? null : true)}
            >
              <Ionicons
                name={hotspotsVisible === true ? 'locate' : hotspotsVisible === false ? 'eye-off' : 'locate-outline'}
                size={20}
                color="#FFF"
              />
            </Pressable>
          </View>

          {/* HUD */}
          <View style={styles.hud}>
            <Text style={styles.hudRow}><Text style={styles.hudK}>FPS   </Text>{bench.fps}   <Text style={styles.hudK}>frame  </Text>{bench.frameTime}ms</Text>
            <Text style={styles.hudRow}><Text style={styles.hudK}>tris  </Text>{bench.tris.toLocaleString()}   <Text style={styles.hudK}>draws  </Text>{bench.drawCalls}</Text>
            <Text style={styles.hudRow}><Text style={styles.hudK}>geom  </Text>{bench.geometries}   <Text style={styles.hudK}>tex    </Text>{bench.textures}</Text>
            <Text style={styles.hudRow}><Text style={styles.hudK}>load  </Text>{loadMs ?? '…'}ms   <Text style={styles.hudK}>hs     </Text>{hotspots.length}</Text>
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

          {/* LOD switcher */}
          <View style={styles.lodSwitcher}>
            {LODS.map((l) => (
              <Pressable key={l.key} onPress={() => setLod(l.key)} style={[styles.pill, lod === l.key && styles.pillActive]}>
                <Text style={[styles.pillText, lod === l.key && styles.pillTextActive]}>{l.label}</Text>
                <Text style={[styles.pillNote, lod === l.key && styles.pillNoteActive]}>{l.note}</Text>
              </Pressable>
            ))}
          </View>

          {/* Pick Card */}
          {picked && (
            <View style={styles.pickCard}>
              <View style={styles.pickHeader}>
                <Ionicons name="cube-outline" size={18} color="#248A59" />
                <Text style={styles.pickTitle}>{picked.label}</Text>
                <Pressable onPress={() => setPicked(null)} hitSlop={10}><Ionicons name="close" size={20} color="#4A5450" /></Pressable>
              </View>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>deviceType: </Text>{picked.deviceType}</Text>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>hotspotId:  </Text>{picked.id}</Text>
              {picked.shape === 'box' ? (
                <>
                  <Text style={styles.pickRow}><Text style={styles.pickLabel}>shape:      </Text>box</Text>
                  <Text style={styles.pickRow}><Text style={styles.pickLabel}>center:     </Text>({picked.center[0].toFixed(2)}, {picked.center[1].toFixed(2)}, {picked.center[2].toFixed(2)})</Text>
                  <Text style={styles.pickRow}><Text style={styles.pickLabel}>size:       </Text>{picked.size[0].toFixed(2)}×{picked.size[1].toFixed(2)}×{picked.size[2].toFixed(2)} m</Text>
                </>
              ) : (
                <Text style={styles.pickRow}><Text style={styles.pickLabel}>local:      </Text>({picked.lx.toFixed(2)}, {picked.ly.toFixed(2)}, {picked.lz.toFixed(2)})</Text>
              )}
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>confidence: </Text>{picked.confidence}</Text>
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
  hud: { position: 'absolute', top: 68, right: 12, backgroundColor: 'rgba(255,255,255,0.94)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, minWidth: 180 },
  hudRow: { fontFamily: 'monospace', fontSize: 11, color: '#0F1614', lineHeight: 16 },
  hudK: { color: '#248A59', fontWeight: '700' },
  presetSwitcher: { position: 'absolute', bottom: 88, left: 0, right: 0, maxHeight: 44 },
  presetSwitcherContent: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  presetPill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.9)', borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)' },
  presetPillActive: { backgroundColor: '#0F1614', borderColor: '#0F1614' },
  presetPillText: { fontSize: 12, fontWeight: '600', color: '#4A5450' },
  presetPillTextActive: { color: '#FFF' },
  lodSwitcher: { position: 'absolute', bottom: 20, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 8 },
  pill: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.9)', borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)', alignItems: 'center', minWidth: 88 },
  pillActive: { backgroundColor: '#248A59', borderColor: '#248A59' },
  pillText: { fontSize: 13, fontWeight: '700', color: '#4A5450' },
  pillTextActive: { color: '#FFF' },
  pillNote: { fontSize: 10, color: '#8E9995', marginTop: 1 },
  pillNoteActive: { color: 'rgba(255,255,255,0.85)' },
  pickCard: { position: 'absolute', bottom: 140, left: 16, right: 16, backgroundColor: '#FFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: 'rgba(36,138,89,0.25)' },
  pickHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  pickTitle: { flex: 1, color: '#0F1614', fontSize: 14, fontWeight: '700' },
  pickRow: { color: '#4A5450', fontSize: 11, fontFamily: 'monospace', marginTop: 1 },
  pickLabel: { color: '#248A59', fontWeight: '700' },
});
