/**
 * HomeRenderer — motore R3F unico che rende una HomeConfiguration.
 *
 * Contract:
 *   • Riceve HomeConfiguration + selectedRoomId (null = Home Overview).
 *   • Rende tutte le stanze in world-space (Y-up, 1u = 1m).
 *   • Camera anima tra "overview bounds" e "room bounds" nello stesso Canvas.
 *   • Object picking:
 *       - Overview mode: tap sul floor di una stanza → onSelectRoom(roomId)
 *       - Room mode: tap su un'istanza → onSelectInstance({instanceId, assetId, roomId, worldX, worldZ})
 *   • Nessuna dipendenza dai template dopo la generazione: legge solo config.
 */
/* eslint-disable @typescript-eslint/no-explicit-any, react/no-unknown-property */
import React, { useEffect, useMemo, useRef, Suspense } from 'react';
import { useLoader, useFrame, useThree } from '@react-three/fiber/native';
import { OrbitControls, ContactShadows } from '@react-three/drei/native';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { HomeConfiguration, RoomPlacement, InstancePlacement, PickedInstance } from '../types';
import { homeBounds } from '../demoHome';

// Palette pareti/pavimenti per room type (readability in overview)
const ROOM_FLOOR: Record<string, string> = {
  kitchen: '#D9CFB8',
  living_room: '#CBB99F',
  bedroom: '#C9BFA6',
  bathroom: '#CFD9DC',
  dining_room: '#D3C7AE',
  kids_room: '#D9C7AB',
  office: '#CBBFA6',
  laundry: '#D0D0C8',
  garage: '#BFBFBF',
  entry: '#D0C6AE',
  garden: '#A9C79C',
  patio: '#C9BC9B',
  pool_area: '#A0C4D6',
};
const ROOM_WALL = '#F5F3EC';

// ── GLB istanza wrappata in un <group userData=picking> ──
function GLB({
  uri, instanceId, assetId, roomId, position, rotationY, scale, tint, worldX, worldZ,
  onPick,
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
        if (tint) {
          o.material = new THREE.MeshStandardMaterial({
            color: tint,
            roughness: tint === '#B5B7BA' || tint === '#C79A5A' ? 0.35 : 0.75,
            metalness: tint === '#B5B7BA' ? 0.65 : tint === '#C79A5A' ? 0.5 : 0.02,
          });
        }
      }
    });
    return c;
  }, [gltf, tint]);
  return (
    <group
      position={position}
      rotation-y={rotationY}
      scale={scale ?? 1}
      userData={{ kind: 'instance', instanceId, assetId, roomId }}
      onClick={(e: any) => {
        e.stopPropagation();
        onPick?.({ instanceId, assetId, roomId, worldX, worldZ });
      }}
    >
      <primitive object={scene} />
    </group>
  );
}

// ── Shell di una stanza: pavimento + 4 pareti minimali ──
function RoomShell({
  room, dimmed, onPickRoom, hideWalls, cutawayFace,
}: {
  room: RoomPlacement;
  dimmed: boolean;
  hideWalls: boolean;
  cutawayFace?: 'front' | null;
  onPickRoom?: (roomId: string) => void;
}) {
  const floorColor = ROOM_FLOOR[room.type] ?? '#CFCCC0';
  const wallColor = ROOM_WALL;
  const opacity = dimmed ? 0.35 : 1;
  const wallH = room.height;
  const t = 0.1; // wall thickness
  return (
    <group position={[room.x, 0, room.z]} rotation-y={room.rotationY} userData={{ kind: 'room', roomId: room.roomId }}>
      {/* Pavimento — tappabile in overview */}
      <mesh
        receiveShadow
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.001, 0]}
        onClick={(e: any) => {
          if (!onPickRoom) return;
          e.stopPropagation();
          onPickRoom(room.roomId);
        }}
      >
        <planeGeometry args={[room.width, room.length]} />
        <meshStandardMaterial color={floorColor} roughness={0.85} transparent={dimmed} opacity={opacity} />
      </mesh>
      {!hideWalls && (
        <>
          {/* Parete posteriore (Z-) */}
          <mesh position={[0, wallH / 2, -room.length / 2 - t / 2]} castShadow receiveShadow>
            <boxGeometry args={[room.width + t * 2, wallH, t]} />
            <meshStandardMaterial color={wallColor} roughness={0.9} transparent={dimmed} opacity={opacity} />
          </mesh>
          {/* Parete sinistra (X-) */}
          <mesh position={[-room.width / 2 - t / 2, wallH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[t, wallH, room.length]} />
            <meshStandardMaterial color={wallColor} roughness={0.9} transparent={dimmed} opacity={opacity} />
          </mesh>
          {/* Parete destra (X+) */}
          <mesh position={[room.width / 2 + t / 2, wallH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[t, wallH, room.length]} />
            <meshStandardMaterial color={wallColor} roughness={0.9} transparent={dimmed} opacity={opacity} />
          </mesh>
          {/* Parete anteriore (Z+) — se cutawayFace='front' non renderizzata (per Room View) */}
          {cutawayFace !== 'front' && (
            <mesh position={[0, wallH / 2, room.length / 2 + t / 2]} castShadow receiveShadow>
              <boxGeometry args={[room.width + t * 2, wallH, t]} />
              <meshStandardMaterial color={wallColor} roughness={0.9} transparent={dimmed} opacity={opacity} />
            </mesh>
          )}
        </>
      )}
    </group>
  );
}

