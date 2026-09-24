/**
 * RoomPresetShell — Digital Twin V2 (iter 52) — Home-composition renderer.
 *
 * Rende una singola stanza componendo:
 *   • RoomShell parametrico (source of truth per altezza=2.70m e footprint)
 *   • RoomPreset GLB posizionato NEL LOCALE DELLA SHELL
 *
 * TRANSFORM COMPOSITION (letto dal outer al inner):
 *   1. RoomPlacement (world)    → <group position=[px,0,pz] rotation=[0,ry,0]>
 *   2. RoomShell (parametric)   → floor + walls + baseboards attorno a origine locale
 *   3. RoomPreset (local)       → <group rotation=[0,defaultYawInShell,0]
 *                                       position=[offsetX,0,offsetZ]>
 *                                    <primitive object={glb.scene}/>
 *                                  </group>
 *
 * Ruotando la stanza (rotationY del RoomPlacement) SHELL + PRESET ruotano
 * insieme come un blocco rigido: i mobili restano orientati correttamente
 * rispetto alle proprie pareti (cucina contro back-wall, letto contro back-wall).
 */
/* eslint-disable react/no-unknown-property, @typescript-eslint/no-explicit-any */
import React, { Suspense, useMemo, useEffect } from 'react';
import { useLoader, useFrame } from '@react-three/fiber/native';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Asset } from 'expo-asset';
import * as THREE from 'three';
import type { RoomPlacement } from '../types';
import { STANDARD_ROOM_HEIGHT } from '../device-anchors';
import { enhanceGLBMaterials } from '../renderer-quality';
import { getPreset } from './room-preset-registry';
import type { WallSide } from './layout-utils';
import { ck } from '../twin-checkpoints';

const WALL_COLOR_INDOOR = '#F1EDE3';
const FLOOR_COLOR_INDOOR = '#B58860';
const FLOOR_COLOR_OUTDOOR = '#C7B58F'; // paved/ground tone, slightly warmer
const BASEBOARD_COLOR = '#E8E1D1';
const WALL_THICKNESS = 0.06;

/**
 * Optional shell theme override. HomeTPM will pass this per-house to let
 * end-users customize wall color, floor color, baseboards etc. WITHOUT
 * modifying the Meshy GLB. Keeping the override at shell level guarantees
 * the same envelope can be re-styled without touching preset content.
 */
export interface ShellTheme {
  wallColor?: string;
  floorColor?: string;
  baseboardColor?: string;
  hideBaseboards?: boolean;
}

interface Props {
  room: RoomPlacement;
  /** presetId to render inside the shell. If undefined → empty shell. */
  presetId?: string;
  /** Wall sides to SKIP (deterministic shared-wall dedup). */
  skipSides?: Set<WallSide>;
  /** LOD to load: 'lod2' overview / 'lod1' room. Default: 'lod2'. */
  lod?: 'lod0' | 'lod1' | 'lod2';
  /** Selection highlight (for editor mode). */
  selected?: boolean;
  /** Ghost/preview mode (dashed, translucent). */
  ghost?: boolean;
  /** Skip ceiling to keep top-down view readable. */
  hideCeiling?: boolean;
  /**
   * Override environmentType inferred from the preset registry. Useful for
   * ghost previews or when the preset is not yet resolved.
   */
  environmentTypeOverride?: 'indoor' | 'outdoor';
  /**
   * Per-house/per-room theming (colors/materials). Currently affects indoor
   * shells only. Outdoor shells (balcony/terrace/garden) ignore wall theming
   * because they don't render walls.
   */
  theme?: ShellTheme;
  /**
   * Position override applied to the shell wrapper. When defined, we ignore
   * `room.x`/`room.z` and use these instead — used by the editor for silent
   * drag updates (position tracked outside history state).
   */
  positionOverride?: { x: number; z: number };
  /**
   * Pointer event forwards. Invoked by the invisible hit-box plane that
   * overlays each room. The parent handles tap/drag disambiguation.
   */
  onPointerDown?: (roomId: string, worldX: number, worldZ: number) => void;
  onPointerMove?: (roomId: string, worldX: number, worldZ: number) => void;
  onPointerUp?: (roomId: string) => void;
  /**
   * Block C (Dollhouse refactor): when false, the shell does NOT render its
   * own walls / floor / baseboards / ceiling — those are rendered globally
   * by `DollhouseRoot`. The shell only renders:
   *   - hitbox for pointer events
   *   - selection outline
   *   - the preset GLB (positioned relative to shell origin)
   * Default true (backward compat for isolated dev routes like /twin-room).
   */
  renderShell?: boolean;
  /** Optional envMap (PMREM) to apply to the preset GLB materials. */
  envMap?: any;
  envMapIntensity?: number;
  /** Callback fired once the preset GLB is fully loaded & mounted. */
  onPresetReady?: (roomId: string) => void;
}

