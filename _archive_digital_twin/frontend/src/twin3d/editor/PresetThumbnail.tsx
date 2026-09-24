/**
 * PresetThumbnail — visual preview for the preset browser (S4B).
 *
 * Approach: per-row live 3D thumbnail.
 *   • Each row mounts its own tiny <Canvas> only when it becomes visible
 *     (controlled via `active` prop from the parent list — the modal itself
 *     unmounts everything when closed, so the WebGL context count stays low).
 *   • LOD2 assets + pixelRatio=1 + no shadows keep the GPU cost minimal.
 *   • A placeholder icon is shown until the GLB finishes loading (Suspense).
 *   • On load failure the PresetErrorBoundary keeps the placeholder in place.
 *
 * Rationale over an offscreen-snapshot cache:
 *   The Expo-web Canvas doesn't reliably support preserveDrawingBuffer +
 *   toDataURL for arbitrary GLB scenes, so a truly persistent thumbnail
 *   cache requires a build-time asset pipeline (out of scope for S4B).
 *   Live per-row thumbnails give us real visual previews TODAY and can be
 *   swapped for a snapshot pipeline in S6 without touching the browser UI.
 */
/* eslint-disable react/no-unknown-property */
import React, { Suspense, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Canvas } from '@react-three/fiber/native';
import { getPreset } from './room-preset-registry';
import { RoomPresetShell } from './RoomPresetShell';
import { PresetErrorBoundary } from './PresetErrorBoundary';
import type { RoomPlacement } from '../types';

// Legacy compat: the worker approach didn't work reliably on Expo web; we
// export a no-op ThumbnailWorker so callers keep compiling.
export function ThumbnailWorker() { return null; }

interface Props {
  presetId: string;
  size?: number;
  fallbackIcon?: string;
  /** Whether to actually mount the 3D canvas. When false, only placeholder. */
  active?: boolean;
}

export function PresetThumbnail({ presetId, size = 56, fallbackIcon = 'cube-outline', active = true }: Props) {
  const preset = getPreset(presetId);
  const room = useMemo<RoomPlacement | null>(() => {
    if (!preset) return null;
    return {
      roomId: `thumb_${presetId}`,
      type: preset.roomType,
      x: 0, z: 0, rotationY: 0,
      width: preset.shellWidth,
      length: preset.shellLength,
      height: 2.70,
      floor: 0,
    };
  }, [preset, presetId]);

  const span = room ? Math.max(room.width, room.length, 3) : 4;
  const camDist = span * 1.05;

  if (!preset || !room) {
    return (
      <View style={[styles.wrap, { width: size, height: size }]}>
        <Ionicons name={'alert-circle-outline'} size={size * 0.42} color="#C33" />
      </View>
    );
  }

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Ionicons name={fallbackIcon as any} size={size * 0.4} color="#248A5988"
          style={{ position: 'absolute', top: size * 0.28, left: size * 0.28 }} />
      </View>
      {active && (
        <Canvas
          style={StyleSheet.absoluteFill}
          gl={{ antialias: false, alpha: true }}
          camera={{ fov: 30, position: [camDist, camDist * 1.15, camDist * 1.25] }}
          onCreated={(state: any) => {
            try { state.gl.setPixelRatio(1); } catch { /* ignore */ }
            state.scene.background = null;
            state.camera.lookAt(0, 0.4, 0);
          }}
        >
          <ambientLight intensity={0.9} color="#FFF6E5" />
          <hemisphereLight args={['#FFF2D9', '#8A7458', 0.95]} />
          <directionalLight position={[6, 10, 6]} intensity={1.15} color="#FFF3D8" />
          <Suspense fallback={null}>
            <PresetErrorBoundary roomId={`thumb_${presetId}`}>
              <RoomPresetShell room={room} presetId={presetId} lod="lod2" hideCeiling />
            </PresetErrorBoundary>
          </Suspense>
        </Canvas>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center', justifyContent: 'center', borderRadius: 8, overflow: 'hidden',
    backgroundColor: '#EFE9D8',
  },
});