// ── Camera Controller: anima verso bounds target ──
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
      // Vista isometrica dall'alto — dobbiamo vedere l'intera casa
      const dist = maxDim * 2.2;
      return {
        pos: new THREE.Vector3(target.cx + dist * 0.5, dist * 1.1, target.cz + dist * 0.55),
        tgt: new THREE.Vector3(target.cx, 0, target.cz),
      };
    }
    // Room view: prospettica bassa/media, camera all'altezza dei mobili
    const dist = maxDim * 1.5;
    return {
      pos: new THREE.Vector3(target.cx + dist * 0.7, target.height * 0.55 + dist * 0.35, target.cz + dist * 1.0),
      tgt: new THREE.Vector3(target.cx, target.height * 0.25, target.cz),
    };
  }, [target]);

  useFrame(() => {
    const c = controls.current;
    // Lerp position + target (rate maggiore per convergere in ~1s)
    camera.position.lerp(desired.pos, 0.12);
    if (c && c.target) {
      c.target.lerp(desired.tgt, 0.12);
      c.update();
    }
  });
  return null;
}

// ── Metrics reporter (draw calls, tris, meshes) ──
function MetricsReporter({ onSample }: { onSample: (m: { fps: number; drawCalls: number; triangles: number; meshes: number }) => void }) {
  const { gl, scene } = useThree();
  const last = useRef(performance.now());
  const frames = useRef(0);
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
      const info: any = (gl as any).info;
      const drawCalls = info?.render?.calls ?? 0;
      onSample({ fps: frames.current, drawCalls, triangles, meshes });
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
    return {
      cx: bounds.cx, cz: bounds.cz,
      w: bounds.w, l: bounds.l,
      height: 3,
      mode: 'overview' as const,
    };
  }, [selectedRoom, bounds]);

  return (
    <>
      {/* Lighting */}
      <ambientLight intensity={0.45} />
      <hemisphereLight args={['#FFFFFF', '#C8B899', 0.55]} />
      <directionalLight
        position={[6, 10, 6]}
        intensity={1.0}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-left={-12}
        shadow-camera-right={12}
        shadow-camera-top={12}
        shadow-camera-bottom={-12}
        shadow-bias={-0.0005}
      />
      <directionalLight position={[-4, 6, -3]} intensity={0.35} />

      {/* Ground plane globale (base neutra) */}
      <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]} position={[bounds.cx, -0.02, bounds.cz]}>
        <planeGeometry args={[bounds.w * 1.8, bounds.l * 1.8]} />
        <meshStandardMaterial color="#E8E4D8" roughness={0.95} />
      </mesh>

      {/* Rooms: shell + instances */}
      {config.rooms.map((room) => {
        const isSelected = room.roomId === selectedRoomId;
        // In Room View nascondi completamente le altre stanze (no dim, no wireframe)
        if (!isOverview && !isSelected) return null;
        const hideWalls = isOverview; // in overview mostriamo solo floor+arredi per leggibilità
        const roomInstances = config.instances.filter((i) => i.roomId === room.roomId);
        const showInstances = true;
        return (
          <group key={room.roomId}>
            <RoomShell
              room={room}
              dimmed={false}
              hideWalls={hideWalls}
              cutawayFace={!isOverview && isSelected ? 'front' : null}
              onPickRoom={isOverview ? onSelectRoom : undefined}
            />
            {showInstances && (
              <group position={[room.x, 0, room.z]} rotation-y={room.rotationY}>
                {roomInstances.map((inst) => {
                  const uri = uris[inst.assetId];
                  if (!uri) return null;
                  // Compute world XZ per debug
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
            )}
          </group>
        );
      })}

      {/* Contact shadow gruppo */}
      <ContactShadows position={[bounds.cx, 0.01, bounds.cz]} opacity={0.4} scale={Math.max(bounds.w, bounds.l) * 1.4} blur={2.6} far={3} />

      <CameraController target={target} controls={controlsRef} />
      {onMetrics && <MetricsReporter onSample={onMetrics} />}

      <OrbitControls
        ref={controlsRef}
        enablePan
        enableZoom
        enableRotate
        enableDamping
        dampingFactor={0.1}
        minDistance={2}
        maxDistance={30}
        maxPolarAngle={Math.PI / 2.05}
      />
    </>
  );
}
