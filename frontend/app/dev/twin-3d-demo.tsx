/**
 * Digital Twin V2 — Kitchen POC (iter 39, Aug 2026)
 *
 * ⚠ Isolato: raggiungibile solo via deep-link /dev/twin-3d-demo.
 * Nessuna modifica al Twin 2.5D esistente, all'onboarding, all'auth o al
 * navigation principale. Questa è la validazione visiva del pacchetto GLB
 * fornito dall'utente prima di procedere con il full Digital Twin V2.
 *
 * WORLD SCALE: 1 unit = 1 m, Y-up, forward -Z. Nessun ridimensionamento
 * arbitrario degli asset — usano le loro dimensioni reali dal GLB.
 *
 * Composizione: cucina rettangolare 4.4×3.6m con:
 *   • Pavimento + 2 pareti "L" (backsplash sopra il lavello)
 *   • Blocco cottura sul muro lungo: base_cabinet + sink + hob +
 *     built-in oven sotto + hood a soffitto + backsplash tile
 *   • Frigo double-door in angolo
 *   • Wall cabinets (pensili) sopra il blocco cottura
 *   • Isola centrale con pendant lights
 *   • Zona pranzo: dining_table + 4 dining_chair + finestra
 *
 * CAMERA: orbit con target al baricentro. Vista iniziale prospettica alta.
 */
/* eslint-disable @typescript-eslint/no-require-imports, global-require, react/no-unknown-property, @typescript-eslint/no-unused-vars, @typescript-eslint/no-explicit-any -- POC file: R3F primitives + guarded dynamic asset loading. */
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas, useLoader, useThree, useFrame } from '@react-three/fiber/native';
import { OrbitControls, ContactShadows } from '@react-three/drei/native';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Asset } from 'expo-asset';

// ── Kitchen asset registry (M1 scope: solo cucina) ─────────────────────
// Chiavi = alias, valori = require() del GLB. Metro bundle-time.
// I nomi devono combaciare 1:1 con i file nel pack dell'utente.
const ASSET_MODULES = {
  wall: require('@/assets/3d/kitchen/wall_panel_1m.glb'),
  floorTile: require('@/assets/3d/kitchen/floor_tile_60x60.glb'),
  backsplash: require('@/assets/3d/kitchen/backsplash_tile_30x60.glb'),
  window: require('@/assets/3d/kitchen/window_120x100.glb'),
  door: require('@/assets/3d/kitchen/interior_door.glb'),
  baseCab: require('@/assets/3d/kitchen/base_cabinet_60.glb'),
  wallCab: require('@/assets/3d/kitchen/wall_cabinet_60.glb'),
  tallPantry: require('@/assets/3d/kitchen/tall_pantry_60.glb'),
  countertop: require('@/assets/3d/kitchen/countertop_120.glb'),
  island: require('@/assets/3d/kitchen/kitchen_island.glb'),
  sink: require('@/assets/3d/kitchen/sink_single_bowl.glb'),
  faucet: require('@/assets/3d/kitchen/faucet_gooseneck.glb'),
  hob: require('@/assets/3d/kitchen/cooktop_4zone.glb'),
  oven: require('@/assets/3d/kitchen/oven_builtin.glb'),
  hood: require('@/assets/3d/kitchen/range_hood.glb'),
  fridge: require('@/assets/3d/kitchen/refrigerator_double_door.glb'),
  dishwasher: require('@/assets/3d/kitchen/dishwasher.glb'),
  microwave: require('@/assets/3d/kitchen/microwave.glb'),
  table: require('@/assets/3d/kitchen/dining_table_140.glb'),
  chair: require('@/assets/3d/kitchen/dining_chair.glb'),
  barStool: require('@/assets/3d/kitchen/bar_stool.glb'),
  pendant: require('@/assets/3d/kitchen/pendant_lamp.glb'),
  shelf: require('@/assets/3d/kitchen/floating_shelf.glb'),
  plant: require('@/assets/3d/kitchen/plant_pot.glb'),
  kettle: require('@/assets/3d/kitchen/kettle.glb'),
  coffee: require('@/assets/3d/kitchen/coffee_machine.glb'),
  toaster: require('@/assets/3d/kitchen/toaster.glb'),
  trash: require('@/assets/3d/kitchen/trash_bin.glb'),
  placeSetting: require('@/assets/3d/kitchen/place_setting.glb'),
  mat: require('@/assets/3d/kitchen/kitchen_mat.glb'),
} as const;

