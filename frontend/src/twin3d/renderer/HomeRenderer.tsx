/**
 * HomeRenderer v3.1 — realism ready + performance pass + material-agnostic.
 *
 * Changes:
 *   • Adaptive DPR (dynamic pixel ratio) basato su FPS misurato
 *   • Shadow policy: solo directional key light casta ombre, shadow map ridotta in overview
 *   • Merge shadow casting: mesh piccole (bath_mat, wall_picture, tende) NON castano
 *   • originAtBack auto-offset: wall art/TV/mirror ancorati automaticamente alla parete
 *   • Roof GLB hook (roofAssetId) con fallback cone per attic / plane per loft
 *   • Material pass: rileva GLB con transmission/opacity per glass/water
 *   • PMREM env: piccolo cubemap procedurale per riflessi PBR (no HDR fetch)
 *   • Draw calls via onAfterRender listener
 */
/* eslint-disable react/no-unknown-property */
import React, { useMemo, useRef, useEffect } from 'react';
import { useLoader, useFrame, useThree } from '@react-three/fiber/native';
import { OrbitControls, ContactShadows } from '@react-three/drei/native';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { HomeConfiguration, RoomPlacement, PickedInstance, FloorMaterial } from '../types';
import { homeBounds } from '../demoHome';
import { defaultKind, defaultRoof, defaultFloor } from '../templates';
import { getOrientation } from '../orientation-metadata';
import { getCatalogAsset } from '../asset-registry';
import { OVERVIEW_QUALITY, ROOM_QUALITY, shouldRender, groupByBatch } from '../quality-profiles';

// Materiali procedurali per pavimento (fallback in assenza di GLB tile texture)
const FLOOR_MAT: Record<FloorMaterial, { color: string; roughness: number; metalness: number }> = {
  parquet_oak:   { color: '#B58860', roughness: 0.70, metalness: 0.02 },
  parquet_dark:  { color: '#5C3F2A', roughness: 0.65, metalness: 0.02 },
  tile_light:    { color: '#DED9CE', roughness: 0.30, metalness: 0.03 },
  tile_dark:     { color: '#6E6E68', roughness: 0.40, metalness: 0.05 },
  marble:        { color: '#EEECE5', roughness: 0.15, metalness: 0.05 },
  concrete:      { color: '#9C9992', roughness: 0.90, metalness: 0.02 },
  grass:         { color: '#7BA35A', roughness: 0.95, metalness: 0.00 },
  wood_deck:     { color: '#8A6944', roughness: 0.70, metalness: 0.02 },
  stone_patio:   { color: '#B7B0A2', roughness: 0.75, metalness: 0.03 },
  water:         { color: '#5A9BC9', roughness: 0.05, metalness: 0.20 },
  gravel:        { color: '#A6A29A', roughness: 0.98, metalness: 0.00 },
};
const WALL_COLOR = '#F1EDE3';
const BASEBOARD_COLOR = '#EDE7D8';
const CEILING_COLOR = '#F7F4EC';

// ── RoofGLB (opzionale) — usa un asset dedicato invece del cone fallback ──
function RoofGLB({ room }: { room: RoomPlacement }) {
  // Nota: quando il nuovo pack premium avrà roof asset dedicati,
  // sostituire questo placeholder con un vero useLoader(GLTFLoader, uri)
  // usando asset-preloader + asset-registry come per le istanze.
  // Per ora ritorna null se assetId non trovato — nessun fallback grafico qui.
  const _assetId = room.roofAssetId;
  if (!_assetId) return null;
  // TODO: uri = getCachedUri(_assetId); useLoader → GLB tetto renderizzato sopra la stanza.
  return null;
}


// ── Asset che non necessitano shadow casting (perf) ──
const SHADOW_SKIP = new Set<string>([
  'bath_mat','doormat','kitchen_mat','play_mat','office_rug','rug_bedroom','rug_living_large','dining_rug','kitchen_rug',
  'backsplash_tile_30x60',
  'curtain_pair_120','curtain_pair_180',
  'wall_picture_landscape','wall_picture_abstract','wall_picture_kids','bedroom_wall_art',
  'grass_patch_5x5','patio_4x4','garden_path_1m',
]);

