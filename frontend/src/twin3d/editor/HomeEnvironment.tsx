/**
 * HomeEnvironment — Twin V2 renderer environment (POST‑AUDIT rewrite).
 *
 * Cosa fa QUESTO file dopo il refactor:
 *   • NON disegna più il "disco beige" gigante, né vignetta, né gridHelper
 *     decorativo. La casa deve essere il focus visivo.
 *   • Imposta un background scenico coerente col tema HomeTPM
 *       – dark mode:  quasi nero      (#0A0B0D)
 *       – light mode: avorio/chiaro   (#F5F0E6)
 *   • Rimuove qualsiasi fog residua che nasconde le stanze più esterne.
 *   • Non aggiunge environment/IBL qui: la pipeline PBR (color space, IBL,
 *     tone mapping, esposizione) è responsabilità di renderer-quality.ts.
 *
 * L'API pubblica è mantenuta (bbox/enabled/editMode) per non toccare i
 * chiamanti a monte, ma bbox/editMode non sono più usate.
 */
/* eslint-disable react/no-unknown-property */
import React from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber/native';

interface Props {
  /** Kept for API compatibility. Not used by the new implementation. */
  bbox?: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** When false → il componente non tocca la scena (per test rendering). */
  enabled: boolean;
  /** Kept for API compatibility. Not used by the new implementation. */
  editMode?: boolean;
  /** Se true (default) → usa dark bg; se false → light bg. */
  dark?: boolean;
}

/** Background HomeTPM (immutabile, riutilizzabili tra render). */
export const TWIN_BG_DARK = '#0A0B0D';
export const TWIN_BG_LIGHT = '#F5F0E6';

export function HomeEnvironment({ enabled, dark = true }: Props) {
  const { scene } = useThree();
  React.useEffect(() => {
    if (!enabled) return;
    const color = new THREE.Color(dark ? TWIN_BG_DARK : TWIN_BG_LIGHT);
    scene.background = color;
    // NIENTE fog: ha già causato "desaturazione" nell'Overview. La leggibilità
    // di profondità è affidata alle ombre + prospettiva della camera.
    scene.fog = null;
    return () => {
      // Non ripristiniamo forzatamente: il prossimo mount imposterà il colore
      // corretto. Evita flicker in transizioni Overview↔Room.
    };
  }, [enabled, dark, scene]);
  // Nessuna geometria disegnata: la "environment" è puro state di scena.
  return null;
}
