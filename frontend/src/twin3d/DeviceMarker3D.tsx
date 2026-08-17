/**
 * DeviceMarker3D — Premium 3D marker per Room View (iter 49)
 *
 * Composizione:
 *   • Pin anchor (piccolo dot colorato al punto dispositivo)
 *   • Leader line sottile verso il pill
 *   • Pill texturato con icona + label + urgency (premium canvas-baked)
 *   • Billboard + auto-scale in base a distanza camera
 *   • Tap target ampio (>=44pt mobile) invisibile
 *
 * Design principles:
 *   • Sottile e discreto — pill ~15cm world height
 *   • Sempre leggibile — auto-scale che clampa min/max
 *   • Depth handling: pill sempre visibile (POI style), pin rispetta depth
 */
/* eslint-disable react/no-unknown-property, @typescript-eslint/no-explicit-any */
import React, { useMemo, useRef } from 'react';
import { Billboard } from '@react-three/drei/native';
import { useFrame, useThree } from '@react-three/fiber/native';
import * as THREE from 'three';
import type { DeviceAnchor, DeviceType } from './device-anchors';
import type { UserDevice } from './user-devices';
import { getMarkerTexture } from './marker-texture';

interface Props {
  anchor: DeviceAnchor;
  device: UserDevice;
  onPress: (device: UserDevice) => void;
  /** Draw leader line from pin up to pill */
  showLeader?: boolean;
}

const PIN_COLOR: Record<DeviceType, string> = {
  fridge:         '#2E86DE',
  oven:           '#E17055',
  cooktop:        '#D14060',
  dishwasher:     '#00B894',
  sink:           '#0984E3',
  microwave:      '#6C5CE7',
  coffee_machine: '#8B6F47',
  hood:           '#7F8C8D',
  washer:         '#00CEC9',
  dryer:          '#FDCB6E',
  tv:             '#2D3436',
  ac:             '#74B9FF',
  sofa:           '#A29BFE',
  bed:            '#FF7675',
  wardrobe:       '#795548',
  dresser:        '#8D6E63',
  dining_table:   '#D4A574',
  chandelier:     '#F1C40F',
  radiator:       '#E67E22',
  shower:         '#3498DB',
  toilet:         '#95A5A6',
  boiler:         '#C0392B',
};

function urgencyOf(device: UserDevice): 'none' | 'warning' | 'overdue' {
  const list = device.upcomingMaintenances ?? [];
  if (list.some((m) => m.status === 'overdue')) return 'overdue';
  if (list.some((m) => m.status === 'warning')) return 'warning';
  return 'none';
}

// Marker base dimensions (world meters at reference distance = 4m)
const PILL_HEIGHT = 0.16;      // 16 cm world
const PILL_ASPECT = 4;         // 4:1 aspect
const PILL_WIDTH = PILL_HEIGHT * PILL_ASPECT;
const PIN_SIZE = 0.035;        // 3.5 cm world
const LEADER_LEN = 0.22;
const REFERENCE_DIST = 4.0;
const MIN_SCALE = 0.70;
const MAX_SCALE = 1.20;

export function DeviceMarker3D({ anchor, device, onPress, showLeader = true }: Props) {
  const color = PIN_COLOR[device.deviceType] ?? '#248A59';
  const urgency = urgencyOf(device);

  // Marker Y = anchor Y + leader length (marker fluttua sopra device)
  const anchorPos = useMemo<[number, number, number]>(
    () => [anchor.lx, anchor.ly, anchor.lz],
    [anchor.lx, anchor.ly, anchor.lz]
  );
  const pillPos = useMemo<[number, number, number]>(
    () => [anchor.lx, anchor.ly + LEADER_LEN, anchor.lz],
    [anchor.lx, anchor.ly, anchor.lz]
  );

  // Canvas-baked texture per pill (cached)
  const { texture, aspect } = useMemo(
    () => getMarkerTexture({ deviceType: device.deviceType, label: anchor.label, urgency }),
    [device.deviceType, anchor.label, urgency]
  );

  const pillW = PILL_HEIGHT * aspect;

  // Leader line geometry (from pin up to pill bottom)
  const leaderGeom = useMemo(() => {
    if (!showLeader) return null;
    return new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, LEADER_LEN - PILL_HEIGHT / 2 - 0.005, 0),
    ]);
  }, [showLeader]);

  // Auto-scale group ref (updated in useFrame based on camera distance)
  const groupRef = useRef<any>(null);
  const camWorld = useMemo(() => new THREE.Vector3(), []);
  const markerWorld = useMemo(() => new THREE.Vector3(), []);
  const { camera } = useThree();

  useFrame(() => {
    if (!groupRef.current) return;
    // Compute distance camera↔marker in world space
    camera.getWorldPosition(camWorld);
    groupRef.current.getWorldPosition(markerWorld);
    const dist = camWorld.distanceTo(markerWorld);
    // Compensate: scale grows with distance so screen size stays roughly constant
    // At REFERENCE_DIST scale = 1, at dist = 8m scale = 2, at dist = 2m scale = 0.5
    const raw = dist / REFERENCE_DIST;
    const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, raw));
    groupRef.current.scale.setScalar(scale);
  });

  return (
    <group ref={groupRef} position={anchorPos}>
      {/* ── Pin at device anchor ── */}
      <mesh>
        <sphereGeometry args={[PIN_SIZE, 12, 10]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <mesh>
        <sphereGeometry args={[PIN_SIZE * 1.4, 12, 10]} />
        <meshBasicMaterial color="#FFFFFF" transparent opacity={0.35} depthWrite={false} />
      </mesh>

      {/* ── Leader line vertical ── */}
      {leaderGeom && (
        <lineSegments geometry={leaderGeom}>
          <lineBasicMaterial color={color} transparent opacity={0.7} />
        </lineSegments>
      )}

      {/* ── Pill (billboard, texture-baked, always visible) ── */}
      <group position={[0, LEADER_LEN, 0]}>
        <Billboard follow lockX={false} lockY={false} lockZ={false}>
          {/* Big tap target (invisible) for mobile-friendly touch */}
          <mesh
            onClick={(e: any) => {
              e.stopPropagation();
              onPress(device);
            }}
            renderOrder={999}
          >
            <planeGeometry args={[pillW * 1.15, PILL_HEIGHT * 1.6]} />
            <meshBasicMaterial transparent opacity={0} depthTest={false} depthWrite={false} />
          </mesh>

          {/* Pill visual (texture) */}
          <mesh renderOrder={1000}>
            <planeGeometry args={[pillW, PILL_HEIGHT]} />
            <meshBasicMaterial
              map={texture}
              transparent
              depthTest={false}
              depthWrite={false}
            />
          </mesh>
        </Billboard>
      </group>
    </group>
  );
}