// ── GLB inner primitive: applies preset-local transform (defaultYawInShell + offset).
//
// REGRESSION BISECT (c86a235 → HEAD):
//   Il pattern async `useAssetLocalUri` + split PresetInner/PresetInnerLoaded
//   causava crash native iOS. Root cause: con 9+ rooms montate in un solo
//   `<Suspense fallback={null}>`, la sequenza
//     setState(uri) → mount PresetInnerLoaded → useLoader throw promise
//   forzava l'UNMOUNT dei fratelli condivisi durante l'attesa Suspense; al
//   resolve, tutti i 9 fratelli remount, ogni remount rilancia
//   Asset.downloadAsync() + useLoader → cascade di 9×9 texture upload/parse
//   simultanei su expo-gl → OOM/Jetsam kill.
//
// FIX: torniamo al pattern LKG SINCRONO
//   uri = Asset.fromModule(modId).uri
// Per gli asset bundled in EAS/Metro `.uri` è già valido come `file://`
// istantaneamente (no async), quindi useLoader viene chiamato UNA sola volta
// per stanza, con un solo Suspense throw per stanza, senza cascading remount.
function PresetInner({ presetId, lod = 'lod2', envMap, envMapIntensity, onReady }: {
  presetId: string; lod?: 'lod0'|'lod1'|'lod2';
  envMap?: any; envMapIntensity?: number;
  onReady?: () => void;
}) {
  const p = getPreset(presetId);
  const modId = p ? (lod === 'lod0' ? p.glbLod0 : lod === 'lod1' ? p.glbLod1 : p.glbLod2) : 0;
  const uri = p ? Asset.fromModule(modId).uri : '';
  React.useEffect(() => {
    if (p) ck('preset:mount', { presetId, uri: uri.slice(0, 60) });
    return () => { if (p) ck('preset:unmount', { presetId }); };
  }, [presetId, uri, p]);
  const gltf: any = useLoader(GLTFLoader, uri, (loader: any) => {
    try { loader.setMeshoptDecoder(MeshoptDecoder); } catch { /* ignore */ }
  });
  useEffect(() => {
    if (gltf?.scene) {
      enhanceGLBMaterials(gltf.scene, { envMap, envMapIntensity });
      ck('preset:gltf-ready', { presetId });
      onReady?.();
    }
  }, [gltf, presetId, onReady, envMap, envMapIntensity]);
  if (!p || !gltf?.scene) return null;
  return (
    <group rotation={[0, p.defaultYawInShell, 0]} position={[p.offsetX, 0, p.offsetZ]}>
      <primitive object={gltf.scene} />
    </group>
  );
}

