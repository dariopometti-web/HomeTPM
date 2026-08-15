/**
 * Digital Twin V2 — Room Catalog Preview (DEV, iter 41)
 *
 * Route: /dev/twin-3d-catalog?type=<roomType>
 * Renderizza una singola stanza da template in ambiente vuoto per validare
 * composizione, orientation, dimensioni. Framing camera automatico dal bbox.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Pressable, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas } from '@react-three/fiber/native';
import { HomeRenderer } from '@/src/twin3d/renderer/HomeRenderer';
import { TEMPLATES, defaultDims, defaultFloor, defaultKind, defaultRoof } from '@/src/twin3d/templates';
import { preloadAssets } from '@/src/twin3d/asset-preloader';
import { validateHome } from '@/src/twin3d/placement-validator';
import type { PickedInstance, HomeConfiguration, RoomType } from '@/src/twin3d/types';

const ROOM_TYPES: { key: keyof typeof TEMPLATES; label: string; category: 'indoor' | 'semi' | 'outdoor' | 'special' }[] = [
  { key: 'kitchen', label: 'Cucina', category: 'indoor' },
  { key: 'living_room', label: 'Soggiorno', category: 'indoor' },
  { key: 'bedroom', label: 'Camera Matrimoniale', category: 'indoor' },
  { key: 'bedroom_single', label: 'Camera Singola', category: 'indoor' },
  { key: 'kids_room_boy', label: 'Cameretta Bambino', category: 'indoor' },
  { key: 'kids_room_girl', label: 'Cameretta Bambina', category: 'indoor' },
  { key: 'bathroom', label: 'Bagno', category: 'indoor' },
  { key: 'dining_room', label: 'Sala da Pranzo', category: 'indoor' },
  { key: 'office', label: 'Ufficio', category: 'indoor' },
  { key: 'study', label: 'Studio', category: 'indoor' },
  { key: 'laundry', label: 'Lavanderia', category: 'indoor' },
  { key: 'entry', label: 'Ingresso', category: 'indoor' },
  { key: 'storage', label: 'Ripostiglio', category: 'indoor' },
  { key: 'garage', label: 'Garage', category: 'indoor' },
  { key: 'basement', label: 'Taverna', category: 'special' },
  { key: 'cellar', label: 'Cantina', category: 'special' },
  { key: 'attic', label: 'Mansarda', category: 'special' },
  { key: 'loft', label: 'Solaio', category: 'special' },
  { key: 'balcony', label: 'Balcone', category: 'semi' },
  { key: 'terrace', label: 'Terrazza', category: 'semi' },
  { key: 'veranda', label: 'Veranda', category: 'semi' },
  { key: 'garden', label: 'Giardino', category: 'outdoor' },
  { key: 'patio', label: 'Patio', category: 'outdoor' },
  { key: 'pool_area', label: 'Piscina', category: 'outdoor' },
  { key: 'bbq_area', label: 'Area BBQ', category: 'outdoor' },
  { key: 'driveway', label: 'Vialetto', category: 'outdoor' },
];

export default function Twin3DCatalog() {
  const router = useRouter();
  const params = useLocalSearchParams<{ type?: string }>();
  const initialKey = ((params.type as keyof typeof TEMPLATES) && TEMPLATES[params.type as keyof typeof TEMPLATES]) ? (params.type as keyof typeof TEMPLATES) : 'kitchen';
  const [current, setCurrent] = useState<keyof typeof TEMPLATES>(initialKey);
  const [uris, setUris] = useState<Record<string, string> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedInstance | null>(null);
  const [metrics, setMetrics] = useState({ fps: 0, drawCalls: 0, triangles: 0, meshes: 0 });
  const [showValidator, setShowValidator] = useState(false);

  const config: HomeConfiguration = useMemo(() => {
    const dims = defaultDims(current as RoomType);
    const roomId = `${current}_solo`;
    const template = TEMPLATES[current];
    return {
      homeId: 'catalog',
      version: 1,
      rooms: [{
        roomId, type: current as RoomType, floorId: 'gf',
        x: 0, z: 0, rotationY: 0,
        width: dims.w, length: dims.l, height: dims.h,
        label: ROOM_TYPES.find((r) => r.key === current)?.label,
        kind: defaultKind(current as RoomType),
        roof: defaultRoof(current as RoomType),
        floorMaterial: defaultFloor(current as RoomType),
      }],
      instances: template(roomId, dims.w, dims.l),
    };
  }, [current]);

  const validation = useMemo(() => validateHome(config), [config]);
  const errCount = validation.filter((v) => v.severity === 'error').length;
  const warnCount = validation.filter((v) => v.severity === 'warning').length;

  useEffect(() => {
    let cancelled = false;
    setUris(null); setPicked(null);
    (async () => {
      try {
        const assetIds = Array.from(new Set(config.instances.map((i) => i.assetId)));
        const map = await preloadAssets(assetIds);
        if (!cancelled) setUris(map);
      } catch (e: any) {
        if (!cancelled) setErr(String(e?.message || e));
      }
    })();
    return () => { cancelled = true; };
  }, [config]);

  const currentDims = defaultDims(current as RoomType);

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.canvasWrap}>
          {!uris ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color="#248A59" />
              <Text style={styles.loadingText}>Loading room template…</Text>
            </View>
          ) : (
            <Canvas
              key={current}
              shadows
              camera={{ position: [8, 6, 10], fov: 55, near: 0.1, far: 200 }}
              gl={{ antialias: true, alpha: false }}
              onCreated={(state: any) => state.gl.setClearColor('#F0EDE3')}
            >
              <Suspense fallback={null}>
                <HomeRenderer
                  config={config}
                  uris={uris}
                  selectedRoomId={config.rooms[0].roomId}
                  onSelectRoom={() => { /* noop */ }}
                  onSelectInstance={(p) => setPicked(p)}
                  onMetrics={setMetrics}
                />
              </Suspense>
            </Canvas>
          )}

          {/* Top bar */}
          <View style={styles.topBar}>
            <Pressable style={styles.iconBtn} onPress={() => router.back()}>
              <Ionicons name="chevron-back" size={22} color="#FFF" />
            </Pressable>
            <View style={styles.titleBox}>
              <Text style={styles.title}>{ROOM_TYPES.find((r) => r.key === current)?.label}</Text>
              <Text style={styles.subtitle}>{currentDims.w}×{currentDims.l}m · {defaultKind(current as RoomType)} · {defaultRoof(current as RoomType)}</Text>
            </View>
            <Pressable
              style={[styles.badge, errCount ? styles.badgeErr : warnCount ? styles.badgeWarn : styles.badgeOk]}
              onPress={() => setShowValidator((s) => !s)}
            >
              <Ionicons name={errCount ? 'alert-circle' : warnCount ? 'warning' : 'checkmark-circle'} size={14} color="#FFF" />
              <Text style={styles.badgeText}>{errCount + warnCount}</Text>
            </Pressable>
          </View>

          {/* Metrics */}
          <View style={styles.metrics} pointerEvents="none">
            <Text style={styles.metricsText}>
              {metrics.fps} FPS · {metrics.meshes} m · {metrics.triangles.toLocaleString()} t
            </Text>
          </View>

          {/* Room selector scroller */}
          <View style={styles.selectorWrap}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.selectorRow}>
              {ROOM_TYPES.map((r) => (
                <Pressable
                  key={r.key}
                  onPress={() => setCurrent(r.key)}
                  style={[styles.selectorPill, current === r.key && styles.selectorPillActive]}
                >
                  <Text style={[styles.selectorPillText, current === r.key && styles.selectorPillTextActive]}>{r.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          {/* Validator overlay */}
          {showValidator && (
            <View style={styles.validatorPanel}>
              <View style={styles.validatorHeader}>
                <Ionicons name="shield-checkmark" size={16} color="#248A59" />
                <Text style={styles.validatorTitle}>Validator ({errCount} err, {warnCount} warn)</Text>
                <Pressable onPress={() => setShowValidator(false)} hitSlop={10}>
                  <Ionicons name="close" size={18} color="#4A5450" />
                </Pressable>
              </View>
              <ScrollView style={{ maxHeight: 220 }}>
                {validation.length === 0 && <Text style={styles.validatorOk}>Nessun problema rilevato</Text>}
                {validation.slice(0, 30).map((v, i) => (
                  <View key={i} style={styles.validatorRow}>
                    <Text style={[styles.validatorSev, v.severity === 'error' ? styles.sevErr : styles.sevWarn]}>
                      {v.severity === 'error' ? '✖' : '⚠'} {v.kind}
                    </Text>
                    <Text style={styles.validatorMsg}>{v.assetId} — {v.message}</Text>
                  </View>
                ))}
              </ScrollView>
            </View>
          )}

          {/* Pick card */}
          {picked && (
            <View style={styles.pickCard}>
              <View style={styles.pickHeader}>
                <Ionicons name="cube-outline" size={18} color="#248A59" />
                <Text style={styles.pickTitle}>Oggetto</Text>
                <Pressable onPress={() => setPicked(null)} hitSlop={10}>
                  <Ionicons name="close" size={20} color="#4A5450" />
                </Pressable>
              </View>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>assetId: </Text>{picked.assetId}</Text>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>instanceId: </Text>{picked.instanceId}</Text>
              <Text style={styles.pickRow}><Text style={styles.pickLabel}>roomId: </Text>{picked.roomId}</Text>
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
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: '#4A5450', fontSize: 14 },
  topBar: { position: 'absolute', top: 12, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#248A59', alignItems: 'center', justifyContent: 'center' },
  titleBox: { flex: 1 },
  title: { color: '#0F1614', fontSize: 15, fontWeight: '700' },
  subtitle: { color: '#4A5450', fontSize: 11, marginTop: 2 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, height: 32, borderRadius: 16 },
  badgeOk: { backgroundColor: '#248A59' },
  badgeWarn: { backgroundColor: '#D9862D' },
  badgeErr: { backgroundColor: '#B23A48' },
  badgeText: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  metrics: { position: 'absolute', top: 60, right: 12 },
  metricsText: { color: '#0F1614', fontSize: 11, fontWeight: '600', backgroundColor: 'rgba(255,255,255,0.9)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  selectorWrap: { position: 'absolute', bottom: 18, left: 0, right: 0 },
  selectorRow: { paddingHorizontal: 12, gap: 6 },
  selectorPill: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.9)', borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)' },
  selectorPillActive: { backgroundColor: '#248A59', borderColor: '#248A59' },
  selectorPillText: { fontSize: 12, fontWeight: '600', color: '#4A5450' },
  selectorPillTextActive: { color: '#FFF' },
  validatorPanel: { position: 'absolute', top: 100, right: 12, left: 12, backgroundColor: '#FFF', borderRadius: 12, padding: 14, shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.15, shadowRadius: 16 },
  validatorHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  validatorTitle: { flex: 1, color: '#0F1614', fontSize: 13, fontWeight: '700' },
  validatorOk: { color: '#248A59', fontSize: 12 },
  validatorRow: { paddingVertical: 4, borderBottomColor: '#EDEBE1', borderBottomWidth: 1 },
  validatorSev: { fontSize: 11, fontWeight: '700' },
  sevErr: { color: '#B23A48' },
  sevWarn: { color: '#D9862D' },
  validatorMsg: { color: '#4A5450', fontSize: 11, marginTop: 2 },
  pickCard: { position: 'absolute', bottom: 80, left: 16, right: 16, backgroundColor: '#FFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: 'rgba(36,138,89,0.25)' },
  pickHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  pickTitle: { flex: 1, color: '#0F1614', fontSize: 13, fontWeight: '700' },
  pickRow: { color: '#4A5450', fontSize: 11, fontFamily: 'monospace', marginTop: 1 },
  pickLabel: { color: '#248A59', fontWeight: '700' },
});
