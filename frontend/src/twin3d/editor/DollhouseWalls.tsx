/**
 * Dollhouse Walls — Block C (Unified Wall Graph).
 *
 * WHAT:
 *   Given N rooms (RoomPlacement[]) on a single floor, this component
 *   builds a UNIFIED wall graph:
 *   1. Each room contributes 4 candidate walls (N/S/E/W).
 *   2. Shared walls (skipWalls) are deduped — one wall segment per boundary.
 *   3. Co-linear adjacent walls (same segment axis + same coordinate) are
 *      MERGED into a single geometry span. This turns "4 walls per room"
 *      into a continuous perimeter.
 *   4. Each merged span becomes ONE wall entry with adaptive material.
 *
 * WHY (Charter):
 *   Il codice precedente disegnava 4 muri box per room, con materials
 *   isolati per stanza — sembrava un CAD tool. Merging co-lineare +
 *   materiale condiviso trasformano la scena in una vera dollhouse.
 *
 *   Trasparenza adattiva: le pareti front-facing (verso camera) e vicine
 *   diventano progressivamente trasparenti (curva morbida, no ON/OFF).
 *   Update: 8 Hz throttle, lerp per frame → transizione naturale.
 */
/* eslint-disable react/no-unknown-property, @typescript-eslint/no-explicit-any */
import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber/native';
import type { RoomPlacement } from '../types';
import { STANDARD_ROOM_HEIGHT } from '../device-anchors';
import { skipWalls, roomAABB, type WallSide } from './layout-utils';

const WALL_THICKNESS = 0.06;
const DEFAULT_WALL_COLOR = '#F1EDE3';
const DEFAULT_BASEBOARD_COLOR = '#E8E1D1';
const BASEBOARD_H = 0.07;
const BASEBOARD_T = 0.03;

// Wall segment in world space, AXIS-ALIGNED.
// axis='X' → segment runs along X, positioned at fixed Z (a "N or S" wall)
// axis='Z' → segment runs along Z, positioned at fixed X (a "E or W" wall)
interface WallSegment {
  axis: 'X' | 'Z';
  /** Fixed coordinate on the opposite axis. */
  fixed: number;
  /** Start on the moving axis. */
  start: number;
  /** End on the moving axis (end > start guaranteed). */
  end: number;
  /**
   * "Outward" normal: for axis='X' → +1 (S/+Z-facing) or −1 (N/−Z-facing).
   * For axis='Z' → +1 (E/+X-facing) or −1 (W/−X-facing).
   * Used only for adaptive fade against camera direction.
   */
  outward: number;
  /** For debug: which rooms contributed. */
  contributors: string[];
}

/**
 * Build merged wall segments from rooms.
 * Algorithm:
 *  1. Collect all room-wall candidates (skip shared boundaries via skipWalls).
 *  2. Group by (axis, fixed, outward).
 *  3. Merge overlapping/adjacent ranges within each group.
 */
