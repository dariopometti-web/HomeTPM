/**
 * HomeEnvironment — Twin V2 (loading/grid/framing pass).
 *
 * - Background theme-aware: dark quasi-nero / light avorio HomeTPM.
 * - Grid 3D sottile 40×40 con step 0.5 m per orientamento e scala.
 * - Ground plane opaco che matcha il background per grounding.
 * - Nessun disco, vignette, environment decorativo.
 */
/* eslint-disable react/no-unknown-property */
import React from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber/native';

interface Props {
  bbox?: { minX: number; maxX: number; minZ: number; maxZ: number };
  enabled: boolean;
  editMode?: boolean;
  dark?: boolean;
  /** Se true → mostra grid 3D (default true). */
  showGrid?: boolean;
}

export const TWIN_BG_DARK = '#0A0B0D';
export const TWIN_BG_LIGHT = '#F5F0E6';
const GRID_CENTER_DARK = '#252A30';
const GRID_DIV_DARK = '#161A1F';
const GRID_CENTER_LIGHT = '#B8B0A0';
const GRID_DIV_LIGHT = '#DAD4C6';

export function HomeEnvironment({ enabled, dark = true, showGrid = true }: Props) {
  const { scene } = useThree();
  React.useEffect(() => {
    if (!enabled) return;
    const color = new THREE.Color(dark ? TWIN_BG_DARK : TWIN_BG_LIGHT);
    scene.background = color;
    scene.fog = null;
  }, [enabled, dark, scene]);

  if (!enabled) return null;
  const size = 40;
  const divs = 80; // step 0.5 m
  const centerColor = dark ? GRID_CENTER_DARK : GRID_CENTER_LIGHT;
  const divColor = dark ? GRID_DIV_DARK : GRID_DIV_LIGHT;
  const groundColor = dark ? TWIN_BG_DARK : TWIN_BG_LIGHT;
  return (
    <>
      {/* Ground plane opaco per grounding shadows/reflection (senza IBL,
       *  è un backdrop coerente col background). Posizionato a y=-0.01 per
       *  evitare z-fighting con la grid a y=0. */}
      <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[size * 2, size * 2]} />
        <meshBasicMaterial color={groundColor} />
      </mesh>
      {showGrid && (
        <gridHelper args={[size, divs, centerColor, divColor]} position={[0, 0.001, 0]} />
      )}
    </>
  );
}
