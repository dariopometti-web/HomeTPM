/**
 * Twin 3D — POC (iter 38, Aug 2026)
 *
 * ⚠ NOT LINKED from the tab bar or from any user-visible screen.
 * Reachable only by typing the deep-link `/dev/twin-3d-demo` while the
 * dev build is running (Expo dev tools or Safari address bar in Simulator).
 * This is a purely technical proof-of-concept to validate the
 * HomeTPM Kitchen 3D Starter Pack (30 GLB assets, 228 KB total)
 * BEFORE we commit to replacing the 2.5D Digital Twin.
 *
 * The runtime imports of `three`, `expo-gl`, `expo-three`,
 * `@react-three/fiber` and `@react-three/drei` are GUARDED — the file
 * compiles and runs even when those packages are not installed yet:
 * you'll see a "3D deps missing" placeholder with the exact install
 * command. Once the user authorises the 3D direction, running
 *
 *     yarn expo install three expo-gl expo-three @react-three/fiber @react-three/drei
 *
 * (then `sudo supervisorctl restart expo`) is enough to switch this
 * screen from stub → interactive 3D viewer without any other edit.
 *
 * ── Scene composition ────────────────────────────────────────────────
 *   • Soft ambient + hemispheric key light + one directional shadow caster
 *   • 4×4 m floor (BoxGeometry) with subtle tint
 *   • 2 walls made of instances of `wall_panel_1m.glb`
 *   • `kitchen_island.glb` centred
 *   • `refrigerator_double_door.glb` against the back wall
 *   • `dining_table_140.glb` in the front half
 *   • 4× `dining_chair.glb` around the table (INSTANCED — one GLTF load,
 *     four world-space transforms — proves the reuse pattern for a
 *     future library of 100-300 assets)
 *   • OrbitControls: rotate/pan/zoom
 *
 * All models: units=meters, Y-up, no materials embedded → we apply a
 * shared MeshStandardMaterial at runtime (palette-driven).
 */
/* eslint-disable @typescript-eslint/no-require-imports, global-require, react/no-unknown-property, @typescript-eslint/no-unused-vars -- POC file: guarded requires + R3F primitives are intentional. */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

// ── Runtime dependency probe ────────────────────────────────────────────
// We can't statically `import three from 'three'` because that would fail
// the JS bundle when three is not installed yet. Instead we `require` inside
// a try/catch and only render the 3D scene if all deps resolve.
type ThreeDeps = {
  three: any;
  fiber: any;
  drei: any;
  three_stdlib?: any;
} | null;

function loadThreeDeps(): ThreeDeps {
  try {
    // Guarded requires — will throw ONE of these if any package is missing.
    // We use `require` (CommonJS) at runtime to avoid Metro trying to resolve
    // them at build time when they don't exist.
    // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
    const three = require('three');
    // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
    const fiber = require('@react-three/fiber/native');
    // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
    const drei = require('@react-three/drei/native');
    return { three, fiber, drei };
  } catch {
    return null;
  }
}

// ── Static asset registry ───────────────────────────────────────────────
// Each entry is a lazy require() so Metro bundles the .glb as a static
// asset when this file is imported. We keep the requires INSIDE arrow
// functions so a failure to resolve (e.g. Metro not configured for `.glb`
// yet — see metro.config.js `assetExts`) does not crash the module load.
// If you add a new asset from the pack, ONLY add it here.
const KITCHEN_ASSETS: Record<string, () => any> = {
  wall_panel: () => { try { return require('@/assets/3d/kitchen/wall_panel_1m.glb'); } catch { return null; } },
  island: () => { try { return require('@/assets/3d/kitchen/kitchen_island.glb'); } catch { return null; } },
  fridge: () => { try { return require('@/assets/3d/kitchen/refrigerator_double_door.glb'); } catch { return null; } },
  table: () => { try { return require('@/assets/3d/kitchen/dining_table_140.glb'); } catch { return null; } },
  chair: () => { try { return require('@/assets/3d/kitchen/dining_chair.glb'); } catch { return null; } },
};