type AssetKey = keyof typeof ASSET_MODULES;
type UriMap = Record<AssetKey, string>;

// ── Palette HomeTPM ──────────────────────────────────────────────────
const PAL = {
  floor: '#D9CFB8',
  wall: '#F5F3EC',
  cabinet: '#E9E4DA',
  countertop: '#B6B4A8',
  island: '#2E4739',
  metal: '#B5B7BA',
  wood: '#8B6A4B',
  chair: '#4A5450',
  black: '#1F2723',
  brass: '#C79A5A',
  ceramic: '#F0E9DD',
};

// ── Preload di tutti i GLB → URI locali ─────────────────────────────
async function preloadAssets(): Promise<UriMap> {
  const entries = Object.entries(ASSET_MODULES) as [AssetKey, number][];
  const results = await Promise.all(
    entries.map(async ([key, mod]) => {
      const a = Asset.fromModule(mod);
      if (!a.localUri) await a.downloadAsync();
      return [key, a.localUri || a.uri] as const;
    })
  );
  const map = {} as UriMap;
  for (const [k, uri] of results) (map as any)[k] = uri;
  return map;
}

// ── Helper: carica GLB con material override runtime ────────────────
// Metrics accumulator per triangoli / meshes / draw calls stimati.
type Metrics = { meshes: number; triangles: number };
const METRICS: Metrics = { meshes: 0, triangles: 0 };

function GLB({
  uri, position = [0, 0, 0], rotationY = 0, tint, scale = 1, castShadow = true, receiveShadow = false,
}: {
  uri: string;
  position?: [number, number, number];
  rotationY?: number;
  tint?: string;
  scale?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}) {
  const gltf: any = useLoader(GLTFLoader, uri);
  const scene = useMemo(() => {
    const c = gltf.scene.clone(true);
    c.traverse((o: any) => {
      if (o.isMesh) {
        o.castShadow = castShadow;
        o.receiveShadow = receiveShadow;
        if (tint) {
          o.material = new THREE.MeshStandardMaterial({
            color: tint,
            roughness: tint === PAL.metal || tint === PAL.brass ? 0.35 : 0.72,
            metalness: tint === PAL.metal ? 0.7 : tint === PAL.brass ? 0.55 : 0.03,
          });
        }
        // Contabilizza triangoli 1 volta per mesh
        const g = o.geometry;
        if (g && g.attributes && g.attributes.position) {
          const idx = g.index ? g.index.count : g.attributes.position.count;
          METRICS.triangles += idx / 3;
          METRICS.meshes += 1;
        }
      }
    });
    return c;
  }, [gltf, tint, castShadow, receiveShadow]);
  return <primitive object={scene} position={position} rotation-y={rotationY} scale={scale} />;
}

