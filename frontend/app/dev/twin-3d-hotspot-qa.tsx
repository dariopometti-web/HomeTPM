/**
 * Digital Twin V2 — Hotspot QA Harness (iter 46)
 * Route: /dev/twin-3d-hotspot-qa?preset=kitchen_02&view=top
 *
 * Orthographic renderer usato dal main agent per la validazione automatica
 * degli hotspot. NON è pensato per l'utente finale.
 *
 * Camera:
 *   • view=top  → ortho verticale, guarda giù (asse -Y), frame = bbox XZ + 20cm
 *   • view=front → ortho orizzontale, guarda da +Z verso -Z, frame = bbox XY
 *
 * Rendering deterministico:
 *   • camera fissa, no orbit controls
 *   • luce ambientale uniforme (no shadow, no ombre)
 *   • RoomShell nascosto (solo mesh preset visibile)
 *   • overlay griglia con label metriche
 */
/* eslint-disable @typescript-eslint/no-explicit-any, react/no-unknown-property, global-require */
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Canvas, useLoader, useThree } from '@react-three/fiber/native';
import { OrthographicCamera } from '@react-three/drei/native';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Asset } from 'expo-asset';
import { getPresetBbox } from '@/src/twin3d/device-anchors';

type PresetKey = 'kitchen_01' | 'kitchen_02' | 'kitchen_03' | 'kitchen_04' | 'kitchen_05' | 'bedroom_01' | 'bedroom_02' | 'bedroom_03' | 'kids_bedroom_01' | 'kids_bedroom_02' | 'kids_bedroom_03' | 'dining_01' | 'living_01' | 'living_02';
type ViewMode = 'top' | 'front';

// Test hotspots to overlay (passed via URL): hs=x,y,z,label|x,y,z,label|...
function parseHotspots(hs: string | undefined) {
  if (!hs) return [];
  return hs.split('|').map((s, i) => {
    const parts = s.split(',');
    return {
      x: parseFloat(parts[0]),
      y: parseFloat(parts[1]),
      z: parseFloat(parts[2]),
      label: parts[3] || `h${i}`,
      radius: parts[4] ? parseFloat(parts[4]) : 0.15,
      color: parts[5] || '#FF0055',
    };
  });
}

function OverlayHotspots({ items }: { items: any[] }) {
  return (
    <group>
      {items.map((h, i) => (
        <group key={i} position={[h.x, h.y, h.z]}>
          <mesh>
            <sphereGeometry args={[h.radius, 16, 12]} />
            <meshBasicMaterial color={h.color} transparent opacity={0.55} depthWrite={false} depthTest={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

const ASSETS: Record<PresetKey, number> = {
  kitchen_01: require('@/assets/3d/presets/kitchen_01.glb'),
  kitchen_02: require('@/assets/3d/presets/kitchen_02.glb'),
  kitchen_03: require('@/assets/3d/presets/kitchen_03.glb'),
  kitchen_04: require('@/assets/3d/presets/kitchen_04.glb'),
  kitchen_05: require('@/assets/3d/presets/kitchen_05.glb'),
  bedroom_01: require('@/assets/3d/presets/bedroom_01.glb'),
  bedroom_02: require('@/assets/3d/presets/bedroom_02.glb'),
  bedroom_03: require('@/assets/3d/presets/bedroom_03.glb'),
  kids_bedroom_01: require('@/assets/3d/presets/kids_bedroom_01.glb'),
  kids_bedroom_02: require('@/assets/3d/presets/kids_bedroom_02.glb'),
  kids_bedroom_03: require('@/assets/3d/presets/kids_bedroom_03.glb'),
  dining_01:  require('@/assets/3d/presets/dining_01.glb'),
  living_01:  require('@/assets/3d/presets/living_01.glb'),
  living_02:  require('@/assets/3d/presets/living_02.glb'),
};

async function preload(mod: number): Promise<string> {
  const a = Asset.fromModule(mod);
  if (!a.localUri) await a.downloadAsync();
  return a.localUri || a.uri;
}

function PresetGLB({ uri }: { uri: string }) {
  const gltf: any = useLoader(GLTFLoader, uri, (loader: any) => {
    try { loader.setMeshoptDecoder(MeshoptDecoder); } catch { /* ignore */ }
  });
  useEffect(() => {
    gltf.scene.traverse((o: any) => {
      if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; }
    });
  }, [gltf]);
  return <primitive object={gltf.scene} />;
}

function OrthoCameraSetup({
  view,
  bbox,
}: {
  view: ViewMode;
  bbox: { min: [number, number, number]; max: [number, number, number] };
}) {
  const { size } = useThree();
  const params = useMemo(() => {
    const padding = 0.20;
    const [minX, minY, minZ] = bbox.min;
    const [maxX, maxY, maxZ] = bbox.max;
    const w = (maxX - minX) + padding * 2;
    const h = view === 'top' ? (maxZ - minZ) + padding * 2 : (maxY - minY) + padding * 2;
    const aspect = size.width / Math.max(1, size.height);
    const worldAspect = w / h;
    let halfW = w / 2;
    let halfH = h / 2;
    if (worldAspect > aspect) {
      halfH = halfW / aspect;
    } else {
      halfW = halfH * aspect;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    const pos: [number, number, number] = view === 'top' ? [cx, maxY + 5, cz] : [cx, cy, maxZ + 5];
    const target: [number, number, number] = view === 'top' ? [cx, 0, cz] : [cx, cy, cz];
    const up: [number, number, number] = view === 'top' ? [0, 0, -1] : [0, 1, 0];
    // Store projection info for QA extraction
    (globalThis as any).__QA_PROJ__ = {
      view,
      halfW,
      halfH,
      cx,
      cy: view === 'top' ? cz : cy,
      bboxMin: bbox.min,
      bboxMax: bbox.max,
    };
    return { halfW, halfH, pos, target, up };
  }, [view, bbox, size.width, size.height]);

  return (
    <OrthographicCamera
      makeDefault
      left={-params.halfW}
      right={params.halfW}
      top={params.halfH}
      bottom={-params.halfH}
      near={0.01}
      far={100}
      position={params.pos}
      up={params.up}
      onUpdate={(c: any) => c.lookAt(...params.target)}
    />
  );
}

/** Grid overlay in world coordinates (every 0.5 m). */
function DebugGrid({
  bbox,
  view,
}: {
  bbox: { min: [number, number, number]; max: [number, number, number] };
  view: ViewMode;
}) {
  const grid = useMemo(() => {
    const g = new THREE.Group();
    const pad = 0.5;
    const [minX, minY, minZ] = bbox.min;
    const [maxX, maxY, maxZ] = bbox.max;
    const step = 0.5;
    const yLine = view === 'top' ? 0.001 : minY - 0.001;
    const mat = new THREE.LineBasicMaterial({ color: 0x00ff00, transparent: true, opacity: 0.35 });
    if (view === 'top') {
      for (let x = Math.floor((minX - pad) * 2) / 2; x <= maxX + pad; x += step) {
        const geom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(x, yLine, minZ - pad),
          new THREE.Vector3(x, yLine, maxZ + pad),
        ]);
        g.add(new THREE.Line(geom, mat));
      }
      for (let z = Math.floor((minZ - pad) * 2) / 2; z <= maxZ + pad; z += step) {
        const geom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(minX - pad, yLine, z),
          new THREE.Vector3(maxX + pad, yLine, z),
        ]);
        g.add(new THREE.Line(geom, mat));
      }
    } else {
      const z = maxZ - 0.01;
      for (let x = Math.floor((minX - pad) * 2) / 2; x <= maxX + pad; x += step) {
        const geom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(x, minY - pad, z),
          new THREE.Vector3(x, maxY + pad, z),
        ]);
        g.add(new THREE.Line(geom, mat));
      }
      for (let y = 0; y <= maxY + pad; y += step) {
        const geom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(minX - pad, y, z),
          new THREE.Vector3(maxX + pad, y, z),
        ]);
        g.add(new THREE.Line(geom, mat));
      }
    }
    return g;
  }, [bbox, view]);
  return <primitive object={grid} />;
}