// ── Screen ──────────────────────────────────────────────────────────────
export default function Twin3DDemo() {
  const router = useRouter();
  const [deps, setDeps] = useState<ThreeDeps>(null);
  const [probed, setProbed] = useState(false);

  useEffect(() => {
    // Probe deps once on mount so the initial render can show a stub
    // synchronously (no flash).
    setDeps(loadThreeDeps());
    setProbed(true);
  }, []);

  return (
    <>
      <Stack.Screen options={{ title: 'Twin 3D · POC', headerBackTitle: 'Back' }} />
      <SafeAreaView style={styles.root} edges={['bottom']}>
        {!probed ? (
          <View style={styles.center}><Text style={styles.dim}>Probing 3D runtime…</Text></View>
        ) : deps ? (
          <Live3DScene deps={deps} />
        ) : (
          <MissingDepsPlaceholder onClose={() => router.back()} />
        )}
      </SafeAreaView>
    </>
  );
}

// ── Placeholder when three/expo-gl are not yet installed ────────────────
function MissingDepsPlaceholder({ onClose: _onClose }: { onClose: () => void }) {
  return (
    <ScrollView contentContainerStyle={styles.placeholderScroll}>
      <View style={styles.badge}>
        <Ionicons name="cube-outline" size={44} color="#248A59" />
      </View>
      <Text style={styles.title}>3D runtime not installed</Text>
      <Text style={styles.body}>
        The POC needs the following packages to render the interactive scene. Nothing else
        in HomeTPM depends on them yet, so they are opt-in until you authorise the 3D direction.
      </Text>
      <View style={styles.codeBox}>
        <Text style={styles.code}>
          {`yarn expo install three expo-gl \\
  expo-three @react-three/fiber \\
  @react-three/drei`}
        </Text>
      </View>
      <Text style={styles.body}>
        After the install completes: <Text style={styles.mono}>sudo supervisorctl restart expo</Text>{' '}
        and reopen this screen. No other file changes are needed — this stub swaps itself for the
        interactive viewer automatically.
      </Text>

      <Text style={styles.h2}>What&apos;s already in place</Text>
      <Text style={styles.body}>
        • 30 GLB assets in <Text style={styles.mono}>/app/frontend/assets/3d/kitchen/</Text> (228 KB total){'\n'}
        • Full scene code below in <Text style={styles.mono}>Live3DScene</Text>{'\n'}
        • Instancing pattern for the 4 chairs (1 GLB load → 4 world-space transforms){'\n'}
        • Orbit controls, soft ambient + directional light, contact shadows
      </Text>

      <Text style={styles.h2}>Approx. install cost</Text>
      <Text style={styles.body}>
        • three ≈ 620 KB minified{'\n'}
        • expo-gl adds a native module (dev-build required — Expo Go supported but limited){'\n'}
        • drei native subset ≈ 180 KB{'\n'}
        • Additional IPA size at build: <Text style={styles.mono}>+3–5 MB</Text>
      </Text>
    </ScrollView>
  );
}

// ── The actual 3D scene (only mounted when deps are available) ──────────
// Kept inline in the same file so the whole POC is a single unit. Once
// this pattern is validated, we'll extract to /app/frontend/src/twin-3d/.
function Live3DScene({ deps }: { deps: NonNullable<ThreeDeps> }) {
  const { fiber: F, drei: D, three: T } = deps;
  const { Canvas, useLoader } = F;
  const { OrbitControls, Environment, ContactShadows, useGLTF } = D;
  const { GLTFLoader } = require('three/examples/jsm/loaders/GLTFLoader');

  return (
    <View style={styles.canvasWrap}>
      <Canvas
        shadows
        camera={{ position: [3.5, 2.6, 4.5], fov: 45 }}
        gl={{ antialias: true, alpha: false }}
        onCreated={(state: any) => {
          state.gl.setClearColor('#F5F3EC'); // ivory backdrop
        }}
      >
        {/* Soft ambient + directional key light (single shadow caster to
            keep mobile GPU cheap). */}
        <ambientLight intensity={0.55} />
        <hemisphereLight args={['#ffffff', '#c9c1a8', 0.4]} />
        <directionalLight
          position={[4, 6, 3]}
          intensity={0.9}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
        />

        {/* Floor. */}
        <mesh receiveShadow position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[6, 6]} />
          <meshStandardMaterial color="#E8E3D1" roughness={0.9} />
        </mesh>

        {/* Two walls composed of `wall_panel_1m.glb` instances. */}
        <WallRow deps={deps} count={4} axis="x" z={-3} height={0} />
        <WallRow deps={deps} count={4} axis="z" x={-3} height={0} />

        {/* Central kitchen island. */}
        <GLTFModel deps={deps} assetKey="island" position={[0, 0, -0.5]} tint="#F2F1EE" />

        {/* Fridge against the back wall. */}
        <GLTFModel deps={deps} assetKey="fridge" position={[-2, 0, -2.4]} tint="#EFEEEA" />

        {/* Dining table + 4 chairs (instanced). */}
        <GLTFModel deps={deps} assetKey="table" position={[1.4, 0, 1.4]} tint="#C9A47A" />
        {[[0.6, 0, 1.4, 0], [2.2, 0, 1.4, Math.PI], [1.4, 0, 0.6, Math.PI / 2], [1.4, 0, 2.2, -Math.PI / 2]].map(
          ([x, y, z, rot], i) => (
            <GLTFModel
              key={i}
              deps={deps}
              assetKey="chair"
              position={[x, y, z]}
              rotationY={rot}
              tint="#8A7458"
            />
          ),
        )}

        {/* Soft contact shadow under the whole composition. */}
        <ContactShadows position={[0, 0.01, 0]} opacity={0.35} scale={7} blur={2.5} far={2} />

        {/* Camera controls — enabled damping for a premium feel. */}
        <OrbitControls
          enablePan
          enableZoom
          enableRotate
          enableDamping
          dampingFactor={0.08}
          minDistance={2}
          maxDistance={12}
          maxPolarAngle={Math.PI / 2.05}
          target={[0, 0.6, 0]}
        />
      </Canvas>
      <Text style={styles.hud}>Two-finger drag = orbit · pinch = zoom · two-finger pan = translate</Text>
    </View>
  );
}

