/**
 * Digital Twin V2 — Home Overview + Room View demo (iter 40)
 *
 * Route: /dev/twin-3d-home
 * Isolato: nessun impatto sul Twin 2.5D, home, onboarding, auth, backend.
 *
 * Flow:
 *   1. Preload di tutti gli asset usati dalla HomeConfiguration.
 *   2. Canvas UNICO con HomeRenderer.
 *   3. selectedRoomId = null → Home Overview (tutta la casa, camera isometrica alta).
 *   4. Tap su una stanza → selectedRoomId = roomId → camera anima verso la stanza.
 *   5. Back button (o tap oggetto in stanza → mostra debug overlay {instanceId, assetId, roomId}).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Pressable, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas } from '@react-three/fiber/native';
import { HomeRenderer } from '@/src/twin3d/renderer/HomeRenderer';
import { DEMO_HOME } from '@/src/twin3d/demoHome';
import { preloadAssets } from '@/src/twin3d/asset-preloader';
import type { PickedInstance } from '@/src/twin3d/types';

export default function Twin3DHome() {
  const router = useRouter();
  const params = useLocalSearchParams<{ room?: string }>();
  const [uris, setUris] = useState<Record<string, string> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(
    (params.room as string) && DEMO_HOME.rooms.some((r) => r.roomId === params.room) ? (params.room as string) : null
  );
  const [picked, setPicked] = useState<PickedInstance | null>(null);
  const [metrics, setMetrics] = useState<{ fps: number; drawCalls: number; triangles: number; meshes: number }>({ fps: 0, drawCalls: 0, triangles: 0, meshes: 0 });
  const [t0] = useState<number>(() => performance.now());
  const [loadedAt, setLoadedAt] = useState<number | null>(null);

  const assetIds = useMemo(() => Array.from(new Set(DEMO_HOME.instances.map((i) => i.assetId))), []);
  const selectedRoom = useMemo(() => DEMO_HOME.rooms.find((r) => r.roomId === selectedRoomId), [selectedRoomId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const map = await preloadAssets(assetIds);
        if (!cancelled) {
          setUris(map);
          setLoadedAt(performance.now() - t0);
        }
      } catch (e: any) {
        if (!cancelled) setErr(String(e?.message || e));
      }
    })();
    return () => { cancelled = true; };
  }, [assetIds, t0]);

  if (err) {
    return (
      <SafeAreaView style={styles.root}>
        <Stack.Screen options={{ title: 'Twin V2 · Home Demo' }} />
        <View style={styles.center}>
          <Ionicons name="warning" size={40} color="#B23A48" />
          <Text style={styles.errorTitle}>Errore caricamento asset</Text>
          <Text style={styles.errorText}>{err}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!uris) {
    return (
      <SafeAreaView style={styles.root}>
        <Stack.Screen options={{ title: 'Twin V2 · Home Demo' }} />
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#248A59" />
          <Text style={styles.loadingText}>Preload {assetIds.length} asset…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Twin V2 · Home Demo', headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.canvasWrap}>
          <Canvas
            shadows
            camera={{ position: [12, 16, 14], fov: 55, near: 0.1, far: 200 }}
            gl={{ antialias: true, alpha: false }}
            onCreated={(state: any) => state.gl.setClearColor('#F0EDE3')}
          >
            <Suspense fallback={null}>
              <HomeRenderer
                config={DEMO_HOME}
                uris={uris}
                selectedRoomId={selectedRoomId}
                onSelectRoom={(id) => { setSelectedRoomId(id); setPicked(null); }}
                onSelectInstance={(p) => setPicked(p)}
                onMetrics={setMetrics}
              />
            </Suspense>
          </Canvas>

          {/* Top bar */}
          <View style={styles.topBar} pointerEvents="box-none">
            <Pressable
              style={styles.iconBtn}
              onPress={() => {
                if (selectedRoomId) { setSelectedRoomId(null); setPicked(null); }
                else router.back();
              }}
            >
              <Ionicons name="chevron-back" size={22} color="#FFF" />
            </Pressable>
            <View style={styles.titleBox} pointerEvents="none">
              <Text style={styles.title}>
                {selectedRoom ? selectedRoom.label : DEMO_HOME.label}
              </Text>
              <Text style={styles.subtitle}>
                {selectedRoom ? `Room View · ${selectedRoom.width}×${selectedRoom.length}m` : `Home Overview · ${DEMO_HOME.rooms.length} stanze`}
              </Text>
            </View>
            <View style={styles.iconBtnPlaceholder} />
          </View>

          {/* Overview hint or room list scroller */}
          {!selectedRoomId ? (
            <View style={styles.overviewHint} pointerEvents="box-none">
              <Text style={styles.hint}>Tocca una stanza per entrare</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.roomPillsRow}>
                {DEMO_HOME.rooms.map((r) => (
                  <Pressable key={r.roomId} onPress={() => setSelectedRoomId(r.roomId)} style={[styles.roomPill, { borderColor: r.color }]}>
                    <View style={[styles.roomPillDot, { backgroundColor: r.color }]} />
                    <Text style={styles.roomPillText}>{r.label}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : (
            <View style={styles.roomHint} pointerEvents="box-none">
              <Text style={styles.hint}>Tocca un oggetto per identificarlo · orbit/pinch/pan</Text>
            </View>
          )}

          {/* Metrics HUD */}
          <View style={styles.metrics} pointerEvents="none">
            <Text style={styles.metricsText}>
              {metrics.fps} FPS · {metrics.drawCalls} draws · {metrics.meshes} meshes · {metrics.triangles.toLocaleString()} tris
            </Text>
            <Text style={styles.metricsSub}>load {loadedAt ? `${Math.round(loadedAt)}ms` : '…'} · {assetIds.length} GLB unici</Text>
          </View>

          {/* Picked instance debug card */}
          {picked && (
            <View style={styles.pickCard} pointerEvents="box-none">
              <View style={styles.pickHeader}>
                <Ionicons name="cube-outline" size={18} color="#248A59" />
                <Text style={styles.pickTitle}>Oggetto identificato</Text>
                <Pressable onPress={() => setPicked(null)} hitSlop={10}>
                  <Ionicons name="close" size={20} color="#4A5450" />
                </Pressable>
              </View>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>assetId: </Text>{picked.assetId}</Text>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>instanceId: </Text>{picked.instanceId}</Text>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>roomId: </Text>{picked.roomId}</Text>
              {picked.worldX !== undefined && (
                <Text style={styles.pickRow}><Text style={styles.pickLabel}>world: </Text>({picked.worldX.toFixed(2)}m, {picked.worldZ?.toFixed(2)}m)</Text>
              )}
            </View>
          )}
        </View>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F0EDE3' },
  canvasWrap: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  loadingText: { color: '#4A5450', fontSize: 14 },
  errorTitle: { color: '#B23A48', fontSize: 16, fontWeight: '700' },
  errorText: { color: '#4A5450', fontSize: 12, textAlign: 'center' },
  topBar: {
    position: 'absolute', top: 12, left: 12, right: 12,
    flexDirection: 'row', alignItems: 'center', gap: 12,
  },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: '#248A59', alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.2, shadowRadius: 8,
  },
  iconBtnPlaceholder: { width: 40, height: 40 },
  titleBox: { flex: 1 },
  title: { color: '#0F1614', fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  subtitle: { color: '#4A5450', fontSize: 11, marginTop: 2 },
  overviewHint: { position: 'absolute', bottom: 20, left: 0, right: 0 },
  roomHint: { position: 'absolute', bottom: 20, left: 0, right: 0, alignItems: 'center' },
  hint: { color: '#4A5450', fontSize: 12, textAlign: 'center', marginBottom: 10 },
  roomPillsRow: { paddingHorizontal: 16, gap: 8 },
  roomPill: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 8, paddingHorizontal: 14, borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.92)', borderWidth: 1.5,
  },
  roomPillDot: { width: 8, height: 8, borderRadius: 4 },
  roomPillText: { fontSize: 13, fontWeight: '600', color: '#0F1614' },
  metrics: { position: 'absolute', top: 60, right: 16, alignItems: 'flex-end' },
  metricsText: { color: '#0F1614', fontSize: 11, fontWeight: '600', backgroundColor: 'rgba(255,255,255,0.85)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  metricsSub: { color: '#4A5450', fontSize: 10, marginTop: 2, backgroundColor: 'rgba(255,255,255,0.85)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  pickCard: {
    position: 'absolute', bottom: 80, left: 16, right: 16,
    backgroundColor: '#FFF', borderRadius: 12, padding: 14,
    borderWidth: 1, borderColor: 'rgba(36,138,89,0.25)',
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.15, shadowRadius: 16,
  },
  pickHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  pickTitle: { flex: 1, color: '#0F1614', fontSize: 14, fontWeight: '700' },
  pickRow: { color: '#4A5450', fontSize: 12, fontFamily: 'monospace', marginTop: 2 },
  pickLabel: { color: '#248A59', fontWeight: '700' },
});