// ── Shell walls (parametric) — every wall is drawn only if NOT in skipSides.
function ShellWalls({ w, d, skip, ghost, selected, wallColor }: { w: number; d: number; skip: Set<WallSide>; ghost?: boolean; selected?: boolean; wallColor: string }) {
  const h = STANDARD_ROOM_HEIGHT;
  const t = WALL_THICKNESS;
  const mat = useMemo(() => new THREE.MeshStandardMaterial({
    color: selected ? '#FFF5CC' : wallColor,
    roughness: 0.9,
    transparent: !!ghost,
    opacity: ghost ? 0.35 : 1,
  }), [ghost, selected, wallColor]);
  return (
    <group>
      {/* N wall (−Z, back) */}
      {!skip.has('N') && (
        <mesh position={[0, h/2, -d/2 - t/2]} castShadow receiveShadow material={mat}>
          <boxGeometry args={[w + t*2, h, t]} />
        </mesh>
      )}
      {/* S wall (+Z, front) */}
      {!skip.has('S') && (
        <mesh position={[0, h/2, d/2 + t/2]} castShadow receiveShadow material={mat}>
          <boxGeometry args={[w + t*2, h, t]} />
        </mesh>
      )}
      {/* W wall (−X, left) */}
      {!skip.has('W') && (
        <mesh position={[-w/2 - t/2, h/2, 0]} castShadow receiveShadow material={mat}>
          <boxGeometry args={[t, h, d]} />
        </mesh>
      )}
      {/* E wall (+X, right) */}
      {!skip.has('E') && (
        <mesh position={[w/2 + t/2, h/2, 0]} castShadow receiveShadow material={mat}>
          <boxGeometry args={[t, h, d]} />
        </mesh>
      )}
    </group>
  );
}

// ── Floor (always drawn, one per room, complanar y=0).
function ShellFloor({ w, d, color, ghost }: { w: number; d: number; color?: string; ghost?: boolean }) {
  return (
    <mesh receiveShadow rotation={[-Math.PI/2, 0, 0]} position={[0, 0.001, 0]}>
      <planeGeometry args={[w, d]} />
      <meshStandardMaterial
        color={color ?? FLOOR_COLOR_INDOOR}
        roughness={0.75}
        transparent={!!ghost}
        opacity={ghost ? 0.4 : 1}
      />
    </mesh>
  );
}

// ── Baseboards (only for non-skipped walls) — polish detail.
function Baseboards({ w, d, skip, color }: { w: number; d: number; skip: Set<WallSide>; color: string }) {
  const bh = 0.07, t = 0.03;
  return (
    <group>
      {!skip.has('N') && (
        <mesh position={[0, bh/2, -d/2 + t/2]} receiveShadow>
          <boxGeometry args={[w, bh, t]} />
          <meshStandardMaterial color={color} roughness={0.7} />
        </mesh>
      )}
      {!skip.has('S') && (
        <mesh position={[0, bh/2, d/2 - t/2]} receiveShadow>
          <boxGeometry args={[w, bh, t]} />
          <meshStandardMaterial color={color} roughness={0.7} />
        </mesh>
      )}
      {!skip.has('W') && (
        <mesh position={[-w/2 + t/2, bh/2, 0]} receiveShadow>
          <boxGeometry args={[t, bh, d]} />
          <meshStandardMaterial color={color} roughness={0.7} />
        </mesh>
      )}
      {!skip.has('E') && (
        <mesh position={[w/2 - t/2, bh/2, 0]} receiveShadow>
          <boxGeometry args={[t, bh, d]} />
          <meshStandardMaterial color={color} roughness={0.7} />
        </mesh>
      )}
    </group>
  );
}