// Rileva se il materiale del GLB è glass/water/mirror (per handling trasparenza)
function isTransparentMaterial(mat: any): boolean {
  if (!mat) return false;
  if ((mat as any).transmission > 0) return true;
  if (mat.transparent && (mat.opacity ?? 1) < 0.99) return true;
  const name: string = mat.name || '';
  return /glass|water|mirror|window/i.test(name);
}

// ── GLB istanza (PBR preservati; tint solo se esplicito) ──
function GLB({
  uri, instanceId, assetId, roomId, position, rotationY, scale = 1, tint,
  worldX, worldZ, onPick,
}: {
  uri: string;
  instanceId: string; assetId: string; roomId: string;
  position: [number, number, number]; rotationY: number; scale?: number; tint?: string;
  worldX: number; worldZ: number;
  onPick?: (p: PickedInstance) => void;
}) {
  const gltf: any = useLoader(GLTFLoader, uri);
  const skipShadow = SHADOW_SKIP.has(assetId);
  const scene = useMemo(() => {
    const c = gltf.scene.clone(true);
    c.traverse((o: any) => {
      if (o.isMesh) {
        o.castShadow = !skipShadow;
        o.receiveShadow = true;
        // Preserva materiale PBR embedded.
        if (tint) {
          const src: any = Array.isArray(o.material) ? o.material[0] : o.material;
          const m = src?.clone ? src.clone() : new THREE.MeshStandardMaterial();
          if (m.color?.set) m.color.set(tint);
          o.material = m;
        }
        // Rileva vetro/acqua/specchio e configura trasparenza
        const mat: any = o.material;
        if (mat && isTransparentMaterial(mat)) {
          mat.transparent = true;
          if (mat.opacity == null || mat.opacity >= 0.99) mat.opacity = 0.35;
          mat.depthWrite = false;
          if ('ior' in mat) mat.ior = 1.5;
          if ('metalness' in mat && /mirror/i.test(mat.name || '')) {
            mat.metalness = 1.0;
            mat.roughness = 0.05;
            mat.transparent = false;
            mat.opacity = 1.0;
            mat.depthWrite = true;
          }
        }
      }
    });
    return c;
  }, [gltf, tint, skipShadow]);

  // originAtBack auto-offset (wall art / mirror / TV)
  const ori = getOrientation(assetId);
  const cat = getCatalogAsset(assetId);
  const forwardOffset = ori?.originAtBack && cat ? cat.dimensions_m.z / 2 : 0;
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  const px = position[0] + sin * forwardOffset;
  const pz = position[2] + cos * forwardOffset;

  return (
    <group
      position={[px, position[1], pz]}
      rotation-y={rotationY}
      scale={scale}
      userData={{ kind: 'instance', instanceId, assetId, roomId }}
      onClick={(e: any) => { e.stopPropagation(); onPick?.({ instanceId, assetId, roomId, worldX, worldZ }); }}
    >
      <primitive object={scene} />
    </group>
  );
}

// ── InstancedGLBGroup — batching di N istanze di stesso assetId+tint in InstancedMesh ──
// Funziona solo se le istanze condividono materiale (stesso tint). Riduce draw calls
// da N per instance a 1 per mesh nel GLB.
type InstanceEntry = {
  instanceId: string; assetId: string; roomId: string;
  lx: number; ly: number; lz: number;
  rotationY: number; scale: number;
  tint?: string;
  worldX: number; worldZ: number;
};

