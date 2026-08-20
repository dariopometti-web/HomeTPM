/**
 * HomeEnvironment — soft outdoor context around the home (S4).
 *
 * A lightweight, deterministic 3D environment used by the Overview so the
 * house doesn't float in the void. Kept intentionally cheap:
 *   • Grass disc (large radius, no shadow receiver → 1 draw call)
 *   • Driveway strip (rectangular plane, subtle gravel tint)
 *   • Hemisphere + soft directional light (already provided by parent scene,
 *     we only add a fill light + grass ambient tint here)
 *
 * NOT rendered in Edit Mode (kept for the Overview) so drag/snap targets
 * stay uncluttered. Parent can opt-in via the `enabled` prop.
 */
/* eslint-disable react/no-unknown-property */
import React, { useMemo } from 'react';

interface Props {
  /** World-space AABB of the current floor: used to size the environment. */
  bbox: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Toggle for Overview only. */
  enabled: boolean;
}

export function HomeEnvironment({ bbox, enabled }: Props) {
  const cx = useMemo(() => (bbox.minX + bbox.maxX) / 2, [bbox]);
  const cz = useMemo(() => (bbox.minZ + bbox.maxZ) / 2, [bbox]);
  const homeW = useMemo(() => Math.max(bbox.maxX - bbox.minX, 4), [bbox]);
  const homeL = useMemo(() => Math.max(bbox.maxZ - bbox.minZ, 4), [bbox]);
  const homeSpan = useMemo(() => Math.max(homeW, homeL), [homeW, homeL]);
  // Environment radius: never smaller than 12m, never larger than 90m.
  // Scale = ~2.5x the largest home footprint so the yard always looks generous
  // without swamping the shot for small compositions.
  const radius = useMemo(() => {
    const scaled = homeSpan * 2.5 + 6;
    return Math.max(12, Math.min(90, scaled));
  }, [homeSpan]);
  const driveway = useMemo(
    () => ({
      length: Math.min(radius * 0.85, Math.max(homeL, 8)),
      width: 3.2,
      offsetZ: (bbox.maxZ - cz) + 3.5,
    }),
    [radius, homeL, bbox.maxZ, cz],
  );

  if (!enabled) return null;

  // Ring of "dirt/path" hugging the perimeter — sized proportionally to the home.
  const innerRing = homeSpan * 0.6 + 1.5;
  const outerRing = homeSpan * 0.75 + 2.2;

  return (
    <group position={[cx, -0.02, cz]}>
      {/* Grass disc — receives shadows */}
      <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
        <circleGeometry args={[radius, 64]} />
        <meshStandardMaterial color="#6D8A47" roughness={0.95} metalness={0} />
      </mesh>

      {/* Dirt ring around the perimeter */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
        <ringGeometry args={[innerRing, outerRing, 64]} />
        <meshStandardMaterial color="#7A6A4C" roughness={0.9} transparent opacity={0.55} />
      </mesh>

      {/* Driveway strip — gravel tint (south side) */}
      <mesh
        receiveShadow
        rotation={[-Math.PI / 2, 0, 0]}
        position={[bbox.minX - cx + driveway.width / 2 + 0.3, 0.01, driveway.offsetZ]}
      >
        <planeGeometry args={[driveway.width, driveway.length]} />
        <meshStandardMaterial color="#B8B2A0" roughness={0.85} />
      </mesh>

      {/* Fill light so the yard isn't flat under high sun */}
      <pointLight position={[radius * 0.4, 6, radius * 0.4]} intensity={0.3} color="#FFEECC" distance={radius * 1.6} />
    </group>
  );
}
