/**
 * HomeRenderer v2 — motore R3F premium.
 *
 * Changes vs v1:
 *   • PBR embedded materials PRESERVATI. Override solo se `tint` esplicito.
 *   • Tone mapping ACES filmic + colorSpace SRGB + exposure calibrato.
 *   • Soft shadows PCF + shadow map 2048.
 *   • Hemi + directional key + fill; environment lighting light-preset.
 *   • Camera easing time-based (framerate-independent).
 *   • RoomShell con floor material per-room (parquet_oak, tile, marble).
 *   • Battiscopa (baseboard) e ceiling opzionale.
 */
/* eslint-disable react/no-unknown-property */
import React, { useMemo, useRef } from 'react';
import { useLoader, useFrame, useThree } from '@react-three/fiber/native';
import { OrbitControls, ContactShadows } from '@react-three/drei/native';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { HomeConfiguration, RoomPlacement, PickedInstance, FloorMaterial } from '../types';
import { homeBounds } from '../demoHome';
import { defaultKind, defaultRoof, defaultFloor } from '../templates';
const suggestedFloor = defaultFloor;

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
  const scene = useMemo(() => {
    const c = gltf.scene.clone(true);
    c.traverse((o: any) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        // Preserva materiale PBR embedded.
        // Override SOLO se tint esplicito → tinting via .color, mantengo tutto il resto.
        if (tint) {
          const src: any = Array.isArray(o.material) ? o.material[0] : o.material;
          const m = src?.clone ? src.clone() : new THREE.MeshStandardMaterial();
          if (m.color?.set) m.color.set(tint);
          o.material = m;
        }
      }
    });
    return c;
  }, [gltf, tint]);
  return (
    <group
      position={position}
      rotation-y={rotationY}
      scale={scale}
      userData={{ kind: 'instance', instanceId, assetId, roomId }}
      onClick={(e: any) => { e.stopPropagation(); onPick?.({ instanceId, assetId, roomId, worldX, worldZ }); }}
    >
      <primitive object={scene} />
    </group>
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

      {/* Roof: sloped gable (attic) o sloped mono (loft) — solo in room view */}
      {!hideWalls && showFullWalls && roof === 'sloped_gable' && (
        <mesh position={[0, wallH + 0.4, 0]} castShadow receiveShadow>
          <coneGeometry args={[Math.max(room.width, room.length) * 0.7, 0.8, 4]} />
          <meshStandardMaterial color="#8B6650" roughness={0.9} />
        </mesh>
      )}
      {!hideWalls && showFullWalls && roof === 'sloped_mono' && (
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
  }, [gl]);
  return null;
}

// ── Metrics reporter ──
function MetricsReporter({ onSample }: { onSample: (m: { fps: number; drawCalls: number; triangles: number; meshes: number }) => void }) {
  const { gl, scene } = useThree();
  const last = useRef(performance.now());
  const frames = useRef(0);
  const lastDrawCalls = useRef(0);
  useFrame(() => {
    frames.current += 1;
    // gl.info.render.calls resetta a ogni frame — leggo dentro useFrame post-render tramite requestAnimationFrame timing
    const info: any = (gl as any).info;
    if (info?.render?.calls) lastDrawCalls.current = info.render.calls;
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

      {/* Lighting: hemi + soft key + fill — no Environment (RN safe) */}
      <ambientLight intensity={0.32} />
      <hemisphereLight args={['#F5F1E6', '#B8A98A', 0.55]} />
      <directionalLight
        position={[8, 12, 6]}
        intensity={1.15}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-left={-14}
        shadow-camera-right={14}
        shadow-camera-top={14}
        shadow-camera-bottom={-14}
        shadow-camera-near={0.5}
        shadow-camera-far={40}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-5, 7, -3]} intensity={0.35} />
      <directionalLight position={[0, 6, 8]} intensity={0.25} />

      {/* Ground plane globale */}
      <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]} position={[bounds.cx, -0.02, bounds.cz]}>
        <planeGeometry args={[bounds.w * 2.2, bounds.l * 2.2]} />
        <meshStandardMaterial color="#E6E2D6" roughness={0.95} />
      </mesh>

      {/* Rooms */}
      {config.rooms.map((room) => {
        const isSelected = room.roomId === selectedRoomId;
        // In Room View nascondi le altre stanze
        if (!isOverview && !isSelected) return null;
        const hideWalls = isOverview;
        const roomInstances = config.instances.filter((i) => i.roomId === room.roomId);
        return (
          <group key={room.roomId}>
            <RoomShell
              room={room}
              hideWalls={hideWalls}
              cutawayFace={!isOverview && isSelected ? 'front' : null}
              onPickRoom={isOverview ? onSelectRoom : undefined}
            />
            <group position={[room.x, 0, room.z]} rotation-y={room.rotationY}>
              {roomInstances.map((inst) => {
                const uri = uris[inst.assetId];
                if (!uri) return null;
                const cos = Math.cos(room.rotationY), sin = Math.sin(room.rotationY);
                const wx = room.x + inst.lx * cos - inst.lz * sin;
                const wz = room.z + inst.lx * sin + inst.lz * cos;
                return (
                  <GLB
                    key={inst.instanceId}
                    uri={uri}
                    instanceId={inst.instanceId}
                    assetId={inst.assetId}
                    roomId={inst.roomId}
                    position={[inst.lx, inst.ly ?? 0, inst.lz]}
                    rotationY={inst.rotationY}
                    scale={inst.scale}
                    tint={inst.tint}
                    worldX={wx}
                    worldZ={wz}
                    onPick={isOverview ? undefined : onSelectInstance}
                  />
                );
              })}
            </group>
          </group>
        );
      })}

      <ContactShadows position={[bounds.cx, 0.008, bounds.cz]} opacity={0.35} scale={Math.max(bounds.w, bounds.l) * 1.6} blur={2.8} far={3.5} />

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