// ── Kitchen scene composition ────────────────────────────────────────
function KitchenScene({ uris, view }: { uris: UriMap; view: 'persp' | 'top' | 'front' | 'iso' }) {
  const { camera } = useThree();
  useEffect(() => {
    const target = new THREE.Vector3(0, 0.9, 0);
    if (view === 'top') camera.position.set(0.01, 9, 0.01);
    else if (view === 'front') camera.position.set(0, 1.5, 6);
    else if (view === 'iso') camera.position.set(5, 4.5, 5);
    else camera.position.set(4.2, 3.2, 5.2);
    camera.lookAt(target);
    (camera as any).updateProjectionMatrix?.();
  }, [camera, view]);

  return (
    <>
      {/* Lighting: ambient + hemi (skylight simulato) + key + fill */}
      <ambientLight intensity={0.45} />
      <hemisphereLight args={['#FFFFFF', '#BFB59A', 0.5]} />
      <directionalLight
        position={[3, 5, 3]}
        intensity={0.9}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-5}
        shadow-camera-right={5}
        shadow-camera-top={5}
        shadow-camera-bottom={-5}
      />
      <directionalLight position={[-3, 4, -2]} intensity={0.3} />

      {/* Pavimento — piano solido con tint legno */}
      <mesh receiveShadow position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[5.2, 4.4]} />
        <meshStandardMaterial color={PAL.floor} roughness={0.85} />
      </mesh>

      {/* Tappeto zona pranzo */}
      <GLB uri={uris.mat} position={[0.1, 0.005, 1.3]} tint="#8A6E45" />

      {/* Back wall (Z = -1.8), 5 pannelli 1m */}
      <group position={[0, 0, -1.8]}>
        {[-2, -1, 0, 1, 2].map((x) => (
          <GLB key={`bw-${x}`} uri={uris.wall} position={[x * 0.9, 0, 0]} tint={PAL.wall} receiveShadow />
        ))}
      </group>

      {/* Left wall (X = -2.4), 3 pannelli */}
      <group position={[-2.4, 0, 0]}>
        {[-1, 0, 1].map((z) => (
          <GLB key={`lw-${z}`} uri={uris.wall} position={[0, 0, z * 0.9]} rotationY={Math.PI / 2} tint={PAL.wall} receiveShadow />
        ))}
      </group>

      {/* Finestra sulla parete di sinistra */}
      <GLB uri={uris.window} position={[-2.35, 1.0, 0.5]} rotationY={Math.PI / 2} tint={PAL.wall} />

      {/* Porta interna sulla parete destra */}
      <GLB uri={uris.door} position={[2.35, 0, 1.4]} rotationY={-Math.PI / 2} tint={PAL.wood} />

      {/* ── Blocco cottura sul back wall ─────────────────────────── */}
      {/* 4 base cabinets (60cm ciascuno) */}
      {[-1.05, -0.35, 0.35, 1.05].map((x, i) => (
        <GLB key={`bc-${i}`} uri={uris.baseCab} position={[x, 0, -1.6]} tint={PAL.cabinet} />
      ))}
      {/* Countertops (2×120cm) */}
      <GLB uri={uris.countertop} position={[-0.6, 0, -1.6]} tint={PAL.countertop} />
      <GLB uri={uris.countertop} position={[0.6, 0, -1.6]} tint={PAL.countertop} />
      {/* Lavello + rubinetto */}
      <GLB uri={uris.sink} position={[-0.9, 0.92, -1.6]} tint={PAL.metal} />
      <GLB uri={uris.faucet} position={[-0.9, 0.95, -1.72]} tint={PAL.metal} />
      {/* Piano cottura */}
      <GLB uri={uris.hob} position={[0.5, 0.92, -1.6]} tint={PAL.black} />
      {/* Forno da incasso */}
      <GLB uri={uris.oven} position={[0.5, 0.1, -1.6]} tint={PAL.metal} />
      {/* Cappa */}
      <GLB uri={uris.hood} position={[0.5, 1.9, -1.72]} tint={PAL.metal} />

      {/* Pensili sopra il piano cottura (evita sopra lavello per finestra visiva) */}
      {[-1.05, -0.35, 1.05].map((x, i) => (
        <GLB key={`wc-${i}`} uri={uris.wallCab} position={[x, 1.55, -1.68]} tint={PAL.cabinet} />
      ))}
      {/* Backsplash */}
      {[-1.4, -0.7, 0, 0.7, 1.4].map((x, i) => (
        <GLB key={`bs-${i}`} uri={uris.backsplash} position={[x, 1.1, -1.74]} tint="#EFEAE0" />
      ))}
      {/* Floating shelf accanto alla cappa */}
      <GLB uri={uris.shelf} position={[1.6, 1.5, -1.72]} tint={PAL.wood} />

      {/* Lavastoviglie */}
      <GLB uri={uris.dishwasher} position={[1.35, 0, -1.6]} tint={PAL.cabinet} />

      {/* Tall pantry (colonna alta) in angolo destro-fondo */}
      <GLB uri={uris.tallPantry} position={[1.85, 0, -1.5]} tint={PAL.cabinet} />

      {/* Frigo double door in angolo (sinistra-fondo) */}
      <GLB uri={uris.fridge} position={[-1.85, 0, -1.35]} tint={PAL.metal} />

      {/* Microonde */}
      <GLB uri={uris.microwave} position={[-1.35, 0.94, -1.6]} tint={PAL.black} />

      {/* Coffee machine e toaster sul countertop */}
      <GLB uri={uris.coffee} position={[-0.35, 0.94, -1.6]} tint={PAL.metal} />
      <GLB uri={uris.toaster} position={[1.35, 0.94, -1.5]} tint={PAL.metal} />

      {/* Trash bin sotto */}
      <GLB uri={uris.trash} position={[1.9, 0, 0.6]} tint={PAL.metal} />

      {/* ── Isola centrale ─────────────────────────────────────── */}
      <GLB uri={uris.island} position={[0, 0, 0]} tint={PAL.island} />
      <GLB uri={uris.pendant} position={[-0.5, 2.2, 0]} tint={PAL.brass} />
      <GLB uri={uris.pendant} position={[0.5, 2.2, 0]} tint={PAL.brass} />
      <GLB uri={uris.kettle} position={[0.35, 0.95, 0.15]} tint={PAL.metal} />
      <GLB uri={uris.plant} position={[-0.4, 0.95, -0.1]} tint="#B7C9A0" />
      {/* 2 sgabelli sul lato pranzo dell'isola */}
      <GLB uri={uris.barStool} position={[-0.45, 0, 0.7]} tint={PAL.chair} />
      <GLB uri={uris.barStool} position={[0.45, 0, 0.7]} tint={PAL.chair} />

      {/* ── Zona pranzo davanti (Z = 1.5) ─────────────────────── */}
      <GLB uri={uris.table} position={[0, 0, 1.5]} tint={PAL.wood} />
      {/* 4 sedie */}
      <GLB uri={uris.chair} position={[-0.75, 0, 1.5]} rotationY={-Math.PI / 2} tint={PAL.chair} />
      <GLB uri={uris.chair} position={[0.75, 0, 1.5]} rotationY={Math.PI / 2} tint={PAL.chair} />
      <GLB uri={uris.chair} position={[0, 0, 0.9]} tint={PAL.chair} />
      <GLB uri={uris.chair} position={[0, 0, 2.1]} rotationY={Math.PI} tint={PAL.chair} />
      {/* Place settings sul tavolo */}
      <GLB uri={uris.placeSetting} position={[-0.35, 0.75, 1.5]} tint={PAL.ceramic} />
      <GLB uri={uris.placeSetting} position={[0.35, 0.75, 1.5]} rotationY={Math.PI} tint={PAL.ceramic} />

      {/* Contact shadows */}
      <ContactShadows position={[0, 0.01, 0]} opacity={0.4} scale={9} blur={2.5} far={2.5} />

      <OrbitControls
        enablePan
        enableZoom
        enableRotate
        enableDamping
        dampingFactor={0.08}
        minDistance={2.5}
        maxDistance={16}
        maxPolarAngle={Math.PI / 2.05}
        target={[0, 0.9, 0]}
      />
    </>
  );
}

