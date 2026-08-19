/**
 * Batch 3 QA — single preset inside real RoomPresetShell.
 * Route: /dev/twin-3d-batch3-qa?p=studio_01
 */
/* eslint-disable react/no-unknown-property, @typescript-eslint/no-explicit-any */
import React, { Suspense, useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Canvas, useThree } from '@react-three/fiber/native';
import { OrbitControls } from '@react-three/drei/native';
import * as THREE from 'three';
import { applyRendererQuality } from '@/src/twin3d/renderer-quality';
import { RoomPresetShell } from '@/src/twin3d/editor/RoomPresetShell';
import { getPreset } from '@/src/twin3d/editor/room-preset-registry';
import type { RoomPlacement } from '@/src/twin3d/types';

const BATCH3 = ['studio_01', 'studio_02', 'dining_02', 'dining_03', 'living_03', 'bathroom_01', 'bathroom_02', 'dining_04', 'storage_01', 'foyer_01', 'balcony_01', 'terrace_01', 'garden_01', 'garden_02_pool', 'garage_01', 'bathroom_03', 'laundry_01', 'living_04', 'living_05'];

function CameraFit({ w, l }: { w: number; l: number }) {
  const { camera } = useThree();
  React.useEffect(() => {
    const maxDim = Math.max(w, l, 4);
    camera.position.set(maxDim * 1.1, maxDim * 1.5, maxDim * 1.6);
    if ((camera as any).lookAt) (camera as any).lookAt(0, 0.5, 0);
  }, [w, l, camera]);
  return null;
}

export default function Batch3QA() {
  const { p } = useLocalSearchParams<{ p?: string }>();
  const router = useRouter();
  const presetId = p ?? 'studio_01';
  const preset = getPreset(presetId);

  const placement: RoomPlacement = useMemo(() => ({
    roomId: 'qa_' + presetId,
    label: preset?.label ?? presetId,
    type: (preset?.roomType ?? 'office') as any,
    x: 0, z: 0, rotationY: 0,
    width: preset?.shellWidth ?? 4,
    length: preset?.shellLength ?? 4,
    height: 2.70,
  } as any), [preset, presetId]);

  return (
    <SafeAreaView style={styles.root} edges={['top','bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.canvasWrap}>
        <Canvas
          shadows
          gl={{ antialias: true, alpha: false }}
          onCreated={(s: any) => {
            try {
              const w: any = (globalThis as any).window;
              const target = Math.min(2, (w && w.devicePixelRatio) || 2);
              s.gl.setPixelRatio(target);
            } catch { /* ignore */ }
            applyRendererQuality(s.gl, s.scene);
            (s.scene as any).background = new THREE.Color('#DCD3BF');
          }}
        >
          <ambientLight intensity={0.45} color="#FFF6E5" />
          <hemisphereLight args={['#FFF2D9', '#8A7458', 0.85]} />
          <directionalLight position={[10, 18, 10]} intensity={1.25} castShadow />
          <directionalLight position={[-8, 12, -6]} intensity={0.35} color="#D4E0F0" />
          <CameraFit w={placement.width} l={placement.length} />
          <Suspense fallback={null}>
            <RoomPresetShell room={placement} presetId={presetId} lod="lod0" hideCeiling skipSides={new Set(['S'])} />
          </Suspense>
          <OrbitControls enablePan enableZoom enableRotate enableDamping minDistance={2} maxDistance={40} />
        </Canvas>

        <View style={styles.topBar}>
          <Pressable style={styles.iconBtn} onPress={() => router.back()}>
            <Text style={{ color: '#FFF', fontWeight: '700' }}>◀</Text>
          </Pressable>
          <View style={styles.titleBox}>
            <Text style={styles.title}>{preset?.label ?? presetId}</Text>
            <Text style={styles.subtitle}>
              {presetId} · shell {preset?.shellWidth}×{preset?.shellLength}m · h=2.70m
            </Text>
          </View>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsRow}
          style={styles.chipsWrap}>
          {BATCH3.map((id) => (
            <Pressable
              key={id}
              onPress={() => router.replace({ pathname: '/dev/twin-3d-batch3-qa', params: { p: id } })}
              style={[styles.chip, id === presetId && styles.chipActive]}
            >
              <Text style={[styles.chipText, id === presetId && { color: '#FFF' }]}>{id}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  canvasWrap: { flex: 1, position: 'relative' },
  topBar: { position: 'absolute', top: 12, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  titleBox: { backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 10, flex: 1 },
  title: { color: '#FFF', fontSize: 15, fontWeight: '700' },
  subtitle: { color: '#EEE', fontSize: 11, marginTop: 2 },
  chipsWrap: { position: 'absolute', bottom: 20, left: 0, right: 0, maxHeight: 44 },
  chipsRow: { paddingHorizontal: 12, gap: 8 },
  chip: { backgroundColor: '#FFFFFFEE', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, marginRight: 8 },
  chipActive: { backgroundColor: '#248A59' },
  chipText: { color: '#333', fontSize: 12, fontWeight: '600' },
});