// ── Selection outline (green thin line above walls, for editor mode).
function SelectionOutline({ w, d }: { w: number; d: number }) {
  const t = WALL_THICKNESS;
  const y = STANDARD_ROOM_HEIGHT + 0.03;
  return (
    <group position={[0, y, 0]}>
      <mesh><boxGeometry args={[w + t*2, 0.02, 0.02]} /><meshBasicMaterial color="#00FF88" /></mesh>
      <mesh position={[0, 0, d/2]}><boxGeometry args={[w + t*2, 0.02, 0.02]} /><meshBasicMaterial color="#00FF88" /></mesh>
      <mesh position={[0, 0, -d/2]}><boxGeometry args={[w + t*2, 0.02, 0.02]} /><meshBasicMaterial color="#00FF88" /></mesh>
      <mesh rotation={[0, Math.PI/2, 0]}><boxGeometry args={[d, 0.02, 0.02]} /><meshBasicMaterial color="#00FF88" /></mesh>
      <mesh rotation={[0, Math.PI/2, 0]} position={[w/2, 0, 0]}><boxGeometry args={[d, 0.02, 0.02]} /><meshBasicMaterial color="#00FF88" /></mesh>
      <mesh rotation={[0, Math.PI/2, 0]} position={[-w/2, 0, 0]}><boxGeometry args={[d, 0.02, 0.02]} /><meshBasicMaterial color="#00FF88" /></mesh>
    </group>
  );
}

// ── FadingShellWalls: 4 muri con opacity progressiva basata su angolo camera
//    + distanza. UN SOLO useFrame per stanza (throttled a 8 Hz) aggiorna
//    le opacity target di tutti e 4 i muri. Lerp smooth verso target ogni tick
//    → transizione naturale, niente ON/OFF.
//
//    Regola:
//    • Muro "front-facing" (camera lo guarda) → opacity fade verso 0
//    • Muro "back-facing" (camera dall'altra parte) → opacity 1
//    • Camera vicina (distance < roomSize) → più trasparenza sul front
//    • Camera lontana → tutti visibili (ma slight fade sul front)
function FadingShellWalls({ w, d, skip, ghost, selected, wallColor, groupRef, enableFade, roomRotationY }: {
  w: number; d: number; skip: Set<WallSide>; ghost?: boolean; selected?: boolean; wallColor: string;
  groupRef: React.MutableRefObject<any>; enableFade: boolean; roomRotationY: number;
}) {
  const h = STANDARD_ROOM_HEIGHT, t = WALL_THICKNESS;
  const emissive = selected ? new THREE.Color('#5CE3A0') : new THREE.Color('#000000');
  // Uno MeshStandardMaterial per lato (opacity indipendente)
  const matN = React.useMemo(() => new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.85, metalness: 0.0, emissive, transparent: true, opacity: ghost ? 0.35 : 1 }), [wallColor, emissive, ghost]);
  const matS = React.useMemo(() => new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.85, metalness: 0.0, emissive, transparent: true, opacity: ghost ? 0.35 : 1 }), [wallColor, emissive, ghost]);
  const matE = React.useMemo(() => new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.85, metalness: 0.0, emissive, transparent: true, opacity: ghost ? 0.35 : 1 }), [wallColor, emissive, ghost]);
  const matW = React.useMemo(() => new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.85, metalness: 0.0, emissive, transparent: true, opacity: ghost ? 0.35 : 1 }), [wallColor, emissive, ghost]);
  const targetsRef = React.useRef({ N: 1, S: 1, E: 1, W: 1 });
  const lastCheckRef = React.useRef(0);
  React.useEffect(() => () => { matN.dispose(); matS.dispose(); matE.dispose(); matW.dispose(); }, [matN, matS, matE, matW]);
  useFrame(({ camera, clock }) => {
    if (!enableFade) {
      // Nessun fade: opacity 1 fissa (o ghost). Skip lerp.
      const op = ghost ? 0.35 : 1;
      matN.opacity = matS.opacity = matE.opacity = matW.opacity = op;
      return;
    }
    const now = clock.elapsedTime * 1000;
    // Ricalcolo target opacity ogni 125ms (8 Hz). Interpolazione lerp ogni frame.
    if (now - lastCheckRef.current > 125) {
      lastCheckRef.current = now;
      const g = groupRef.current;
      if (g) {
        const gp = new THREE.Vector3(); g.getWorldPosition(gp);
        const cp = camera.position;
        const dx = cp.x - gp.x, dz = cp.z - gp.z;
        // compenso rotazione locale della stanza
        const cosR = Math.cos(-roomRotationY), sinR = Math.sin(-roomRotationY);
        const lx = dx * cosR - dz * sinR;
        const lz = dx * sinR + dz * cosR;
        const roomDiag = Math.hypot(w, d);
        const distance = Math.hypot(lx, lz);
        // Distance factor: 0 se dentro/vicino, 1 se lontano
        const distF = Math.min(1, Math.max(0, (distance - roomDiag * 0.5) / (roomDiag * 1.5)));
        // Front-facing coefficient per ogni lato: dot product camera direction vs wall outward normal.
        // Normalize camera dir in local space:
        const dirLen = Math.max(0.001, Math.hypot(lx, lz));
        const nx = lx / dirLen, nz = lz / dirLen;
        // Normali outward: E=(+1,0), W=(-1,0), N=(0,-1) (verso -Z), S=(0,+1)
        // frontness = clamp(dot(cameraDir, outward), 0, 1) → 1 = camera sta guardando quel muro
        const frontE = Math.max(0, nx);
        const frontW = Math.max(0, -nx);
        const frontN = Math.max(0, -nz);
        const frontS = Math.max(0, nz);
        // Opacity target: opaco quando back o lontano, trasparente quando front+vicino
        // opacity = 1 - front * (1 - distF)^2   → curva morbida
        const fadeStrength = (1 - distF) * (1 - distF);
        const baseOpacity = ghost ? 0.35 : 1;
        targetsRef.current.N = baseOpacity * (1 - frontN * fadeStrength * 0.92);
        targetsRef.current.S = baseOpacity * (1 - frontS * fadeStrength * 0.92);
        targetsRef.current.E = baseOpacity * (1 - frontE * fadeStrength * 0.92);
        targetsRef.current.W = baseOpacity * (1 - frontW * fadeStrength * 0.92);
      }
    }
    // Lerp smooth ogni frame (delta ~16ms) verso target
    const lerp = 0.12;
    matN.opacity += (targetsRef.current.N - matN.opacity) * lerp;
    matS.opacity += (targetsRef.current.S - matS.opacity) * lerp;
    matE.opacity += (targetsRef.current.E - matE.opacity) * lerp;
    matW.opacity += (targetsRef.current.W - matW.opacity) * lerp;
  });
  return (
    <group>
      {!skip.has('N') && (
        <mesh position={[0, h/2, -d/2 - t/2]} material={matN}>
          <boxGeometry args={[w + t*2, h, t]} />
        </mesh>
      )}
      {!skip.has('S') && (
        <mesh position={[0, h/2, d/2 + t/2]} material={matS}>
          <boxGeometry args={[w + t*2, h, t]} />
        </mesh>
      )}
      {!skip.has('W') && (
        <mesh position={[-w/2 - t/2, h/2, 0]} material={matW}>
          <boxGeometry args={[t, h, d]} />
        </mesh>
      )}
      {!skip.has('E') && (
        <mesh position={[w/2 + t/2, h/2, 0]} material={matE}>
          <boxGeometry args={[t, h, d]} />
        </mesh>
      )}
    </group>
  );
}

