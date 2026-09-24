/**
 * Dollhouse Root — Block C (Central Composer).
 *
 * WHAT:
 *   Central composer for the global visual dollhouse:
 *   • Premium ground plane + grid material (custom shader, fade-with-distance)
 *   • Merged wall graph (via DollhouseWalls)
 *   • Per-room floor slabs (indoor colored, outdoor different tone)
 *   • Outdoor rooms (balcony/terrace/garden/pool_area/garage) skip walls
 *
 * WHY:
 *   Prima ogni RoomPresetShell renderizzava separatamente 4 muri + floor +
 *   baseboards + ceiling. Con 9 rooms → 36 wall meshes, 9 floor meshes,
 *   36 baseboards, 9 ceiling caps, tutte con materiali indipendenti. Ora:
 *   • Wall meshes: N segmenti unificati (~10 per 9 stanze, invece di 36).
 *   • Materials: 4 condivisi (uno per outward direction).
 *   • Ground: 1 shader mesh.
 *   Risultato: -75% draw calls + coerenza visiva architetturale.
 */
/* eslint-disable react/no-unknown-property, @typescript-eslint/no-explicit-any */
import React, { useMemo, useEffect } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber/native';
import type { RoomPlacement } from '../types';
import { getPreset } from './room-preset-registry';
import { roomAABB } from './layout-utils';
import { DollhouseWalls } from './DollhouseWalls';
import { createPremiumGridMaterial } from '../premium-grid-material';

const FLOOR_COLOR_INDOOR = '#B58860';
const FLOOR_COLOR_OUTDOOR = '#C7B58F';
const WALL_COLOR = '#F1EDE3';
const BASEBOARD_COLOR = '#E8E1D1';
export const TWIN_BG_DARK = '#0A0B0D';
export const TWIN_BG_LIGHT = '#F5F0E6';

interface Props {
  rooms: RoomPlacement[];
  /** True per applicare fade adattivo sulle pareti frontali. Off in edit. */
  adaptiveTransparency?: boolean;
  /** Overlay ceiling cap opaco (green thin) per riferimento — default off. */
  showCeilingCap?: boolean;
  /** Optional PMREM env texture per PBR walls. */
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
  /** Theme override per background/grid. */
  dark?: boolean;
  /** Se false, non renderizza la grid (utile in test isolation). */
  showGrid?: boolean;
}

export function DollhouseRoot({
  rooms,
  adaptiveTransparency = true,
  showCeilingCap = false,
  envMap = null,
  envMapIntensity = 0.18,
  dark = true,
  showGrid = true,
}: Props) {
  const { scene } = useThree();

  // Background & fog set once per theme change (no per-frame allocation)
  useEffect(() => {
    scene.background = new THREE.Color(dark ? TWIN_BG_DARK : TWIN_BG_LIGHT);
    scene.fog = null;
  }, [scene, dark]);

  // Split rooms into indoor / outdoor (outdoor skips walls)
  const { indoorRooms, outdoorRooms } = useMemo(() => {
    const indoor: RoomPlacement[] = [];
    const outdoor: RoomPlacement[] = [];
    for (const r of rooms) {
      const p = (r as any).presetId ? getPreset((r as any).presetId) : undefined;
      const isOutdoor =
        p?.environmentType === 'outdoor' ||
        r.type === 'balcony' || r.type === 'terrace' || r.type === 'garden' ||
        r.type === 'patio' || r.type === 'pool_area' || r.type === 'driveway' ||
        r.type === 'bbq_area';
      if (isOutdoor) outdoor.push(r); else indoor.push(r);
    }
    return { indoorRooms: indoor, outdoorRooms: outdoor };
  }, [rooms]);

  // Premium grid material (shader): destroyed on theme change / unmount
  const gridMaterial = useMemo(() => createPremiumGridMaterial({
    dark,
    fadeRadius: 24,
    minorStep: 0.5,
    majorStep: 5.0,
  }), [dark]);
  useEffect(() => () => { gridMaterial.dispose(); }, [gridMaterial]);

  // Ground plane color = background (blends seamlessly with fade)
  const groundColor = dark ? TWIN_BG_DARK : TWIN_BG_LIGHT;

  return (
    <group>
      {/* Ground plane: matches bg, y=-0.02 to sit below grid + floor slabs */}
      <mesh position={[0, -0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[80, 80]} />
        <meshBasicMaterial color={groundColor} />
      </mesh>

      {/* Premium grid: shader material, fade-with-distance */}
      {showGrid && (
        <mesh position={[0, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]} material={gridMaterial}>
          <planeGeometry args={[80, 80]} />
        </mesh>
      )}

      {/* Floor slabs (all rooms) */}
      {rooms.map((r) => {
        const b = roomAABB(r);
        const w = b.maxX - b.minX;
        const d = b.maxZ - b.minZ;
        const p = (r as any).presetId ? getPreset((r as any).presetId) : undefined;
        const isOutdoor =
          p?.environmentType === 'outdoor' ||
          r.type === 'balcony' || r.type === 'terrace' || r.type === 'garden' ||
          r.type === 'patio' || r.type === 'pool_area' || r.type === 'driveway' ||
          r.type === 'bbq_area';
        const cx = (b.minX + b.maxX) / 2;
        const cz = (b.minZ + b.maxZ) / 2;
        return (
          <mesh
            key={`floor-${r.roomId}`}
            position={[cx, 0.005, cz]}
            rotation={[-Math.PI / 2, 0, 0]}
            receiveShadow
          >
            <planeGeometry args={[w, d]} />
            <meshStandardMaterial
              color={isOutdoor ? FLOOR_COLOR_OUTDOOR : FLOOR_COLOR_INDOOR}
              roughness={0.78}
            />
          </mesh>
        );
      })}

      {/* Unified wall graph — ONLY indoor rooms contribute walls */}
      {indoorRooms.length > 0 && (
        <DollhouseWalls
          rooms={indoorRooms}
          wallColor={WALL_COLOR}
          baseboardColor={BASEBOARD_COLOR}
          showBaseboards
          adaptiveTransparency={adaptiveTransparency}
          envMap={envMap}
          envMapIntensity={envMapIntensity}
        />
      )}

      {/* Optional ceiling cap (subtle, for edit mode alignment) */}
      {showCeilingCap && indoorRooms.map((r) => {
        const b = roomAABB(r);
        const w = b.maxX - b.minX, d = b.maxZ - b.minZ;
        return (
          <mesh
            key={`cap-${r.roomId}`}
            position={[(b.minX + b.maxX) / 2, 2.70, (b.minZ + b.maxZ) / 2]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry args={[w, d]} />
            <meshBasicMaterial color="#00FF88" transparent opacity={0.04} />
          </mesh>
        );
      })}
    </group>
  );
}