// ── Helpers ─────────────────────────────────────────────────────────────

function GLTFModel({
  deps, assetKey, position, rotationY = 0, tint,
}: {
  deps: NonNullable<ThreeDeps>;
  assetKey: keyof typeof KITCHEN_ASSETS;
  position: [number, number, number];
  rotationY?: number;
  tint?: string;
}) {
  const { fiber: F, three: T, drei: D } = deps as any;
  const { useLoader } = F;
  const { GLTFLoader } = require('three/examples/jsm/loaders/GLTFLoader');
  const asset = KITCHEN_ASSETS[assetKey]();
  const gltf = useLoader(GLTFLoader, asset);
  // Clone so multiple instances of the same asset don't share the scene graph.
  const scene = gltf.scene.clone(true);
  if (tint) {
    scene.traverse((obj: any) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        // The pack ships models WITHOUT materials → we apply a shared
        // standard material at runtime, palette-driven for HomeTPM look.
        obj.material = new (deps.three as any).MeshStandardMaterial({
          color: tint,
          roughness: 0.75,
          metalness: 0.05,
        });
      }
    });
  }
  return <primitive object={scene} position={position} rotation-y={rotationY} />;
}

function WallRow({
  deps, count, axis, x = 0, z = 0, height = 0,
}: {
  deps: NonNullable<ThreeDeps>;
  count: number;
  axis: 'x' | 'z';
  x?: number;
  z?: number;
  height?: number;
}) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const off = i - (count - 1) / 2;
        const pos: [number, number, number] = axis === 'x' ? [off, height, z] : [x, height, off];
        const rotY = axis === 'z' ? Math.PI / 2 : 0;
        return (
          <GLTFModel key={i} deps={deps} assetKey="wall_panel" position={pos} rotationY={rotY} tint="#F5F3EC" />
        );
      })}
    </>
  );
}

// ── Styles ──────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FAFAF7' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  dim: { color: '#6B7570', fontSize: 14 },
  canvasWrap: { flex: 1 },
  hud: {
    position: 'absolute',
    bottom: 16,
    left: 20,
    right: 20,
    color: '#4A5450',
    fontSize: 12,
    textAlign: 'center',
  },
  placeholderScroll: { padding: 24 },
  badge: {
    alignSelf: 'center',
    width: 72,
    height: 72,
    borderRadius: 18,
    backgroundColor: '#248A5911',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  title: { fontSize: 22, fontWeight: '800', color: '#0F1614', textAlign: 'center', marginBottom: 10 },
  h2: { fontSize: 16, fontWeight: '800', color: '#248A59', marginTop: 24, marginBottom: 6 },
  body: { fontSize: 14, lineHeight: 21, color: '#4A5450', textAlign: 'left', marginBottom: 8 },
  codeBox: {
    backgroundColor: '#0F1614',
    borderRadius: 12,
    padding: 14,
    marginVertical: 12,
  },
  code: { color: '#7FE1B5', fontFamily: 'Courier', fontSize: 12, lineHeight: 18 },
  mono: { fontFamily: 'Courier', color: '#0F1614' },
});
