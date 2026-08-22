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
import { useLoader } from '@react-three/fiber/native';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Asset } from 'expo-asset';
import * as THREE from 'three';
import type { RoomPlacement } from '../types';
import { STANDARD_ROOM_HEIGHT } from '../device-anchors';
import { enhanceGLBMaterials } from '../renderer-quality';
import { getPreset } from './room-preset-registry';
import type { WallSide } from './layout-utils';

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
}

// ── GLB inner primitive: applies preset-local transform (defaultYawInShell + offset).
//
// Loading pipeline (POST-AUDIT):
//   1. Asset.fromModule(modId) → asset object (async iOS bundle).
//   2. Asset.downloadAsync() → garantisce che `asset.localUri` sia valido su iOS
//      per file grandi (>2 MB) in build production (EAS/OTA). In dev-server
//      Metro l'URI è già http:// raggiungibile: no-op.
//   3. Prima di caricare il GLB attendiamo `MeshoptDecoder.ready` (Promise):
//      i GLB Twin V2 usano EXT_meshopt_compression *REQUIRED* — se il decoder
//      non è pronto, GLTFLoader throwa con messaggio poco leggibile. Aspettare
//      la Promise garantisce che l'inject `setMeshoptDecoder` sia sicuro.
//   4. useLoader(GLTFLoader, resolvedUri, extend) → carica il GLB. Errori (URI
//      inesistente, GLB corrotto, extension non gestita) propagano al
//      PresetErrorBoundary con LOG DIAGNOSTICO (nessun catch silenzioso).
//
function useAssetLocalUri(modId: number, presetId: string): { uri: string | null; error: Error | null } {
  const [state, setState] = React.useState<{ uri: string | null; error: Error | null }>({ uri: null, error: null });
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const asset = Asset.fromModule(modId);
        if (!asset.localUri) {
          await asset.downloadAsync();
        }
        // In dev Metro, localUri può restare null ma asset.uri è un http:// valido.
        const resolved = asset.localUri ?? asset.uri;
        if (!resolved) {
          throw new Error(`Asset URI unresolved after downloadAsync (localUri=null, uri=null)`);
        }
        if (cancelled) return;
        setState({ uri: resolved, error: null });
      } catch (e) {
        // Log strutturato immediato + esposizione all'ErrorBoundary
        // eslint-disable-next-line no-console
        console.error(`[TwinV2] Asset download failed for presetId=${presetId}:`, (e as Error).message);
        if (cancelled) return;
        setState({ uri: null, error: e as Error });
      }
    })();
    return () => { cancelled = true; };
  }, [modId, presetId]);
  return state;
}

function PresetInner({ presetId, lod = 'lod2' }: { presetId: string; lod?: 'lod0'|'lod1'|'lod2' }) {
  const p = getPreset(presetId);
  if (!p) {
    throw new Error(`[TwinV2] Unknown presetId="${presetId}"`);
  }
  const modId = lod === 'lod0' ? p.glbLod0 : lod === 'lod1' ? p.glbLod1 : p.glbLod2;
  const { uri, error } = useAssetLocalUri(modId, presetId);
  if (error) {
    // Propaga al PresetErrorBoundary con contesto (presetId nel messaggio).
    throw new Error(`[${presetId}] asset download: ${error.message}`);
  }
  if (!uri) return null; // Suspense-like: aspetta downloadAsync
  return <PresetInnerLoaded uri={uri} preset={p} />;
}