// ── FPS counter overlay ──────────────────────────────────────────────
function FPSCounter({ onSample }: { onSample: (fps: number) => void }) {
  const last = useRef(performance.now());
  const frames = useRef(0);
  useFrame(() => {
    frames.current += 1;
    const now = performance.now();
    if (now - last.current >= 1000) {
      onSample(frames.current);
      frames.current = 0;
      last.current = now;
    }
  });
  return null;
}

// ── Scene stats reporter — legge METRICS accumulato dai GLB helpers ─
function StatsReporter({ onReport }: { onReport: (m: Metrics) => void }) {
  useEffect(() => {
    const t = setTimeout(() => {
      onReport({ meshes: METRICS.meshes, triangles: Math.round(METRICS.triangles) });
    }, 800);
    return () => clearTimeout(t);
  }, [onReport]);
  return null;
}

// ── Screen root ──────────────────────────────────────────────────────
export default function Twin3DDemo() {
  const router = useRouter();
  const params = useLocalSearchParams<{ view?: string }>();
  const initialView = ((params.view as 'persp' | 'top' | 'front' | 'iso') || 'persp');
  const [view, setView] = useState<'persp' | 'top' | 'front' | 'iso'>(initialView);
  const [fps, setFps] = useState<number>(0);
  const [stats, setStats] = useState<Metrics>({ meshes: 0, triangles: 0 });
  const [t0] = useState<number>(() => performance.now());
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [uris, setUris] = useState<UriMap | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Reset metrics on view change (scene si smonta)
  useEffect(() => {
    METRICS.meshes = 0;
    METRICS.triangles = 0;
  }, [view]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const map = await preloadAssets();
        if (!cancelled) setUris(map);
      } catch (e: any) {
        if (!cancelled) setErr(String(e?.message || e));
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (err) {
    return (
      <SafeAreaView style={styles.root}>
        <Stack.Screen options={{ title: 'Twin V2 · Kitchen POC' }} />
        <View style={styles.errorBox}>
          <Ionicons name="warning" size={40} color="#B23A48" />
          <Text style={styles.errorTitle}>Errore caricamento asset</Text>
          <Text style={styles.errorText}>{err}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!uris) {
    return (
      <SafeAreaView style={styles.root}>
        <Stack.Screen options={{ title: 'Twin V2 · Kitchen POC' }} />
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color="#248A59" />
          <Text style={styles.loadingText}>Preload 30 GLB…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Twin V2 · Kitchen POC', headerBackTitle: 'Back' }} />
      <SafeAreaView style={styles.root} edges={['bottom']}>
        <View style={styles.canvasWrap}>
          <Canvas
            shadows
            camera={{ position: [4.2, 3.2, 5.2], fov: 45, near: 0.1, far: 100 }}
            gl={{ antialias: true, alpha: false }}
            onCreated={(state: any) => {
              state.gl.setClearColor('#F0EDE3');
              if (loadedAt === null) setLoadedAt(performance.now() - t0);
            }}
          >
            <Suspense fallback={null}>
              <KitchenScene uris={uris} view={view} />
              <FPSCounter onSample={setFps} />
              <StatsReporter onReport={setStats} />
            </Suspense>
          </Canvas>

          {/* HUD info */}
          <View style={styles.hud} pointerEvents="none">
            <Text style={styles.hudText}>HomeTPM · Digital Twin V2 · Kitchen POC</Text>
            <Text style={styles.hudSub}>
              {fps > 0 ? `${fps} FPS` : '…'} · {loadedAt ? `load ${Math.round(loadedAt)}ms` : ''}
            </Text>
            <Text style={styles.hudSub}>
              meshes {stats.meshes} · tris {stats.triangles.toLocaleString()}
            </Text>
            <Text style={styles.hudHint}>orbit · pinch zoom · two-finger pan</Text>
          </View>

          {/* Back button */}
          <Pressable style={styles.backBtn} onPress={() => router.back()}>
            <Ionicons name="chevron-back" size={22} color="#FFF" />
          </Pressable>

          {/* View switcher */}
          <View style={styles.viewSwitcher}>
            {(['persp', 'iso', 'top', 'front'] as const).map((v) => (
              <Pressable
                key={v}
                onPress={() => setView(v)}
                style={[styles.viewBtn, view === v && styles.viewBtnActive]}
              >
                <Text style={[styles.viewBtnText, view === v && styles.viewBtnTextActive]}>
                  {v === 'persp' ? 'Persp' : v === 'iso' ? 'Iso' : v === 'top' ? 'Top' : 'Front'}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F0EDE3' },
  canvasWrap: { flex: 1 },
  hud: { position: 'absolute', top: 16, left: 20, right: 80 },
  hudText: { color: '#0F1614', fontSize: 15, fontWeight: '700', letterSpacing: -0.2 },
  hudSub: { color: '#4A5450', fontSize: 12, marginTop: 2 },
  hudHint: { color: '#7B857F', fontSize: 11, marginTop: 8 },
  backBtn: {
    position: 'absolute', top: 16, right: 20, width: 40, height: 40, borderRadius: 20,
    backgroundColor: '#248A59', alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.2, shadowRadius: 8,
  },
  viewSwitcher: {
    position: 'absolute', bottom: 24, left: 20, right: 20,
    flexDirection: 'row', justifyContent: 'center', gap: 8,
  },
  viewBtn: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.85)',
    borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)',
  },
  viewBtnActive: { backgroundColor: '#248A59', borderColor: '#248A59' },
  viewBtnText: { fontSize: 13, fontWeight: '600', color: '#4A5450' },
  viewBtnTextActive: { color: '#FFF' },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: '#4A5450', fontSize: 14 },
  errorBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 8 },
  errorTitle: { color: '#B23A48', fontSize: 16, fontWeight: '700' },
  errorText: { color: '#4A5450', fontSize: 12, textAlign: 'center' },
});
