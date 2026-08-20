/**
 * HomeEnvironment — Premium neutral base for the Overview (S5 refactor).
 *
 * Design brief:
 *   • No grass, no gravel, no green dominance — the twin lives on a warm
 *     neutral pad (ivory / sand / warm greige) that adapts to the floor's
 *     bounding box.
 *   • A very-low-contrast grid sublty implies scale + depth WITHOUT looking
 *     like a technical tool. In Edit Mode the grid becomes slightly more
 *     visible so the 0.5 m snap step is legible.
 *   • Soft radial vignette toward the edges → premium fade-out.
 *   • Ambient contact shadow under each room (rendered by shell already).
 *
 * Implementation is 4 planes stacked at Y ≈ 0:
 *   1. Base pad — flat MeshStandardMaterial (neutral warm color).
 *   2. Grid overlay — subtle grid via a semi-transparent gridHelper.
 *   3. Vignette ring — ring geometry with radial gradient (darker → transparent
 *      going outward) creates the soft edge fade.
 *
 * Adaptivity: size scales with the home footprint using a soft curve so tiny
 * homes get a compact pad and large ones get a generous room without ever
 * clipping the walls.
 */
/* eslint-disable react/no-unknown-property */
import React, { useMemo } from 'react';
import * as THREE from 'three';

interface Props {
  /** World-space AABB of the current floor: used to size the environment. */
  bbox: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Toggle for Overview only. */
  enabled: boolean;
  /** When true, the grid is drawn with slightly higher contrast (0.5m snap hint). */
  editMode?: boolean;
}

// Warm neutral palette (matches the app's premium tone)
const PAD_COLOR = '#F1E9D8';         // ivory / warm sand
const GRID_MAJOR = '#C4B394';        // greige — very low contrast on the pad
const GRID_MINOR = '#DACDB0';        // even softer
const VIGNETTE_COLOR = '#8B7A5C';    // muted brown

export function HomeEnvironment({ bbox, enabled, editMode = false }: Props) {
  const cx = useMemo(() => (bbox.minX + bbox.maxX) / 2, [bbox]);
  const cz = useMemo(() => (bbox.minZ + bbox.maxZ) / 2, [bbox]);
  const homeW = useMemo(() => Math.max(bbox.maxX - bbox.minX, 4), [bbox]);
  const homeL = useMemo(() => Math.max(bbox.maxZ - bbox.minZ, 4), [bbox]);
  const homeSpan = useMemo(() => Math.max(homeW, homeL), [homeW, homeL]);

  // Pad radius: soft curve, min 8m, cap 60m so massive homes stay tight.
  const padRadius = useMemo(() => {
    const scaled = homeSpan * 1.6 + 4.5;
    return Math.max(8, Math.min(60, scaled));
  }, [homeSpan]);
  const padSize = padRadius * 2;

  // Grid: a bit bigger than the pad so lines fade smoothly under the vignette.
  const gridSize = useMemo(() => Math.ceil(padSize / 2) * 2, [padSize]);
  // Divisions: 0.5m in Edit Mode (matches snap), 1m in Overview for calm look.
  const gridDivisions = useMemo(() => (editMode ? gridSize * 2 : gridSize), [gridSize, editMode]);

  // Grid opacity — very subtle in Overview, slightly more visible in Edit.
  const gridOpacityMajor = editMode ? 0.22 : 0.12;
  const gridOpacityMinor = editMode ? 0.10 : 0.05;

  if (!enabled) return null;

  return (
    <group position={[cx, 0, cz]}>
      {/* 1) Base pad — neutral warm plane, receives shadows from directional light */}
      <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.005, 0]}>
        <circleGeometry args={[padRadius, 96]} />
        <meshStandardMaterial
          color={PAD_COLOR}
          roughness={0.92}
          metalness={0}
        />
      </mesh>

      {/* 2) Subtle grid — semi-transparent, on top of the pad */}
      <gridHelper
        args={[gridSize, gridDivisions, GRID_MAJOR, GRID_MINOR]}
        position={[0, 0.001, 0]}
      >
        {/* gridHelper uses LineBasicMaterial internally — override opacity */}
        <lineBasicMaterial
          attach="material"
          transparent
          opacity={gridOpacityMajor}
          color={GRID_MAJOR}
          depthWrite={false}
        />
      </gridHelper>
      {/* Secondary minor-grid layer for depth (only when not in edit mode) */}
      {!editMode && (
        <gridHelper
          args={[gridSize, gridDivisions * 2, GRID_MINOR, GRID_MINOR]}
          position={[0, 0.0005, 0]}
        >
          <lineBasicMaterial
            attach="material"
            transparent
            opacity={gridOpacityMinor}
            color={GRID_MINOR}
            depthWrite={false}
          />
        </gridHelper>
      )}

      {/* 3) Vignette ring — darker inner edge fades to transparent outer edge.
       *  Uses THREE.DoubleSide + additive-like blending so it blends over the
       *  pad without a hard border. Two rings for a smoother falloff. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0015, 0]}>
        <ringGeometry args={[padRadius * 0.75, padRadius * 0.97, 96]} />
        <meshBasicMaterial
          color={VIGNETTE_COLOR}
          transparent
          opacity={0.06}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0018, 0]}>
        <ringGeometry args={[padRadius * 0.88, padRadius * 0.995, 96]} />
        <meshBasicMaterial
          color={VIGNETTE_COLOR}
          transparent
          opacity={0.10}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Fill light — very soft, warm, so the pad reads as a lit surface */}
      <pointLight
        position={[padRadius * 0.3, 6, padRadius * 0.3]}
        intensity={0.22}
        color="#FFEECC"
        distance={padRadius * 1.6}
      />
    </group>
  );
}