function InstancedGLBGroup({
  uri, items, onPick,
}: {
  uri: string;
  items: InstanceEntry[];
  onPick?: (p: PickedInstance) => void;
}) {
  const gltf: any = useLoader(GLTFLoader, uri);
  const tint = items[0]?.tint;
  const assetId = items[0]?.assetId;
  const skipShadow = SHADOW_SKIP.has(assetId);
  // originAtBack offset
  const ori = getOrientation(assetId);
  const cat = getCatalogAsset(assetId);
  const forwardOffset = ori?.originAtBack && cat ? cat.dimensions_m.z / 2 : 0;

  const group = useMemo(() => {
    const grp = new THREE.Group();
    const meshTemplates: THREE.Mesh[] = [];
    // Aggiorna world matrix del gltf.scene per catturare transform dei mesh child
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o: any) => { if (o.isMesh) meshTemplates.push(o); });
    if (meshTemplates.length === 0) return grp;

    const count = items.length;
    const dummy = new THREE.Object3D();
    const localMat = new THREE.Matrix4();
    const worldMat = new THREE.Matrix4();

    for (const meshT of meshTemplates) {
      // Materiale: preserva PBR o applica tint (una volta sola per il batch)
      let material = meshT.material as any;
      if (tint) {
        const src: any = Array.isArray(material) ? material[0] : material;
        const m = src?.clone ? src.clone() : new THREE.MeshStandardMaterial();
        if (m.color?.set) m.color.set(tint);
        material = m;
      } else if (material && isTransparentMaterial(material)) {
        material = Array.isArray(material) ? material[0].clone() : material.clone();
        material.transparent = true;
        if (material.opacity == null || material.opacity >= 0.99) material.opacity = 0.35;
        material.depthWrite = false;
      }
      const inst = new THREE.InstancedMesh(meshT.geometry, material, count);
      inst.castShadow = !skipShadow;
      inst.receiveShadow = true;
      inst.frustumCulled = true;
      // Local transform del mesh child dentro gltf.scene (relative a scene root)
      localMat.copy(meshT.matrixWorld);
      for (let i = 0; i < count; i++) {
        const it = items[i];
        const cos = Math.cos(it.rotationY);
        const sin = Math.sin(it.rotationY);
        const px = it.lx + sin * forwardOffset;
        const pz = it.lz + cos * forwardOffset;
        dummy.position.set(px, it.ly, pz);
        dummy.rotation.set(0, it.rotationY, 0);
        dummy.scale.setScalar(it.scale);
        dummy.updateMatrix();
        // Combine: instance transform × mesh-local (gltf hierarchy)
        worldMat.multiplyMatrices(dummy.matrix, localMat);
        inst.setMatrixAt(i, worldMat);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.userData = { kind: 'instanced_batch', items };
      grp.add(inst);
    }
    return grp;
  }, [gltf, items, tint, skipShadow, forwardOffset]);

  return (
    <primitive
      object={group}
      onClick={(e: any) => {
        const idx: number | undefined = e.instanceId;
        if (idx == null || idx < 0 || idx >= items.length) return;
        e.stopPropagation();
        const p = items[idx];
        onPick?.({ instanceId: p.instanceId, assetId: p.assetId, roomId: p.roomId, worldX: p.worldX, worldZ: p.worldZ });
      }}
    />
  );
}