export default function HotspotQA() {
  const params = useLocalSearchParams<{ preset?: string; view?: string; grid?: string; hs?: string }>();
  const preset = (params.preset as PresetKey) || 'kitchen_02';
  const view = (params.view as ViewMode) || 'top';
  const showGrid = params.grid !== '0';
  const overlayHs = useMemo(() => parseHotspots(params.hs as string | undefined), [params.hs]);

  const [uri, setUri] = useState<string | null>(null);
  const bbox = useMemo(() => getPresetBbox(preset) ?? { min: [-2, 0, -2] as [number, number, number], max: [2, 2.5, 2] as [number, number, number] }, [preset]);

  useEffect(() => {
    let cancel = false;
    setUri(null);
    (async () => {
      try {
        const u = await preload(ASSETS[preset]);
        if (!cancel) setUri(u);
      } catch (e) { console.warn(e); }
    })();
    return () => { cancel = true; };
  }, [preset]);

  // Projection info label
  const info = useMemo(() => {
    const [minX, minY, minZ] = bbox.min;
    const [maxX, maxY, maxZ] = bbox.max;
    if (view === 'top') {
      return `TOP · X∈[${minX.toFixed(2)}..${maxX.toFixed(2)}] · Z∈[${minZ.toFixed(2)}..${maxZ.toFixed(2)}]  (image: +X right, -Z up)`;
    }
    return `FRONT · X∈[${minX.toFixed(2)}..${maxX.toFixed(2)}] · Y∈[${minY.toFixed(2)}..${maxY.toFixed(2)}]`;
  }, [bbox, view]);

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.canvasWrap}>
          {!uri ? (
            <View style={styles.center}><ActivityIndicator size="large" color="#248A59" /><Text style={styles.txt}>QA · {preset} · {view}</Text></View>
          ) : (
            <Canvas
              key={`${preset}-${view}`}
              gl={{ antialias: true, alpha: false }}
              onCreated={(s: any) => s.gl.setClearColor('#FFFFFF')}
            >
              <ambientLight intensity={1.2} />
              <hemisphereLight args={['#FFFFFF', '#EEEEEE', 0.6]} />
              <OrthoCameraSetup view={view} bbox={bbox} />
              <Suspense fallback={null}>
                <PresetGLB uri={uri} />
              </Suspense>
              {showGrid && <DebugGrid bbox={bbox} view={view} />}
              {overlayHs.length > 0 && <OverlayHotspots items={overlayHs} />}
            </Canvas>
          )}
          <View style={styles.hud}>
            <Text style={styles.hudTitle}>{preset} · {view.toUpperCase()}</Text>
            <Text style={styles.hudRow}>{info}</Text>
          </View>
        </View>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FFFFFF' },
  canvasWrap: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  txt: { color: '#4A5450' },
  hud: { position: 'absolute', top: 12, left: 12, backgroundColor: 'rgba(15,22,20,0.85)', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, maxWidth: '95%' },
  hudTitle: { color: '#7AF0AF', fontSize: 12, fontFamily: 'monospace', fontWeight: '700' },
  hudRow: { color: '#F0EDE3', fontSize: 10, fontFamily: 'monospace', marginTop: 2 },
});