function buildWallSegments(rooms: RoomPlacement[]): WallSegment[] {
  if (rooms.length === 0) return [];
  const skip = skipWalls(rooms);

  interface Candidate {
    axis: 'X' | 'Z';
    fixed: number;
    start: number;
    end: number;
    outward: number;
    roomId: string;
  }

  const candidates: Candidate[] = [];
  for (const r of rooms) {
    const b = roomAABB(r);
    const skipSet = skip.get(r.roomId) ?? new Set<WallSide>();
    // N wall (−Z side): axis X, fixed at minZ, outward −Z (−1)
    if (!skipSet.has('N')) {
      candidates.push({ axis: 'X', fixed: b.minZ, start: b.minX, end: b.maxX, outward: -1, roomId: r.roomId });
    }
    // S wall (+Z side): axis X, fixed at maxZ, outward +Z (+1)
    if (!skipSet.has('S')) {
      candidates.push({ axis: 'X', fixed: b.maxZ, start: b.minX, end: b.maxX, outward: 1, roomId: r.roomId });
    }
    // W wall (−X side): axis Z, fixed at minX, outward −X (−1)
    if (!skipSet.has('W')) {
      candidates.push({ axis: 'Z', fixed: b.minX, start: b.minZ, end: b.maxZ, outward: -1, roomId: r.roomId });
    }
    // E wall (+X side): axis Z, fixed at maxX, outward +X (+1)
    if (!skipSet.has('E')) {
      candidates.push({ axis: 'Z', fixed: b.maxX, start: b.minZ, end: b.maxZ, outward: 1, roomId: r.roomId });
    }
  }

  // Group and merge by (axis, fixed, outward). Use small tolerance for
  // floating-point equality on grid-snapped coordinates.
  const EPS = 0.01;
  const groups = new Map<string, Candidate[]>();
  for (const c of candidates) {
    // Round fixed to 0.01m to bucket collinear walls
    const key = `${c.axis}|${(Math.round(c.fixed / EPS) * EPS).toFixed(3)}|${c.outward}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(c);
  }

  const segments: WallSegment[] = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.start - b.start);
    let cur: WallSegment | null = null;
    for (const c of list) {
      if (!cur) {
        cur = { axis: c.axis, fixed: c.fixed, start: c.start, end: c.end, outward: c.outward, contributors: [c.roomId] };
        continue;
      }
      // Merge if overlapping or touching (start ≤ cur.end + EPS)
      if (c.start <= cur.end + EPS) {
        cur.end = Math.max(cur.end, c.end);
        if (!cur.contributors.includes(c.roomId)) cur.contributors.push(c.roomId);
      } else {
        segments.push(cur);
        cur = { axis: c.axis, fixed: c.fixed, start: c.start, end: c.end, outward: c.outward, contributors: [c.roomId] };
      }
    }
    if (cur) segments.push(cur);
  }
  return segments;
}

interface Props {
  rooms: RoomPlacement[];
  wallColor?: string;
  baseboardColor?: string;
  showBaseboards?: boolean;
  /** Trasparenza adattiva pareti front-facing quando cameraDistance è vicina. */
  adaptiveTransparency?: boolean;
  /** Optional envMap PMREM texture per PBR walls. */
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
}

/**
 * DollhouseWalls — component. Renders merged wall segments as extruded boxes.
 * Materials are re-used across segments (one shared material per outward direction
 * for adaptive fade coherence).
 */
export function DollhouseWalls({
  rooms,
  wallColor = DEFAULT_WALL_COLOR,
  baseboardColor = DEFAULT_BASEBOARD_COLOR,
  showBaseboards = true,
  adaptiveTransparency = true,
  envMap = null,
  envMapIntensity = 0.18,
}: Props) {
  const segments = useMemo(() => buildWallSegments(rooms), [rooms]);

  // We use 4 shared materials (one per outward direction bucket) so adaptive
  // fade updates only 4 opacity values per tick regardless of segment count.
  // Bucket: 'X_pos' (S walls), 'X_neg' (N walls), 'Z_pos' (E walls), 'Z_neg' (W walls)
  const materials = useMemo(() => {
    const make = () => {
      const m = new THREE.MeshStandardMaterial({
        color: wallColor,
        roughness: 0.88,
        metalness: 0.0,
        transparent: true,
        opacity: 1.0,
      });
      if (envMap) {
        m.envMap = envMap;
        m.envMapIntensity = envMapIntensity;
      }
      return m;
    };
    return { X_pos: make(), X_neg: make(), Z_pos: make(), Z_neg: make() };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallColor, envMap, envMapIntensity]);

  React.useEffect(() => () => {
    materials.X_pos.dispose(); materials.X_neg.dispose();
    materials.Z_pos.dispose(); materials.Z_neg.dispose();
  }, [materials]);

  // Adaptive transparency: throttled camera-direction test → smooth lerp
  const targetsRef = useRef({ X_pos: 1, X_neg: 1, Z_pos: 1, Z_neg: 1 });
  const lastCheckRef = useRef(0);
  const roomCenter = useMemo(() => {
    if (rooms.length === 0) return new THREE.Vector3();
    let cx = 0, cz = 0;
    for (const r of rooms) { cx += r.x; cz += r.z; }
    return new THREE.Vector3(cx / rooms.length, 0, cz / rooms.length);
  }, [rooms]);

  useFrame(({ camera, clock }) => {
    if (!adaptiveTransparency) {
      materials.X_pos.opacity = 1; materials.X_neg.opacity = 1;
      materials.Z_pos.opacity = 1; materials.Z_neg.opacity = 1;
      return;
    }
    const now = clock.elapsedTime * 1000;
    if (now - lastCheckRef.current > 125) {
      lastCheckRef.current = now;
      const cp = camera.position;
      const dx = cp.x - roomCenter.x, dz = cp.z - roomCenter.z;
      // Camera direction from home center (unit vector on XZ)
      const dirLen = Math.max(0.001, Math.hypot(dx, dz));
      const nx = dx / dirLen, nz = dz / dirLen;

      // Home approximate radius for distance-based fade strength
      let radius = 6;
      if (rooms.length > 0) {
        let r2max = 0;
        for (const r of rooms) {
          const rd = Math.hypot(r.x - roomCenter.x, r.z - roomCenter.z) + Math.max(r.width, r.length) * 0.5;
          if (rd > r2max) r2max = rd;
        }
        radius = Math.max(4, r2max);
      }
      // Distance factor: 0 vicino, 1 lontano
      const distF = Math.min(1, Math.max(0, (dirLen - radius) / (radius * 1.3)));
      const fadeStrength = (1 - distF) * (1 - distF); // curva morbida

      // Front-face if camera dir aligns with outward normal
      // outward = +X (E walls) → frontness = max(0, +nx)
      // outward = -X (W walls) → frontness = max(0, -nx)
      // outward = +Z (S walls) → frontness = max(0, +nz)
      // outward = -Z (N walls) → frontness = max(0, -nz)
      const front = {
        Z_pos: Math.max(0, nx),
        Z_neg: Math.max(0, -nx),
        X_pos: Math.max(0, nz),
        X_neg: Math.max(0, -nz),
      };
      // Opacity target: opaco quando back o lontano, semi-trasparente quando front+vicino
      // Non azzeriamo del tutto per non perdere il grounding architettonico (opacity min ≈ 0.15)
      const minOpacity = 0.12;
      targetsRef.current.X_pos = Math.max(minOpacity, 1 - front.X_pos * fadeStrength * 0.90);
      targetsRef.current.X_neg = Math.max(minOpacity, 1 - front.X_neg * fadeStrength * 0.90);
      targetsRef.current.Z_pos = Math.max(minOpacity, 1 - front.Z_pos * fadeStrength * 0.90);
      targetsRef.current.Z_neg = Math.max(minOpacity, 1 - front.Z_neg * fadeStrength * 0.90);
    }
    const lerp = 0.12;
    (['X_pos', 'X_neg', 'Z_pos', 'Z_neg'] as const).forEach((k) => {
      materials[k].opacity += (targetsRef.current[k] - materials[k].opacity) * lerp;
    });
  });

  const h = STANDARD_ROOM_HEIGHT;
  const t = WALL_THICKNESS;

  return (
    <group>
      {segments.map((s, i) => {
        const len = s.end - s.start;
        const cx = s.axis === 'X' ? (s.start + s.end) / 2 : s.fixed;
        const cz = s.axis === 'X' ? s.fixed : (s.start + s.end) / 2;
        // Material key based on axis + outward
        const matKey: keyof typeof materials =
          s.axis === 'X'
            ? (s.outward > 0 ? 'X_pos' : 'X_neg')
            : (s.outward > 0 ? 'Z_pos' : 'Z_neg');
        const material = materials[matKey];
        const geomArgs: [number, number, number] = s.axis === 'X'
          ? [len + t, h, t]   // extend length + thickness to close corner overlaps
          : [t, h, len + t];
        return (
          <mesh
            key={i}
            position={[cx, h / 2, cz]}
            material={material}
            renderOrder={2}
          >
            <boxGeometry args={geomArgs} />
          </mesh>
        );
      })}
      {showBaseboards && segments.map((s, i) => {
        const len = s.end - s.start;
        const cx = s.axis === 'X' ? (s.start + s.end) / 2 : s.fixed;
        const cz = s.axis === 'X' ? s.fixed : (s.start + s.end) / 2;
        // Baseboard sits INSIDE the wall footprint by t/2 so it hugs the wall
        const inset = s.outward * (t / 2 - BASEBOARD_T / 2);
        const bx = s.axis === 'X' ? cx : cx - inset;
        const bz = s.axis === 'X' ? cz - inset : cz;
        return (
          <mesh key={`bb-${i}`} position={[bx, BASEBOARD_H / 2, bz]}>
            <boxGeometry args={s.axis === 'X' ? [len, BASEBOARD_H, BASEBOARD_T] : [BASEBOARD_T, BASEBOARD_H, len]} />
            <meshStandardMaterial color={baseboardColor} roughness={0.7} />
          </mesh>
        );
      })}
    </group>
  );
}