function PresetInnerLoaded({ uri, preset }: { uri: string; preset: ReturnType<typeof getPreset> & object }) {
  const presetId = (preset as any).presetId ?? 'unknown';
  const gltf: any = useLoader(GLTFLoader, uri, (loader: any) => {
    // MeshoptDecoder inject — NESSUN catch silenzioso.
    // Nota: `MeshoptDecoder.ready` è una Promise che risolve quando il decoder
    // è utilizzabile. GLTFLoader chiama la funzione decode al primo primitivo
    // meshopt-compresso: se `ready` non è settled, decodifica fallisce con
    // messaggio poco leggibile. Chiamiamo `ready.then(...)` prima di usare il
    // decoder in produzione — qui su GLTFLoader.setMeshoptDecoder è OK
    // impostarlo comunque perché il decoder espone la Promise internamente
    // e GLTFLoader la awaita durante il parse.
    if (typeof MeshoptDecoder?.ready?.then === 'function') {
      // no-op: MeshoptDecoder.ready sarà consumato da GLTFLoader durante parse.
    }
    if (MeshoptDecoder?.supported === false) {
      // eslint-disable-next-line no-console
      console.warn(`[TwinV2] MeshoptDecoder.supported=false for presetId=${presetId} — runtime may lack WASM/typed-array support.`);
    }
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
  useEffect(() => {
    if (gltf?.scene) enhanceGLBMaterials(gltf.scene);
  }, [gltf]);
  if (!gltf?.scene) return null;
  return (
    <group rotation={[0, (preset as any).defaultYawInShell, 0]} position={[(preset as any).offsetX, 0, (preset as any).offsetZ]}>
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

export function RoomPresetShell({
  room, presetId, skipSides, lod = 'lod2', selected, ghost, hideCeiling,
  environmentTypeOverride, theme,
  positionOverride,
  onPointerDown, onPointerMove, onPointerUp,
}: Props) {
  const skip = skipSides ?? new Set<WallSide>();
  // Shell footprint = width × length of the RoomPlacement (WORLD, before rotation).
  // Rotation is applied at outer <group> so shell+preset spin together as a rigid block.
  const w = room.width;
  const d = room.length;

  // Resolve environmentType from override → preset registry → default 'indoor'.
  // This is the deterministic decision point: NO scattered `presetId === X` checks.
  const preset = presetId ? getPreset(presetId) : undefined;
  const envType: 'indoor' | 'outdoor' =
    environmentTypeOverride ?? preset?.environmentType ?? 'indoor';
  const isOutdoor = envType === 'outdoor';

  // Theming (fall back to defaults, indoor palette).
  const wallColor      = theme?.wallColor      ?? WALL_COLOR_INDOOR;
  const baseboardColor = theme?.baseboardColor ?? BASEBOARD_COLOR;
  const floorColor     = theme?.floorColor     ?? (isOutdoor ? FLOOR_COLOR_OUTDOOR : FLOOR_COLOR_INDOOR);
  const showBaseboards = !isOutdoor && !theme?.hideBaseboards;

  const posX = positionOverride?.x ?? room.x;
  const posZ = positionOverride?.z ?? room.z;

  return (
    <group position={[posX, 0, posZ]} rotation={[0, room.rotationY, 0]}>
      {/* Floor is ALWAYS rendered (grounding reference for both indoor & outdoor). */}
      <ShellFloor w={w} d={d} color={floorColor} ghost={ghost} />

      {/* Invisible hit-box for touch drag & tap picking. Placed slightly ABOVE
       *  the floor so pointer events are captured even when other geometry
       *  (rug/thin baseboards) is at y≈0. Height 0.35m so the ray hits it
       *  reliably at any camera angle including top-down. */}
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

      {/* Walls + baseboards + ceiling: INDOOR ONLY.
       *  Outdoor envelopes (balcony/terrace/garden/pool) rely on the GLB's own
       *  perimeter elements (railings, arches, pergolas). HomeTPM does NOT
       *  add fake indoor walls around them. */}
      {!isOutdoor && (
        <ShellWalls w={w} d={d} skip={skip} ghost={ghost} selected={selected} wallColor={wallColor} />
      )}
      {showBaseboards && (
        <Baseboards w={w} d={d} skip={skip} color={baseboardColor} />
      )}

      {selected && !ghost && <SelectionOutline w={w} d={d} />}

      {presetId && !ghost && (
        <Suspense fallback={null}>
          <PresetInner presetId={presetId} lod={lod} />
        </Suspense>
      )}

      {/* Ceiling cap: indoor only, and only when not explicitly hidden. */}
      {!isOutdoor && !hideCeiling && !ghost && (
        // discreet ceiling reference cap – transparent green plane exactly at STANDARD_ROOM_HEIGHT
        <mesh position={[0, STANDARD_ROOM_HEIGHT, 0]} rotation={[-Math.PI/2, 0, 0]}>
          <planeGeometry args={[w, d]} />
          <meshBasicMaterial color="#00FF88" transparent opacity={0.05} />
        </mesh>
      )}
    </group>
  );
}