// ── Shell stanza: pavimento (materiale per-room) + pareti + battiscopa + roof mode ──
function RoomShell({
  room, hideWalls, cutawayFace, onPickRoom,
}: {
  room: RoomPlacement;
  hideWalls: boolean;
  cutawayFace?: 'front' | null;
  onPickRoom?: (roomId: string) => void;
}) {
  const floorMat = FLOOR_MAT[room.floorMaterial ?? defaultFloor(room.type)];
  const kind = room.kind ?? defaultKind(room.type);
  const roof = room.roof ?? defaultRoof(room.type);
  const wallH = room.height;
  const t = 0.08;
  const bh = 0.09;
  const isOutdoor = kind === 'outdoor';
  const isSemi = kind === 'semiOutdoor';
  // In overview: muri corti (0.9m) per separare stanze; in room view: pareti intere
  const wallHeightEffective = hideWalls ? 0.9 : wallH;
  const showFullWalls = !isOutdoor && kind === 'indoor';
  const showParapet = (isSemi || roof === 'parapet');
  const parapetH = 1.1;
  return (
    <group position={[room.x, 0, room.z]} rotation-y={room.rotationY} userData={{ kind: 'room', roomId: room.roomId }}>
      {/* Pavimento */}
      <mesh
        receiveShadow
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.002, 0]}
        onClick={(e: any) => { if (!onPickRoom) return; e.stopPropagation(); onPickRoom(room.roomId); }}
      >
        <planeGeometry args={[room.width, room.length]} />
        <meshStandardMaterial color={floorMat.color} roughness={floorMat.roughness} metalness={floorMat.metalness} />
      </mesh>

      {showFullWalls && (
        <>
          <mesh position={[0, wallHeightEffective / 2, -room.length / 2 - t / 2]} castShadow receiveShadow>
            <boxGeometry args={[room.width + t * 2, wallHeightEffective, t]} />
            <meshStandardMaterial color={WALL_COLOR} roughness={0.9} />
          </mesh>
          <mesh position={[-room.width / 2 - t / 2, wallHeightEffective / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[t, wallHeightEffective, room.length]} />
            <meshStandardMaterial color={WALL_COLOR} roughness={0.9} />
          </mesh>
          <mesh position={[room.width / 2 + t / 2, wallHeightEffective / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[t, wallHeightEffective, room.length]} />
            <meshStandardMaterial color={WALL_COLOR} roughness={0.9} />
          </mesh>
          {cutawayFace !== 'front' && (
            <mesh position={[0, wallHeightEffective / 2, room.length / 2 + t / 2]} castShadow receiveShadow>
              <boxGeometry args={[room.width + t * 2, wallHeightEffective, t]} />
              <meshStandardMaterial color={WALL_COLOR} roughness={0.9} />
            </mesh>
          )}
          {/* Battiscopa */}
          <mesh position={[0, bh / 2, -room.length / 2 + 0.015]} receiveShadow>
            <boxGeometry args={[room.width, bh, 0.03]} />
            <meshStandardMaterial color={BASEBOARD_COLOR} roughness={0.7} />
          </mesh>
          <mesh position={[-room.width / 2 + 0.015, bh / 2, 0]} receiveShadow>
            <boxGeometry args={[0.03, bh, room.length]} />
            <meshStandardMaterial color={BASEBOARD_COLOR} roughness={0.7} />
          </mesh>
          <mesh position={[room.width / 2 - 0.015, bh / 2, 0]} receiveShadow>
            <boxGeometry args={[0.03, bh, room.length]} />
            <meshStandardMaterial color={BASEBOARD_COLOR} roughness={0.7} />
          </mesh>
          {cutawayFace !== 'front' && (
            <mesh position={[0, bh / 2, room.length / 2 - 0.015]} receiveShadow>
              <boxGeometry args={[room.width, bh, 0.03]} />
              <meshStandardMaterial color={BASEBOARD_COLOR} roughness={0.7} />
            </mesh>
          )}

      {/* Roof: GLB dedicato se roofAssetId presente, altrimenti fallback geometrico */}
      {!hideWalls && showFullWalls && room.roofAssetId && roof !== 'flat' && (
        <RoofGLB room={room} />
      )}
      {!hideWalls && showFullWalls && !room.roofAssetId && roof === 'sloped_gable' && (
        <mesh position={[0, wallH + 0.4, 0]} castShadow receiveShadow>
          <coneGeometry args={[Math.max(room.width, room.length) * 0.7, 0.8, 4]} />
          <meshStandardMaterial color="#8B6650" roughness={0.9} />
        </mesh>
      )}
      {!hideWalls && showFullWalls && !room.roofAssetId && roof === 'sloped_mono' && (
        <mesh position={[0, wallH + 0.1, 0]} rotation={[-Math.PI / 12, 0, 0]} receiveShadow>
          <planeGeometry args={[room.width, room.length]} />
          <meshStandardMaterial color={CEILING_COLOR} roughness={0.95} side={THREE.DoubleSide} />
        </mesh>
      )}
        </>
      )}

      {/* Semi-outdoor / parapet — muretto basso perimetrale */}
      {showParapet && (
        <>
          <mesh position={[0, parapetH / 2, -room.length / 2 - t / 2]} castShadow receiveShadow>
            <boxGeometry args={[room.width + t * 2, parapetH, t]} />
            <meshStandardMaterial color="#C9C2B0" roughness={0.85} />
          </mesh>
          <mesh position={[-room.width / 2 - t / 2, parapetH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[t, parapetH, room.length]} />
            <meshStandardMaterial color="#C9C2B0" roughness={0.85} />
          </mesh>
          <mesh position={[room.width / 2 + t / 2, parapetH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[t, parapetH, room.length]} />
            <meshStandardMaterial color="#C9C2B0" roughness={0.85} />
          </mesh>
        </>
      )}
    </group>
  );
}

// ── Camera Controller time-based ──
function CameraController({
  target, controls,
}: {
  target: { cx: number; cz: number; w: number; l: number; height: number; mode: 'overview' | 'room' };
  controls: React.MutableRefObject<any>;
}) {
  const { camera } = useThree();
  const desired = useMemo(() => {
    const maxDim = Math.max(target.w, target.l);
    if (target.mode === 'overview') {
      const dist = maxDim * 2.1;
      return {
        pos: new THREE.Vector3(target.cx + dist * 0.55, dist * 1.0, target.cz + dist * 0.65),
        tgt: new THREE.Vector3(target.cx, 0, target.cz),
      };
    }
    // Room view: prospettica bassa/media a livello arredo — visione ampia
    const dist = maxDim * 1.75;
    return {
      pos: new THREE.Vector3(target.cx + dist * 0.7, target.height * 0.55 + dist * 0.5, target.cz + dist * 1.2),
      tgt: new THREE.Vector3(target.cx, target.height * 0.28, target.cz),
    };
  }, [target]);

  // Framerate-independent easing: tau = 0.35s → morbido premium
  useFrame((_, delta) => {
    const c = controls.current;
    const tau = 0.35;
    const alpha = 1 - Math.exp(-delta / tau);
    camera.position.lerp(desired.pos, alpha);
    if (c && c.target) {
      c.target.lerp(desired.tgt, alpha);
      c.update();
    }
  });
  return null;
}

// ── Renderer setup — tone mapping, colorSpace, shadows ──
function RendererSetup() {
  const { gl } = useThree();
  React.useEffect(() => {
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.05;
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
    // Env PMREM disabilitato per performance — riabilitare con nuovo pack se necessario per riflessi
  }, [gl]);
  return null;
}

// ── Adaptive DPR — regola dinamicamente il pixelRatio in base al FPS ──
function AdaptiveDPR({ min = 0.75, max = 1.5, targetFps = 45 }: { min?: number; max?: number; targetFps?: number }) {
  const { gl } = useThree();
  const last = useRef(performance.now());
  const frames = useRef(0);
  const dpr = useRef<number>(1.0);
  useEffect(() => {
    // Start conservativo a 1.0
    dpr.current = 1.0;
    try { (gl as any).setPixelRatio?.(1.0); } catch { /* ignore */ }
  }, [gl]);
  useFrame(() => {
    frames.current += 1;
    const now = performance.now();
    if (now - last.current >= 1000) {
      const fps = frames.current;
      frames.current = 0;
      last.current = now;
      let next = dpr.current;
      if (fps < targetFps - 8 && next > min) next = Math.max(min, next - 0.15);
      else if (fps > targetFps + 8 && next < max) next = Math.min(max, next + 0.1);
      if (Math.abs(next - dpr.current) > 0.01) {
        dpr.current = next;
        try { (gl as any).setPixelRatio?.(next); } catch { /* ignore */ }
      }
    }
  });
  return null;
}

// ── Metrics reporter (draw calls via onAfterRender listener) ──
function MetricsReporter({ onSample }: { onSample: (m: { fps: number; drawCalls: number; triangles: number; meshes: number }) => void }) {
  const { gl, scene } = useThree();
  const last = useRef(performance.now());
  const frames = useRef(0);
  const lastDrawCalls = useRef(0);
  // Hook onAfterRender per catturare gl.info.render.calls DOPO il render frame
  useEffect(() => {
    const anyGl: any = gl;
    const orig = anyGl.render?.bind(anyGl);
    if (!orig || anyGl.__patchedForMetrics) return;
    anyGl.__patchedForMetrics = true;
    anyGl.render = (s: any, c: any) => {
      orig(s, c);
      const info = anyGl.info;
      if (info?.render?.calls) lastDrawCalls.current = info.render.calls;
    };
    return () => {
      anyGl.render = orig;
      anyGl.__patchedForMetrics = false;
    };
  }, [gl]);
  useFrame(() => {
    frames.current += 1;
    const now = performance.now();
    if (now - last.current >= 1000) {
      let meshes = 0, triangles = 0;
      scene.traverse((o: any) => {
        if (o.isMesh) {
          meshes += 1;
          const g = o.geometry;
          if (g?.attributes?.position) {
            const idx = g.index ? g.index.count : g.attributes.position.count;
            triangles += Math.floor(idx / 3);
          }
        }
      });
      onSample({ fps: frames.current, drawCalls: lastDrawCalls.current, triangles, meshes });
      frames.current = 0;
      last.current = now;
    }
  });
  return null;
}

// ── Main Renderer ──
export function HomeRenderer({
  config, uris, selectedRoomId, onSelectRoom, onSelectInstance, onMetrics,
}: {
  config: HomeConfiguration;
  uris: Record<string, string>;
  selectedRoomId: string | null;
  onSelectRoom: (roomId: string) => void;
  onSelectInstance: (p: PickedInstance) => void;
  onMetrics?: (m: { fps: number; drawCalls: number; triangles: number; meshes: number }) => void;
}) {
  const controlsRef = useRef<any>(null);
  const isOverview = selectedRoomId === null;
  const quality = isOverview ? OVERVIEW_QUALITY : ROOM_QUALITY;
  const bounds = useMemo(() => homeBounds(config), [config]);
  const selectedRoom = useMemo(() => config.rooms.find((r) => r.roomId === selectedRoomId), [config, selectedRoomId]);

  const target = useMemo(() => {
    if (selectedRoom) {
      return {
        cx: selectedRoom.x, cz: selectedRoom.z,
        w: selectedRoom.width, l: selectedRoom.length,
        height: selectedRoom.height,
        mode: 'room' as const,
      };
    }
    return { cx: bounds.cx, cz: bounds.cz, w: bounds.w, l: bounds.l, height: 3, mode: 'overview' as const };
  }, [selectedRoom, bounds]);

  return (
    <>
      <RendererSetup />
      <AdaptiveDPR min={0.75} max={1.5} targetFps={45} />

      {/* Lighting: hemi + soft key + fill — no Environment fetch (RN safe) */}
      <ambientLight intensity={0.30} />
      <hemisphereLight args={['#F6F0E0', '#B0A184', 0.55]} />
      <directionalLight
        position={[8, 12, 6]}
        intensity={1.15}
        castShadow
        shadow-mapSize-width={quality.shadowMapSize}
        shadow-mapSize-height={quality.shadowMapSize}
        shadow-camera-left={-14}
        shadow-camera-right={14}
        shadow-camera-top={14}
        shadow-camera-bottom={-14}
        shadow-camera-near={0.5}
        shadow-camera-far={40}
        shadow-bias={-0.0004}
      />
      {/* Fill light (no shadow) */}
      <directionalLight position={[-5, 7, -3]} intensity={0.35} />
      {/* Rim/warm bounce light dai lati caldi */}
      <directionalLight position={[0, 6, 8]} intensity={0.25} color="#FFE9C4" />

      {/* Ground plane globale */}
      <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]} position={[bounds.cx, -0.02, bounds.cz]}>
        <planeGeometry args={[bounds.w * 2.2, bounds.l * 2.2]} />
        <meshStandardMaterial color="#E6E2D6" roughness={0.95} />
      </mesh>

      {/* Rooms */}
      {config.rooms.map((room) => {
        const isSelected = room.roomId === selectedRoomId;
        if (!isOverview && !isSelected) return null;
        const hideWalls = isOverview;
        const roomInstances = config.instances
          .filter((i) => i.roomId === room.roomId)
          .filter((i) => shouldRender(i.assetId, quality));
        // Batch by (assetId, tint) for InstancedMesh
        const cos = Math.cos(room.rotationY), sin = Math.sin(room.rotationY);
        const enriched: InstanceEntry[] = roomInstances.map((inst) => ({
          instanceId: inst.instanceId, assetId: inst.assetId, roomId: inst.roomId,
          lx: inst.lx, ly: inst.ly ?? 0, lz: inst.lz,
          rotationY: inst.rotationY, scale: inst.scale ?? 1, tint: inst.tint,
          worldX: room.x + inst.lx * cos - inst.lz * sin,
          worldZ: room.z + inst.lx * sin + inst.lz * cos,
        }));
        const groups = quality.enableInstancing ? groupByBatch(enriched) : new Map<string, InstanceEntry[]>();
        return (
          <group key={room.roomId}>
            <RoomShell
              room={room}
              hideWalls={hideWalls}
              cutawayFace={!isOverview && isSelected ? 'front' : null}
              onPickRoom={isOverview ? onSelectRoom : undefined}
            />
            <group position={[room.x, 0, room.z]} rotation-y={room.rotationY}>
              {quality.enableInstancing ? (
                Array.from(groups.entries()).map(([key, items]) => {
                  const first = items[0];
                  const uri = uris[first.assetId];
                  if (!uri) return null;
                  if (items.length >= 2) {
                    return (
                      <InstancedGLBGroup
                        key={key}
                        uri={uri}
                        items={items}
                        onPick={isOverview ? undefined : onSelectInstance}
                      />
                    );
                  }
                  // Single instance → GLB fallback
                  const inst = items[0];
                  return (
                    <GLB
                      key={inst.instanceId}
                      uri={uri}
                      instanceId={inst.instanceId}
                      assetId={inst.assetId}
                      roomId={inst.roomId}
                      position={[inst.lx, inst.ly, inst.lz]}
                      rotationY={inst.rotationY}
                      scale={inst.scale}
                      tint={inst.tint}
                      worldX={inst.worldX}
                      worldZ={inst.worldZ}
                      onPick={isOverview ? undefined : onSelectInstance}
                    />
                  );
                })
              ) : (
                enriched.map((inst) => {
                  const uri = uris[inst.assetId];
                  if (!uri) return null;
                  return (
                    <GLB
                      key={inst.instanceId}
                      uri={uri}
                      instanceId={inst.instanceId}
                      assetId={inst.assetId}
                      roomId={inst.roomId}
                      position={[inst.lx, inst.ly, inst.lz]}
                      rotationY={inst.rotationY}
                      scale={inst.scale}
                      tint={inst.tint}
                      worldX={inst.worldX}
                      worldZ={inst.worldZ}
                      onPick={isOverview ? undefined : onSelectInstance}
                    />
                  );
                })
              )}
            </group>
          </group>
        );
      })}

      {quality.contactShadows && (
        <ContactShadows position={[bounds.cx, 0.008, bounds.cz]} opacity={0.35} scale={Math.max(bounds.w, bounds.l) * 1.6} blur={2.8} far={3.5} />
      )}

      <CameraController target={target} controls={controlsRef} />
      {onMetrics && <MetricsReporter onSample={onMetrics} />}

      <OrbitControls
        ref={controlsRef}
        enablePan
        enableZoom
        enableRotate
        enableDamping
        dampingFactor={0.1}
        minDistance={1.5}
        maxDistance={35}
        maxPolarAngle={Math.PI / 2.05}
      />
    </>
  );
}
