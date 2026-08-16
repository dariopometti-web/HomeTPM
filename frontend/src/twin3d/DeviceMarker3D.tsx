/**
 * DeviceMarker3D — floating 3D marker per Room View (iter 48)
 *
 * Approccio LEGGERO: nessun troika-three-text async, solo meshes + Billboard.
 *   • Pill scuro con circolo colorato (device-type)
 *   • Badge urgenza (dot rosso/arancio se manutenzione overdue/warning)
 *   • Leader line verticale verso il device
 *   • Tap target ampio invisibile per touch friendly
 *
 * Il LABEL testuale è omesso dal 3D (evita font loading async) — appare
 * nella card premium al tap. Il colore del pill + posizione + Y differente
 * per device type sono sufficienti a distinguere i marker visivamente.
 */
/* eslint-disable react/no-unknown-property */
import React, { useMemo } from 'react';
import { Billboard } from '@react-three/drei/native';
import * as THREE from 'three';
import type { DeviceType } from './device-anchors';
import type { UserDevice } from './user-devices';

interface Props {
  anchor: { lx: number; ly: number; lz: number; label: string; confidence: 'high' | 'medium' | 'low' };
  device: UserDevice;
  onPress: (device: UserDevice) => void;
  showLeader?: boolean;
  scale?: number;
}

// Device type → color premium palette (matches HomeTPM ui likely)
const DEVICE_COLOR: Record<DeviceType, string> = {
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
};

function getUrgencyColor(device: UserDevice): string | null {
  const list = device.upcomingMaintenances ?? [];
  if (list.some((m) => m.status === 'overdue')) return '#E74C3C';
  if (list.some((m) => m.status === 'warning')) return '#F39C12';
  return null;
}

export function DeviceMarker3D({ anchor, device, onPress, showLeader = true, scale = 1 }: Props) {
  const color = DEVICE_COLOR[device.deviceType] ?? '#248A59';
  const urgencyColor = getUrgencyColor(device);
  const markerY = anchor.ly + 0.15 * scale;

  const leaderGeom = useMemo(() => {
    if (!showLeader) return null;
    return new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -0.10, 0),
      new THREE.Vector3(0, -0.32, 0),
    ]);
  }, [showLeader]);

  return (
    <group position={[anchor.lx, markerY, anchor.lz]}>
      {/* Leader line vertical */}
      {leaderGeom && (
        <lineSegments geometry={leaderGeom}>
          <lineBasicMaterial color="#0F1614" transparent opacity={0.5} />
        </lineSegments>
      )}

      {/* Billboard: always faces camera */}
      <Billboard follow lockX={false} lockY={false} lockZ={false}>
        {/* Tap target (invisible expanded) */}
        <mesh onClick={(e: any) => { e.stopPropagation(); onPress(device); }} renderOrder={100}>
          <planeGeometry args={[0.35 * scale, 0.35 * scale]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} depthTest={false} />
        </mesh>

        {/* Outer ring (white) */}
        <mesh position={[0, 0, 0.001]} renderOrder={101}>
          <circleGeometry args={[0.14 * scale, 32]} />
          <meshBasicMaterial color="#FFFFFF" transparent opacity={0.95} depthWrite={false} depthTest={false} />
        </mesh>

        {/* Colored inner circle */}
        <mesh position={[0, 0, 0.002]} renderOrder={102}>
          <circleGeometry args={[0.11 * scale, 32]} />
          <meshBasicMaterial color={color} depthWrite={false} depthTest={false} />
        </mesh>

        {/* Center dot for contrast */}
        <mesh position={[0, 0, 0.003]} renderOrder={103}>
          <circleGeometry args={[0.035 * scale, 24]} />
          <meshBasicMaterial color="#FFFFFF" depthWrite={false} depthTest={false} />
        </mesh>

        {/* Urgency badge (top-right corner) */}
        {urgencyColor && (
          <>
            <mesh position={[0.10 * scale, 0.10 * scale, 0.004]} renderOrder={104}>
              <circleGeometry args={[0.055 * scale, 20]} />
              <meshBasicMaterial color="#FFFFFF" depthWrite={false} depthTest={false} />
            </mesh>
            <mesh position={[0.10 * scale, 0.10 * scale, 0.005]} renderOrder={105}>
              <circleGeometry args={[0.042 * scale, 20]} />
              <meshBasicMaterial color={urgencyColor} depthWrite={false} depthTest={false} />
            </mesh>
          </>
        )}
      </Billboard>
    </group>
  );
}