// LEGACY: AdaptiveShellWalls sostituito da FadingShellWalls (progressive fade).
function AdaptiveShellWalls(props: any) { return <FadingShellWalls {...props} enableFade={props.enableCutaway} />; }

export function RoomPresetShell({
  room, presetId, skipSides, lod = 'lod2', selected, ghost, hideCeiling,
  environmentTypeOverride, theme,
  positionOverride,
  onPointerDown, onPointerMove, onPointerUp,
  cutawayEnabled = false,
  renderShell = true,
  envMap,
  envMapIntensity,
  onPresetReady,
}: Props & { cutawayEnabled?: boolean }) {
  const skip = skipSides ?? new Set<WallSide>();
  const w = room.width;
  const d = room.length;
  const preset = presetId ? getPreset(presetId) : undefined;
  const envType: 'indoor' | 'outdoor' =
    environmentTypeOverride ?? preset?.environmentType ?? 'indoor';
  const isOutdoor = envType === 'outdoor';
  const wallColor      = theme?.wallColor      ?? WALL_COLOR_INDOOR;
  const baseboardColor = theme?.baseboardColor ?? BASEBOARD_COLOR;
  const floorColor     = theme?.floorColor     ?? (isOutdoor ? FLOOR_COLOR_OUTDOOR : FLOOR_COLOR_INDOOR);
  const showBaseboards = !isOutdoor && !theme?.hideBaseboards;
  const posX = positionOverride?.x ?? room.x;
  const posZ = positionOverride?.z ?? room.z;

  // LOADING GATE: se c'è un preset, ShellWalls+baseboards+ceiling NON vengono
  // renderizzati finché il GLB non è pronto. Evita il flash "muri vuoti prima
  // del preset" osservato su iOS. Se non c'è preset (edge case), ready subito.
  const [presetReady, setPresetReady] = React.useState<boolean>(!presetId || !!ghost);
  const groupRef = React.useRef<any>(null);

  return (
    <group ref={groupRef} position={[posX, 0, posZ]} rotation={[0, room.rotationY, 0]}>
      {/* Floor: solo se renderShell=true (backward compat routes). In modalità
       *  Dollhouse (renderShell=false) i floor sono composti in DollhouseRoot. */}
      {renderShell && <ShellFloor w={w} d={d} color={floorColor} ghost={ghost} />}

      {(onPointerDown || onPointerMove || onPointerUp) && !ghost && (
        <mesh
          position={[0, 0.35, 0]}
          onPointerDown={(e: any) => {
            if (onPointerDown) {
              e.stopPropagation();
              onPointerDown(room.roomId, e.point?.x ?? posX, e.point?.z ?? posZ);
            }
          }}
          onPointerMove={(e: any) => {
            if (onPointerMove && e.buttons) {
              onPointerMove(room.roomId, e.point?.x ?? posX, e.point?.z ?? posZ);
            }
          }}
          onPointerUp={(e: any) => {
            if (onPointerUp) {
              e.stopPropagation();
              onPointerUp(room.roomId);
            }
          }}
        >
          <boxGeometry args={[w * 0.92, 0.7, d * 0.92]} />
          <meshBasicMaterial color="#000" transparent opacity={0} depthWrite={false} />
        </mesh>
      )}

      {/* Walls + baseboards SOLO in modalità legacy (renderShell=true).
       *  In modalità Dollhouse i muri sono globali (DollhouseRoot). */}
      {renderShell && !isOutdoor && presetReady && (
        <FadingShellWalls
          w={w} d={d} skip={skip} ghost={ghost} selected={selected} wallColor={wallColor}
          groupRef={groupRef} enableFade={cutawayEnabled} roomRotationY={room.rotationY}
        />
      )}
      {renderShell && showBaseboards && presetReady && (
        <Baseboards w={w} d={d} skip={skip} color={baseboardColor} />
      )}

      {selected && !ghost && <SelectionOutline w={w} d={d} />}

      {presetId && !ghost && (
        <Suspense fallback={null}>
          <PresetInner
            presetId={presetId}
            lod={lod}
            envMap={envMap}
            envMapIntensity={envMapIntensity}
            onReady={() => { setPresetReady(true); onPresetReady?.(room.roomId); }}
          />
        </Suspense>
      )}

      {renderShell && !isOutdoor && !hideCeiling && !ghost && presetReady && (
        // discreet ceiling reference cap – transparent green plane exactly at STANDARD_ROOM_HEIGHT
        <mesh position={[0, STANDARD_ROOM_HEIGHT, 0]} rotation={[-Math.PI/2, 0, 0]}>
          <planeGeometry args={[w, d]} />
          <meshBasicMaterial color="#00FF88" transparent opacity={0.05} />
        </mesh>
      )}
    </group>
  );
}
